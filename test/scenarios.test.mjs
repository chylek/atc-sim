// node test/scenarios.test.mjs — every built-in scenario is valid and plays through when left alone.
import assert from 'node:assert/strict';
import all from '../scenarios/index.js';
import TEL from '../scenarios/telephony.js';
import { validateScenario, playthrough } from '../sim.js';

assert.equal(new Set(all.map(s => s.id)).size, all.length, 'unique ids');
for (const s of all) {
  assert.deepEqual(validateScenario(s, TEL), [], s.id);
  const r = playthrough(s);
  assert.ok(r.finished && r.exited === s.flights.length, `${s.id}: plays through`);
  console.log(`ok ${s.id}: ${s.flights.length} flights, ${r.minutes} min idle, ${r.conflicts} conflicts if left alone`);
}
// the validator catches the classic mistakes
const bad = { ...all[1], flights: [{ ...all[1].flights[0], tel: 'Czech' }, { ...all[1].flights[1], route: ['ERL', 'XXX'] }] };
const e = validateScenario(bad, TEL);
assert.ok(e.some(x => x.includes('telephony')) && e.some(x => x.includes('unknown fix XXX')), e.join('; '));
const evil = { ...all[1], name: '<img src=x onerror=alert(1)>', flights: [{ ...all[1].flights[0], cs: 'DLH<i>' }] };
assert.ok(validateScenario(evil, TEL).length >= 2, 'markup in imported files is rejected');
console.log('ok validator rejects wrong telephony, unknown fixes and markup');
