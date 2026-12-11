// node test/scenarios.test.mjs — every scenario is consistent and plays through when left alone.
import assert from 'node:assert/strict';
import all from '../scenarios/index.js';
import TEL from '../scenarios/telephony.js';
import { Game } from '../sim.js';

assert.equal(new Set(all.map(s => s.id)).size, all.length, 'unique ids');
for (const s of all) {
  for (const k of ['id', 'name', 'level', 'brief', 'station', 'freq', 'radius', 'fixes', 'airways', 'flights']) assert.ok(s[k] != null, `${s.id}: ${k}`);
  for (const chain of s.airways) for (const f of chain) assert.ok(s.fixes[f], `${s.id}: airway fix ${f}`);
  assert.equal(new Set(s.flights.map(f => f.cs)).size, s.flights.length, `${s.id}: unique callsigns`);
  for (const f of s.flights) {
    for (const fx of f.route) assert.ok(s.fixes[fx], `${s.id} ${f.cs}: fix ${fx}`);
    if (f.tel) assert.equal(f.tel.toUpperCase(), TEL[f.cs.slice(0, 3)], `${s.id} ${f.cs}: telephony per FAA JO 7340.2P`);
    else assert.match(f.cs, /^[A-Z]{2}[A-Z]{3}$/, `${s.id} ${f.cs}: no telephony means a registration`);
    assert.ok(['jet', 'prop', 'light'].includes(f.perf), `${s.id} ${f.cs}: perf`);
  }
  const g = new Game(s);
  let conflicts = 0;
  while (!g.finished && g.t < 2400) conflicts += g.tick(1).filter(e => e.type === 'conflict').length;
  assert.ok(g.finished, `${s.id}: finishes within 40 min`);
  assert.equal(g.results.length, s.flights.length, `${s.id}: every flight exits`);
  console.log(`ok ${s.id}: ${s.flights.length} flights, ${(g.t / 60).toFixed(1)} min idle, ${conflicts} conflicts if left alone`);
}
