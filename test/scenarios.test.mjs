// node test/scenarios.test.mjs — every built-in scenario is valid and plays through when left alone.
import assert from 'node:assert/strict';
import all from '../scenarios/index.js';
import TEL from '../scenarios/telephony.js';
import { playthrough, validateScenario } from '../sim.js';

assert.equal(new Set(all.map(s => s.id)).size, all.length, 'unique ids');
for (const s of all) {
  assert.deepEqual(validateScenario(s, TEL), [], s.id);
  const r = playthrough(s);
  assert.ok(r.finished && r.exited === s.flights.length, `${s.id}: plays through`);
  console.log(`ok ${s.id}: ${s.flights.length} flights, ${r.minutes} min idle, ${r.conflicts} conflicts if left alone`);
}
// the validator catches the classic mistakes
const bad = {
  ...all[1],
  flights: [
    { ...all[1].flights[0], tel: 'Czech' },
    { ...all[1].flights[1], route: ['ERL', 'XXX'] },
  ],
};
const e = validateScenario(bad, TEL);
assert.ok(e.some(x => x.includes('telephony')) && e.some(x => x.includes('unknown fix XXX')), e.join('; '));
// free text may contain anything (rendering escapes it)...
assert.deepEqual(validateScenario({ ...all[1], name: 'CAP->KLF <test>', brief: 'Fly CAP->KLF & keep < 5 NM out' }, TEL), []);
// ...but structure is strict: inherited names, wrong types, junk
const r1 = all[1],
  f0 = r1.flights[0];
for (const [what, s] of [
  ['inherited fix name', { ...r1, airways: [['CAP', 'toString']] }],
  ['inherited fix in route', { ...r1, flights: [{ ...f0, route: ['constructor', 'ERL'] }] }],
  ['non-numeric coordinates', { ...r1, fixes: { ...r1.fixes, ZZZ: ['a', 1] } }],
  ['markup in callsign', { ...r1, flights: [{ ...f0, cs: 'DLH<i>' }] }],
  ['airways not an array', { ...r1, airways: 'x' }],
  ['flight is null', { ...r1, flights: [null] }],
  ['numeric string speed', { ...r1, flights: [{ ...f0, spd: '280' }] }],
  ['string radius', { ...r1, radius: '45' }],
  ['bad id', { ...r1, id: '../x' }],
  ['not an object', 42],
  [
    'area with 2 points',
    {
      ...r1,
      areas: [
        {
          name: 'X',
          kind: 'R',
          poly: [
            [0, 0],
            [1, 1],
          ],
          floor: 0,
          ceiling: 100,
        },
      ],
    },
  ],
  [
    'area floor above ceiling',
    {
      ...r1,
      areas: [
        {
          name: 'X',
          kind: 'R',
          poly: [
            [0, 0],
            [1, 1],
            [1, 0],
          ],
          floor: 200,
          ceiling: 100,
        },
      ],
    },
  ],
  ['storm with string radius', { ...r1, weather: [{ x: 0, y: 0, r: '5', top: 300 }] }],
  ['constraint at inherited fix', { ...r1, constraints: [{ fix: 'toString', maxFl: 200 }] }],
  ['request to unknown fix', { ...r1, flights: [{ ...f0, requests: [{ after: 0, kind: 'direct', value: 'XXX' }] }] }],
  ['emergency kind', { ...r1, flights: [{ ...f0, emergency: { after: 10, kind: 'fire' } }] }],
  ['weird request kind', { ...r1, flights: [{ ...f0, requests: [{ after: 0, kind: 'land', value: 1 }] }] }],
])
  assert.ok(validateScenario(s, TEL).length > 0, what);
console.log('ok validator: free text allowed, structure strict (inherited names, types, junk)');
