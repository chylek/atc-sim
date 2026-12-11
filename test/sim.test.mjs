// node test/sim.test.mjs  — asserts the sim, pilot and scoring logic.
import assert from 'node:assert/strict';
import rose from '../scenarios/rose1.js';
import {
  apply,
  conflictPairs,
  exitResult,
  Game,
  initialCall,
  loadScenario,
  mismatches,
  normFreq,
  readback,
  spawn,
  spokenCs,
  stcaPairs,
  step,
} from '../sim.js';

const sc = loadScenario(rose);
const f = rose.flights[0]; // TVS024 GPZ CAP KLF FL250 -> exit FL150

// spawn 10 NM outside entry fix, pointing at it
let ac = spawn(f, sc);
assert.ok(Math.abs(Math.hypot(ac.x, ac.y) - (Math.hypot(-35, 20) + 10)) < 0.01);
assert.equal(spokenCs(ac), 'Skytravel zero two four');
assert.equal(initialCall(ac, sc), 'Rose Radar, Skytravel zero two four, flight level two five zero');

// LNAV follows the route through CAP to KLF and keeps going
for (let t = 0; t < 1300; t++) step(ac, 1, sc.fixes);
assert.equal(ac.leg, 3);
assert.ok(Math.hypot(ac.x, ac.y) > 45, 'flew out past KLF');

// heading + level instruction
ac = spawn(f, sc);
assert.equal(
  readback(
    ac,
    [
      { kind: 'turn_left', value: '090' },
      { kind: 'descend', value: '150' },
    ],
    sc,
  ),
  'turn left heading zero niner zero, descend flight level one five zero, Skytravel zero two four',
);
const h0 = ac.hdg; // ~120, so a left turn to 090 is the short way; check the forced long way too
apply(ac, { kind: 'turn_right', value: '090' }, sc);
step(ac, 1, sc.fixes);
assert.ok(Math.abs(ac.hdg - (h0 + 3)) < 0.01, 'turned right 3 deg/s');
for (let t = 0; t < 400; t++) step(ac, 1, sc.fixes);
assert.equal(ac.hdg, 90);
assert.equal(ac.alt, 15000);

// wrong verb -> pilot queries instead of doing it
ac = spawn(f, sc);
assert.equal(apply(ac, { kind: 'climb', value: '150' }, sc), 'confirm climb flight level one five zero');
assert.equal(ac.tgtAlt, 25000);
// altitude given in feet, out-of-envelope speed, unknown fix, gibberish
assert.equal(apply(ac, { kind: 'descend', value: '18000' }, sc), 'descend flight level one eight zero');
assert.match(apply(ac, { kind: 'speed', value: '500' }, sc), /^unable/);
assert.equal(apply(ac, { kind: 'direct', value: 'XYZ' }, sc), 'say again fix');
assert.equal(readback(ac, [{ kind: 'other', value: 'blah' }], sc), 'Say again, Skytravel zero two four');
assert.equal(readback(ac, [{ kind: 'radar_contact', value: '' }], sc), 'Skytravel zero two four');

// direct to a fix in the plan skips earlier fixes
ac = spawn(f, sc);
apply(ac, { kind: 'direct', value: 'klf' }, sc);
assert.deepEqual(ac.route, ['KLF']);

// transfer and exit scoring
assert.equal(normFreq('127 decimal 125'), '127.125');
assert.equal(apply(ac, { kind: 'contact', value: '132.350' }, sc), 'one three two decimal three five, good day');
ac = spawn(f, sc);
ac.x = 40;
ac.y = 23;
ac.alt = 15000;
ac.handedOff = true;
ac.transferFreq = '127.125';
assert.equal(exitResult(ac, sc).pts, 100);
ac.alt = 25000;
ac.handedOff = false;
assert.equal(exitResult(ac, sc).pts, 0);

// conflict detection: same level 3 NM apart inside the sector
const a = spawn(rose.flights[0], sc),
  b = spawn(rose.flights[1], sc);
a.x = 0;
a.y = 0;
b.x = 3;
b.y = 0;
assert.equal(conflictPairs([a, b], sc).length, 1);
b.alt = 24000;
assert.equal(conflictPairs([a, b], sc).length, 0);

// readback error: forced by rng=0 -> level read back and flown 10 FL off, label keeps the cleared level
{
  const g = new Game(rose);
  g.rng = () => 0;
  g.errRate = 1;
  const ac = spawn(rose.flights[0], g.sc);
  g.acs.push(ac);
  const rb = g.reply(ac, [{ kind: 'descend', value: '150' }]);
  assert.equal(rb, 'descend flight level one four zero, Skytravel zero two four');
  assert.equal(ac.cfl, 15000);
  assert.equal(ac.tgtAlt, 14000);
  assert.deepEqual(mismatches(ac), ['SFL140']);
  // controller corrects: caught (+20), pilot complies, no new error while correcting
  g.reply(ac, [{ kind: 'descend', value: '150' }]);
  assert.equal(ac.tgtAlt, 15000);
  assert.deepEqual(mismatches(ac), []);
  assert.equal(g.penalties.at(-1).pts, 20);
  // missed: 60+ s without a correction costs 30
  g.reply(ac, [{ kind: 'turn_left', value: '090' }]);
  assert.equal(ac.tgtHdg, 70);
  assert.equal(ac.asgHdg, 90);
  assert.deepEqual(mismatches(ac), ['SHDG070']);
  for (let i = 0; i < 61; i++) g.tick(1);
  assert.ok(g.penalties.some(p => p.pts === -30 && p.text.includes('heading 070 instead of 090')));
  assert.equal(ac.rbErr, null);
}

// STCA: head-on at the same level 15 NM apart -> predicted within 2 min, not yet a conflict
{
  const a = spawn(rose.flights[0], sc),
    b = spawn(rose.flights[1], sc);
  Object.assign(a, { x: -7.5, y: 0, hdg: 90, spd: 300 });
  Object.assign(b, { x: 7.5, y: 0, hdg: 270, spd: 300, alt: 25000, tgtAlt: 25000 });
  assert.equal(conflictPairs([a, b], sc).length, 0);
  assert.equal(stcaPairs([a, b], sc).length, 1);
  b.alt = b.tgtAlt = 27000;
  assert.equal(stcaPairs([a, b], sc).length, 0);
}

// whole scenario with no controller: every flight calls, exits unhandled; DLH3KM/TVS024 lose separation
const g = new Game(rose);
const ev = [];
while (!g.finished && g.t < 4000) ev.push(...g.tick(1));
assert.ok(g.finished, 'scenario ends');
assert.equal(ev.filter(e => e.type === 'call').length, rose.flights.length);
assert.equal(g.results.length, rose.flights.length);
assert.ok(
  g.penalties.some(p => p.text.includes('DLH3KM/TVS024')),
  'scripted conflict happens',
);
assert.ok(g.score < 0);
console.log(`ok — idle run ends at t=${g.t}s, score ${g.score}/${g.maxScore}, conflicts: ${g.penalties.map(p => p.text).join('; ')}`);
