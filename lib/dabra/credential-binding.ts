import 'server-only';
import { createHash } from 'node:crypto';
import { AGENT_PROVIDER_IDS, type AgentProviderId } from './agent-capabilities';

type RuntimeContext = Readonly<{
  environment: string | undefined; sourceSha: string | undefined; databaseHostname: string | null;
}>;
export type CredentialBindingDependencies = Readonly<{
  authorize: (reportDenial?: (reason: AuthorizationDenialReason) => void) => Promise<string | null>;
  readBindings: (signal: AbortSignal) => Promise<
    Readonly<{ kind: 'ok'; data: unknown }> | Readonly<{ kind: 'error' }>
  >;
  readCredential: (provider: AgentProviderId) => string | undefined;
  runtime: () => RuntimeContext;
}>;
type BindingBody =
  | Readonly<{ status: 'MATCH' | 'MISMATCH' | 'UNBOUND'; provider: AgentProviderId; sourceSha: string }>
  | Readonly<{ status: 'DENIED' | 'ERROR' | 'INVALID_REQUEST' }>;

type AuthorizationDenialReason = 'SESSION' | 'PROJECT' | 'CEO';
type DenialStage = 'CONTEXT' | 'INITIAL_AUTH' | 'RECHECK_AUTH';
type DenialReason = AuthorizationDenialReason | 'ORIGIN' | 'SITE' | 'MISSING' | 'UNSPECIFIED' | 'IDENTITY_CHANGED';
// At most eight log attempts per loaded module instance, across all requests.
// Cold starts and other serverless instances have separate counters; this is not
// a deployment-wide limit. Suppression never affects the authorization result.
const denialLogLimit = 8;
let denialLogCount = 0;
function denied(stage: DenialStage, reason: DenialReason, signal: AbortSignal) {
  const result = response({ status: 'DENIED' }, 403);
  if (!signal.aborted && denialLogCount < denialLogLimit) {
    denialLogCount++;
    try { console.warn('TASK217_CREDENTIAL_BINDING_DENIED', stage, reason); } catch {}
  }
  return result;
}

const digest = /^[a-f0-9]{64}$/;
const source = /^[a-f0-9]{40}$/;
const productionDatabase = 'ynupwivgvwcyrsdhtkcc.supabase.co';
const stopped = Symbol('stopped');
function response(body: BindingBody, status = 200) {
  return Response.json(body, { status, headers: {
    'Cache-Control': 'private, no-store', 'Cross-Origin-Resource-Policy': 'same-origin',
    'X-Content-Type-Options': 'nosniff', Vary: 'Cookie, Authorization',
  } });
}
function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function bindings(value: unknown): value is Record<string, string> {
  return record(value) && Object.entries(value).every(([provider, value]) =>
    AGENT_PROVIDER_IDS.some(p => p === provider) && typeof value === 'string' && digest.test(value));
}
export function isCredentialBindingCoreProject(hostname: string | null | undefined) {
  return hostname === productionDatabase;
}
function validRuntime(value: RuntimeContext) {
  return value.environment === 'production' && typeof value.sourceSha === 'string'
    && source.test(value.sourceSha) && isCredentialBindingCoreProject(value.databaseHostname);
}
async function bounded<T>(work: () => Promise<T>, signal: AbortSignal): Promise<T | typeof stopped> {
  if (signal.aborted) return stopped;
  let onAbort: (() => void) | undefined;
  const abort = new Promise<typeof stopped>(resolve => {
    onAbort = () => resolve(stopped);
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) onAbort();
  });
  try { return await Promise.race([work(), abort]); }
  finally { if (onAbort) signal.removeEventListener('abort', onAbort); }
}

/** Read-only key equality at this request's runtime. Never financial or capability evidence. */
export async function checkRuntimeCredentialBinding(
  request: Request, dependencies: CredentialBindingDependencies, timeoutMs = 5000,
): Promise<Response> {
  try {
    const url = new URL(request.url);
    const provider = AGENT_PROVIDER_IDS.find(p => p === url.searchParams.get('provider'));
    if (request.method !== 'GET' || request.body !== null || url.search.length > 128
      || url.searchParams.get('operation') !== 'credential-binding' || !provider
      || [...url.searchParams.keys()].length !== 2
      || url.searchParams.getAll('operation').length !== 1 || url.searchParams.getAll('provider').length !== 1
      || (request.headers.has('content-length') && request.headers.get('content-length') !== '0')) {
      return response({ status: 'INVALID_REQUEST' }, 400);
    }
    const origin = request.headers.get('origin'), site = request.headers.get('sec-fetch-site');
    if (origin !== null && origin !== url.origin) {
      return denied('CONTEXT', 'ORIGIN', request.signal);
    }
    if (site !== null && site !== 'same-origin' && site !== 'none') {
      return denied('CONTEXT', 'SITE', request.signal);
    }
    if (!origin && !site) {
      return denied('CONTEXT', 'MISSING', request.signal);
    }
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 5000) {
      return response({ status: 'ERROR' }, 503);
    }
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(timeoutMs)]);
    const authorize = async () => {
      let reason: AuthorizationDenialReason | 'UNSPECIFIED' = 'UNSPECIFIED';
      const actor = await bounded(() => dependencies.authorize(value => {
        if (!signal.aborted && ['SESSION', 'PROJECT', 'CEO'].includes(value)) reason = value;
      }), signal);
      return { actor, reason };
    };
    const { actor, reason } = await authorize();
    if (actor === stopped) return response({ status: 'ERROR' }, 503);
    if (!actor) {
      return denied('INITIAL_AUTH', reason, signal);
    }
    const runtime = dependencies.runtime();
    if (!validRuntime(runtime)) return response({ status: 'ERROR' }, 503);

    // NULL is the explicit private diagnostic branch, not a borrowed Customer subject.
    const read = await bounded(() => dependencies.readBindings(signal), signal);
    if (read === stopped || read.kind === 'error' || !record(read.data)
      || Object.keys(read.data).length !== 1 || !bindings(read.data.credentialBindings)) {
      return response({ status: 'ERROR' }, 503);
    }
    const expected = Object.prototype.hasOwnProperty.call(read.data.credentialBindings, provider)
      ? read.data.credentialBindings[provider] : undefined;
    const { actor: currentActor, reason: currentReason } = await authorize();
    if (currentActor === stopped) return response({ status: 'ERROR' }, 503);
    if (currentActor !== actor) {
      return denied('RECHECK_AUTH', currentActor ? 'IDENTITY_CHANGED' : currentReason, signal);
    }

    // All awaited authority/database reads are complete before the actual key read.
    const current = dependencies.runtime();
    if (signal.aborted || !validRuntime(current) || current.sourceSha !== runtime.sourceSha
      || typeof current.sourceSha !== 'string') return response({ status: 'ERROR' }, 503);
    if (expected === undefined) return response({ status: 'UNBOUND', provider, sourceSha: current.sourceSha });
    const credential = dependencies.readCredential(provider);
    if (!credential || signal.aborted) return response({ status: 'ERROR' }, 503);
    const matches = createHash('sha256').update(credential).digest('hex') === expected;
    return response({ status: matches ? 'MATCH' : 'MISMATCH', provider, sourceSha: current.sourceSha });
  } catch {
    // No raw RPC/auth/configuration error, credential or digest is logged or returned.
    return response({ status: 'ERROR' }, 503);
  }
}
