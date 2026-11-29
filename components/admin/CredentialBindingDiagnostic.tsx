'use client';

import { useEffect, useRef, useState } from 'react';

type Outcome = 'idle' | 'running' | 'matched' | 'unconfirmed' | 'cleared';

/** CEO surface only. The existing endpoint independently authorizes every request. */
export default function CredentialBindingDiagnostic({ ar }: { ar: boolean }) {
  const [outcome, setOutcome] = useState<Outcome>('idle');
  const [attempted, setAttempted] = useState(false);
  const started = useRef(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => {
    const reset = () => {
      active.current?.abort();
      active.current = null;
      setOutcome(started.current ? 'cleared' : 'idle');
    };
    window.addEventListener('blur', reset);
    window.addEventListener('pagehide', reset);
    document.addEventListener('visibilitychange', reset);
    return () => {
      window.removeEventListener('blur', reset);
      window.removeEventListener('pagehide', reset);
      document.removeEventListener('visibilitychange', reset);
      active.current?.abort();
      active.current = null;
    };
  }, []);
  const check = async () => {
    if (started.current) return;
    started.current = true;
    setAttempted(true);
    setOutcome('running');
    const controller = new AbortController();
    active.current = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]);
    try {
      const response = await fetch('/api/ai2/chat?operation=credential-binding&provider=gemini', {
        method: 'GET', credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal,
      });
      const value: unknown = await response.json();
      if (active.current !== controller || signal.aborted) return;
      const matched = response.ok && value !== null && typeof value === 'object'
        && 'status' in value && value.status === 'MATCH'
        && 'provider' in value && value.provider === 'gemini'
        && 'sourceSha' in value && typeof value.sourceSha === 'string' && /^[a-f0-9]{40}$/.test(value.sourceSha);
      setOutcome(matched ? 'matched' : 'unconfirmed');
    } catch {
      if (active.current === controller && !controller.signal.aborted) setOutcome('unconfirmed');
    } finally {
      if (active.current === controller) active.current = null;
    }
  };
  return <section className="mx-auto my-4 max-w-3xl rounded-2xl border border-[#D4AF37]/35 p-4" aria-label={ar ? 'التحقق من ربط Gemini' : 'Gemini binding check'}>
    <p className="mb-3 text-sm">{ar ? 'فحص ربط Gemini فقط، دون تشغيل النموذج.' : 'Check the Gemini binding without running the model.'}</p>
    <button type="button" disabled={attempted} onClick={() => void check()} className="min-h-10 rounded-full border border-[#D4AF37]/45 px-4 py-2 disabled:opacity-60">
      {ar ? 'التحقق من ربط Gemini' : 'Check Gemini binding'}
    </button>
    <p role="status" className="mt-3 text-sm">
      {outcome === 'running' ? (ar ? 'جارٍ التحقق…' : 'Checking…')
        : outcome === 'matched' ? (ar ? 'تم تأكيد المطابقة.' : 'Binding confirmed.')
        : outcome === 'cleared' ? (ar ? "أُخفي عرض الفحص حفاظًا على الخصوصية. أعد تحميل الصفحة عند الحاجة إلى فحص جديد." : "Check display was cleared for privacy. Reload the page if you need a new check.")
        : outcome === 'unconfirmed' ? (ar ? 'تعذر تأكيد المطابقة.' : 'Binding could not be confirmed.') : ''}
    </p>
  </section>;
}
