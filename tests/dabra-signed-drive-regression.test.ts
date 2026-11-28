import assert from 'node:assert/strict';
import test from 'node:test';
import turns from './fixtures/task267-signed-turns.json';
import {agentIntent} from '../lib/dabra/agent-contract';
import {newTripRequested} from '../lib/dabra/trip-routing';
import {resolveDriveTemporalText} from '../lib/dabra/drive-time.mjs';
import {platformContext,managedDriveChatPlan,buildPlatformAssistantResponse} from './fixtures/task248-platform-request';
const now=Date.parse('2026-11-28T10:00:00Z');
const history:{role:'user'|'assistant';content:string}[]=[];
for(const [i,prompt] of turns.entries())test('literal signed Customer turn '+(i+1),()=>{
 const message=resolveDriveTemporalText(prompt,now).text;
 assert.equal(agentIntent(message).tool,'discover');
 if(i===1)assert.equal(newTripRequested.decision(message).kind,'new');
 if(i===2)assert.equal(newTripRequested.decision(message,history.filter(t=>t.role==='user').at(-1)?.content).kind,'continue');
 const plan=managedDriveChatPlan(platformContext(message,history),'ar',now);
 assert.equal(plan.blocked,false,JSON.stringify(plan));
 assert.deepEqual(plan.requirements.customerBudget,{amount:'800',currency:'SAR',basis:'trip'});
 assert.equal(plan.requirements.mode,'chauffeur');assert.equal(plan.requirements.pickup,'مطار القاهرة');assert.equal(plan.requirements.dropoff,'مطار القاهرة');
 assert.equal(plan.requirements.pickupAt,'2026-12-10T21:00');assert.equal(plan.requirements.returnAt,'2026-12-13T21:00');
 assert.equal(plan.requirements.passengers,3);assert.equal(plan.requirements.luggage,2);
 const answer=buildPlatformAssistantResponse(message,history,'ar',now,undefined,{currency:'SAR',snapshot:null}).answer;
 assert.match(answer,/مراجعة متطلبات السيارة/);assert.match(answer,/mode=chauffeur/);assert.doesNotMatch(answer,/هل نتابع|أرسل مرجع|في أي مدينة|يرجى توضيح الميزانية|لم أجد سيارة للوجهة المطلوبة/);
 history.push({role:'user',content:message},{role:'assistant',content:answer});
});
for(const text of ['حالة الطلب REQ-ABCD1234','أريد إلغاء طلبي','I need help with payment','Track my requests'])test('real tracking/support preserved '+text,()=>assert.notEqual(agentIntent(text).tool,'discover'));
for(const prefix of ['If I agree, ','إذا وافقت، '])test('conditional new trip remains unresolved '+prefix,()=>assert.notEqual(newTripRequested.decision(prefix+'Start a new trip.').kind,'new'));
test('explicit customer note is bounded, visible planning data; old notes do not cross a new trip',()=>{
 const message=resolveDriveTemporalText(turns[0],now).text+'\nRequest note: QA TEST / لا تنفّذ';
 const plan=managedDriveChatPlan(platformContext(message),'ar',now);assert.equal(plan.requestNote,'QA TEST / لا تنفّذ');
 const fresh=managedDriveChatPlan(platformContext('Start a new trip. I need a car in Cairo.',[{role:'user',content:message}]),'en',now);assert.equal(fresh.requestNote,undefined);
});
test('new daily chauffeur request does not inherit an earlier tracking exchange or dates',()=>{
 const old=[{role:'user' as const,content:'حالة الطلب REQ-ABCD1234. الاستلام من دبي يوم 2024-01-01 الساعة 10:00. ميزانية السيارة 5000 USD لليوم.'},{role:'assistant' as const,content:'تابع طلبك القديم.'}];
 const message=resolveDriveTemporalText(turns[1],now).text;const plan=managedDriveChatPlan(platformContext(message,old),'ar',now);
 assert.equal(plan.blocked,false,JSON.stringify(plan));assert.deepEqual(plan.requirements.customerBudget,{amount:'800',currency:'SAR',basis:'trip'});assert.equal(plan.requirements.pickupAt,'2026-12-10T21:00');
});
test('English daily chauffeur review keeps no booking/payment constraints out of support routing',()=>{
 const message='This is a new trip. I need a car with a driver in Cairo for 3 days, not an airport transfer. Pickup from Cairo airport on 10 December 2026 at 9pm, return to Cairo airport on 13 December 2026 at 9pm. We are 3 people with 2 bags. Car budget 800 SAR for the whole trip, not per day. No booking or payment. Request note: QA TEST / do not fulfil';
 const text=resolveDriveTemporalText(message,now).text;const plan=managedDriveChatPlan(platformContext(text),'en',now);assert.equal(plan.blocked,false,JSON.stringify(plan));assert.equal(plan.requirements.mode,'chauffeur');assert.equal(agentIntent(text).tool,'discover');assert.deepEqual(plan.requirements.customerBudget,{amount:'800',currency:'SAR',basis:'trip'});
});
test('decimal punctuation and a conditional pickup remain blocked',()=>{
 const message='If the price is 800.50 SAR, pickup from Cairo airport on 2026-12-10 at 21:00. I need a car with a driver in Cairo for 3 days. Return to Cairo airport on 2026-12-13 at 21:00. We are 3 people with 2 bags. Budget 800 SAR for the whole trip.';
 assert.equal(managedDriveChatPlan(platformContext(message),'en',now).blocked,true);
});
test('a separate airport transfer is never promoted to a daily chauffeur request',()=>{
 const message='I need an airport transfer in Cairo. Pickup from Cairo airport on 2026-12-10 at 21:00. Return to Cairo hotel on 2026-12-10 at 23:00. We are 3 people with 2 bags. Budget 800 SAR for the whole trip.';
 const plan=managedDriveChatPlan(platformContext(message),'en',now);assert.equal(plan.blocked,true);assert.equal(plan.requirements.mode,'airport');
});

test('a separate explicit request note preserves the reviewed trip, without inferring a new service',()=>{
 const previous=resolveDriveTemporalText(turns[0],now).text;
 const plan=managedDriveChatPlan(platformContext('ملاحظة الطلب: QA TEST / لا تنفّذ',[{role:'user',content:previous}]),'ar',now);
 assert.equal(plan.blocked,false,JSON.stringify(plan));assert.equal(plan.requestNote,'QA TEST / لا تنفّذ');assert.deepEqual(plan.requirements.customerBudget,{amount:'800',currency:'SAR',basis:'trip'});assert.equal(plan.requirements.pickupAt,'2026-12-10T21:00');
 const alone=managedDriveChatPlan(platformContext('Request note: QA TEST / do not fulfil'),'en',now);assert.equal(alone.blocked,true);
});
