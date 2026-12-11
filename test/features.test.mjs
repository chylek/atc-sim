// node test/features.test.mjs — pilot requests, thunderstorms, restricted areas, fix restrictions.
import assert from 'node:assert/strict';
import rose from '../scenarios/rose1.js';
import { Game, inPoly } from '../sim.js';

const TVS = rose.flights[0]; // TVS024 GPZ CAP KLF, FL250, appears at t=0
const one = (extra = {}, flight = {}) => {
  const g = new Game({ ...rose, flights: [{ ...TVS, ...flight }], ...extra });
  g.rng = () => 1; // no readback errors in these tests
  return g;
};
const run = (g, secs, stop = () => false) => {
  const ev = [];
  for (let i = 0; i < secs; i++) {
    const e = g.tick(1);
    ev.push(...e);
    if (e.some(stop)) break;
  }
  return ev;
};
const callIn = g => {
  run(g, 600, e => e.type === 'call');
  const ac = g.acs[0];
  ac.talked = true;
  return ac;
};

assert.ok(
  inPoly({ x: 0, y: 0 }, [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ]),
);
assert.ok(
  !inPoly({ x: 2, y: 0 }, [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ]),
);

// scripted request -> approve -> flown
{
  const g = one({}, { requests: [{ after: 0, kind: 'direct', value: 'KLF' }] });
  const ac = callIn(g);
  const ev = run(g, 5, e => e.type === 'request');
  assert.equal(ev.find(e => e.type === 'request').text, 'Rose Radar, Skytravel zero two four, request direct kilo lima foxtrot');
  assert.equal(g.reply(ac, [{ kind: 'approve', value: '' }]), 'direct kilo lima foxtrot, Skytravel zero two four');
  assert.deepEqual(ac.route, ['KLF']);
  assert.equal(ac.req, null);
}
// level request: deny -> roger; another one ignored -> repeated at 60 s, -20 at 120 s
{
  const g = one(
    {},
    {
      requests: [
        { after: 0, kind: 'level', value: 330 },
        { after: 0, kind: 'level', value: 350 },
      ],
    },
  );
  const ac = callIn(g);
  run(g, 3, e => e.type === 'request');
  assert.match(ac.req && `${ac.req.kind} ${ac.req.value}`, /level 330/);
  assert.equal(g.reply(ac, [{ kind: 'deny', value: '' }]), 'roger, Skytravel zero two four');
  assert.equal(ac.tgtAlt, 25000);
  run(g, 3, e => e.type === 'request');
  const ev = run(g, 125);
  assert.ok(ev.some(e => e.type === 'request' && e.text.includes('I say again, request climb flight level three five zero')));
  assert.ok(g.penalties.some(p => p.pts === -20 && p.text.includes('never answered')));
}
// thunderstorm ahead: pilot asks, approval turns him away, then he reports clear and asks for direct
{
  const g = one({ weather: [{ x: -14, y: 8, r: 4, top: 380 }] });
  const ac = callIn(g);
  const ev = run(g, 400, e => e.type === 'request');
  const ask = ev.find(e => e.type === 'request');
  assert.match(ask.text, /request deviation [a-z ]+ degrees (left|right) due weather/);
  const before = ac.hdg;
  assert.match(g.reply(ac, [{ kind: 'approve', value: '' }]), /^deviating (left|right), wilco, Skytravel zero two four$/);
  assert.equal(ac.lnav, false);
  assert.ok(Math.abs(((ac.tgtHdg - before + 540) % 360) - 180) >= 10);
  const later = run(g, 600, e => e.type === 'request');
  assert.match(later.find(e => e.type === 'request').text, /clear of weather, request direct/);
  assert.ok(!g.penalties.some(p => p.text.includes('thunderstorm')), 'went around it');
}
// no answer: the pilot deviates on his own close to the cell (-30) and does not fly into it
{
  const g = one({ weather: [{ x: -14, y: 8, r: 4, top: 380 }] });
  callIn(g);
  const ev = run(g, 600, e => e.type === 'say');
  assert.ok(ev.some(e => e.type === 'say' && e.text.includes('deviating')));
  assert.ok(g.penalties.some(p => p.pts === -30 && p.text.includes('without a clearance')));
  run(g, 300);
  assert.ok(!g.penalties.some(p => p.text.includes('flew through')));
}
// restricted area across the route: APW first, then the infringement (-100), once
{
  const area = {
    name: 'LKR1',
    kind: 'R',
    poly: [
      [-5, -5],
      [5, -5],
      [5, 5],
      [-5, 5],
    ],
    floor: 0,
    ceiling: 300,
  };
  const g = one({ areas: [area] });
  callIn(g);
  const ev = run(g, 900);
  const apw = ev.findIndex(e => e.type === 'apw');
  const hit = ev.findIndex(e => e.type === 'area');
  assert.ok(apw >= 0 && hit > apw, 'APW warns before the infringement');
  assert.equal(g.penalties.filter(p => p.text.includes('LKR1')).length, 1);
  // above the ceiling, or before it activates: nothing
  const g2 = one({ areas: [{ ...area, ceiling: 240 }] });
  callIn(g2);
  run(g2, 900);
  assert.ok(!g2.penalties.some(p => p.text.includes('LKR1')));
  const g3 = one({ areas: [{ ...area, from: 5000 }] });
  callIn(g3);
  run(g3, 900);
  assert.ok(!g3.penalties.some(p => p.text.includes('LKR1')));
}
// fix restriction: at or below FL200 at CAP
{
  const g = one({ constraints: [{ fix: 'CAP', maxFl: 200 }] });
  callIn(g);
  const ev = run(g, 900);
  assert.ok(ev.some(e => e.type === 'constraint' && e.text === 'TVS024 at CAP: FL250 above FL200'));
  const g2 = one({ constraints: [{ fix: 'CAP', maxFl: 260, maxSpd: 290 }] });
  callIn(g2);
  run(g2, 900);
  assert.ok(!g2.penalties.some(p => p.text.includes('at CAP')));
}
// storm id 0 + a scripted request: no direct request while still deviating around it
{
  const g = one({ weather: [{ x: -14, y: 8, r: 4, top: 380 }] }, { requests: [{ after: 0, kind: 'direct', value: 'KLF' }] });
  const ac = callIn(g);
  run(g, 400, e => e.type === 'request' && e.text.includes('deviation'));
  g.reply(ac, [{ kind: 'approve', value: '' }]);
  const ev = run(g, 30);
  assert.ok(!ev.some(e => e.type === 'request'), 'no new request right after turning away');
}
// MAYDAY decompression: 7700, fast descent towards FL100, prompt "roger MAYDAY" +20, exit rules waived
{
  const g = one({}, { emergency: { after: 10, kind: 'decompression' } });
  const ac = callIn(g);
  const ev = run(g, 20, e => e.type === 'say');
  assert.match(
    ev.at(-1).text,
    /^MAYDAY MAYDAY MAYDAY, Rose Radar, Skytravel zero two four, rapid decompression, emergency descent to flight level one zero zero$/,
  );
  assert.equal(ac.sq, '7700');
  const a0 = ac.alt;
  run(g, 60);
  assert.ok(a0 - ac.alt >= 4500, `descends ~5000 ft/min (lost ${a0 - ac.alt} ft in 60 s)`);
  assert.equal(g.reply(ac, [{ kind: 'acknowledge_emergency', value: '' }]), 'Skytravel zero two four');
  assert.ok(!g.penalties.some(p => p.pts === 20), 'late (60 s) acknowledgement earns nothing');
  assert.ok(g.penalties.some(p => p.pts === -20 && p.text.includes('not acknowledged')));
  run(g, 1500);
  assert.equal(g.results[0].pts, 100);
  assert.match(g.results[0].items[0][0], /decompression: exit rules waived/);
}
{
  const g = one({}, { emergency: { after: 0, kind: 'decompression' } });
  const ac = callIn(g);
  run(g, 5, e => e.type === 'say');
  g.reply(ac, [{ kind: 'acknowledge_emergency', value: '' }]);
  assert.ok(g.penalties.some(p => p.pts === 20 && p.text.includes('MAYDAY promptly')));
}
// engine failure: drift-down 8000 ft lower (not below FL180), slower; PAN medical: priority direct request
{
  const g = one({}, { emergency: { after: 0, kind: 'engine' } });
  const ac = callIn(g);
  const ev = run(g, 5, e => e.type === 'say');
  assert.match(ev.at(-1).text, /engine failure, unable to maintain flight level two five zero, descending to flight level one eight zero/);
  assert.equal(ac.tgtAlt, 18000);
  const g2 = one({}, { emergency: { after: 0, kind: 'medical' } });
  const ac2 = callIn(g2);
  const ev2 = run(g2, 5, e => e.type === 'say');
  assert.match(ev2.at(-1).text, /^PAN PAN, PAN PAN, PAN PAN, .*medical emergency on board, request direct kilo lima foxtrot and priority$/);
  assert.equal(
    g2.reply(ac2, [
      { kind: 'approve', value: '' },
      { kind: 'acknowledge_emergency', value: '' },
    ]),
    'direct kilo lima foxtrot, Skytravel zero two four',
  );
  assert.deepEqual(ac2.route, ['KLF']);
}
// radio failure: 7600, never answers, keeps flying the route at its level
{
  const g = one({}, { emergency: { after: 0, kind: 'radio' } });
  const ac = callIn(g);
  const ev = run(g, 5, e => e.type === 'nordo');
  assert.ok(ev.some(e => e.type === 'nordo'));
  assert.equal(ac.sq, '7600');
  assert.equal(g.reply(ac, [{ kind: 'descend', value: '150' }]), null);
  assert.equal(ac.tgtAlt, 25000);
}
console.log('ok requests, approve/deny, ignored requests, thunderstorms, restricted areas + APW, fix restrictions, emergencies');
