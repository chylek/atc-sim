// node test/approach.test.mjs — ILS capture/landing, go-around, holding/diversion, departures, feet phraseology.
import assert from 'node:assert/strict';
import app from '../scenarios/teraapp.js';
import { Game, ilsGeometry, initialCall, runway, spokenAlt, spokenLevel } from '../sim.js';

assert.equal(spokenAlt(4000), 'four thousand feet');
assert.equal(spokenAlt(3500), 'three thousand five hundred feet');
assert.equal(spokenAlt(12000), 'one two thousand feet');
assert.equal(spokenLevel(4000, app), 'altitude four thousand feet');
assert.equal(spokenLevel(7000, app), 'flight level zero seven zero');

const TVS = app.flights[0];
const game = (flights, setup) => {
  const g = new Game({ ...app, flights });
  g.rng = () => 1;
  const ev = [];
  for (let i = 0; i < 3; i++) ev.push(...g.tick(1));
  for (const ac of g.acs) setup?.(ac, g);
  return { g, ev };
};
const run = (g, secs, stop = () => false) => {
  const ev = [];
  for (let i = 0; i < secs && !g.finished; i++) {
    const e = g.tick(1);
    ev.push(...e);
    if (e.some(stop)) break;
  }
  return ev;
};
// put an arrival 14 NM out on the approach side, 2.5 NM right of the localizer, on a 30° intercept heading, 4000 ft
const r24 = runway(app, '24');
const onBase = ac => {
  const c = (r24.hdg * Math.PI) / 180;
  Object.assign(ac, {
    x: 14 * -Math.sin(c) + 2.5 * Math.cos(c),
    y: 14 * -Math.cos(c) - 2.5 * Math.sin(c),
    hdg: 210,
    tgtHdg: 210,
    lnav: false,
    alt: 4000,
    tgtAlt: 4000,
    cfl: 4000,
    spd: 210,
    tgtSpd: 210,
    called: true,
    talked: true,
  });
};

// vectors + ILS clearance + tower transfer -> lands, full points
{
  const { g } = game([TVS], onBase);
  const ac = g.acs[0];
  assert.ok(Math.abs(ilsGeometry(ac, g.sc, r24).xtk - 2.5) < 0.01, 'test geometry: 2.5 NM right of the localizer');
  assert.equal(g.reply(ac, [{ kind: 'cleared_ils', value: '24' }]), 'cleared ILS approach runway two four, Skytravel eight two alfa');
  assert.equal(g.reply(ac, [{ kind: 'descend', value: '3000ft' }]), 'descend altitude three thousand feet, Skytravel eight two alfa');
  for (let i = 0; i < 400 && ac.appr.state !== 'gs'; i++) g.tick(1);
  assert.equal(ac.appr.state, 'gs', 'localizer then glideslope captured');
  for (let i = 0; i < 20; i++) g.tick(1);
  assert.ok(ac.vrate < -5, 'descending on the glideslope shows as descending (trend arrow)');
  assert.ok(Math.abs(ilsGeometry(ac, g.sc, r24).xtk) < 0.3, 'established on the centreline');
  g.reply(ac, [{ kind: 'contact', value: '118.100' }]);
  const ev = run(g, 600, e => e.type === 'landed');
  const landed = ev.find(e => e.type === 'landed');
  assert.ok(landed, 'landed');
  assert.equal(landed.result.pts, 100);
  assert.ok(ac.spd <= 151, 'slowed down on final');
  assert.ok(g.finished);
}
// no tower transfer: -50
{
  const { g } = game([TVS], onBase);
  g.reply(g.acs[0], [{ kind: 'cleared_ils', value: '24' }]);
  const ev = run(g, 900, e => e.type === 'landed');
  assert.equal(ev.find(e => e.type === 'landed').result.pts, 50);
}
// far too high: go-around (-50), climbs to the missed-approach altitude on runway heading, back on our frequency
{
  const { g } = game([TVS], ac => {
    onBase(ac);
    Object.assign(ac, { alt: 9000, tgtAlt: 9000, cfl: 9000 });
  });
  const ac = g.acs[0];
  g.reply(ac, [{ kind: 'cleared_ils', value: '24' }]);
  const ev = run(g, 600, e => e.type === 'say');
  assert.match(ev.find(e => e.type === 'say').text, /going around, climbing altitude four thousand feet$/);
  assert.ok(g.penalties.some(p => p.pts === -50 && p.text.includes('went around')));
  assert.equal(ac.appr, null);
  assert.equal(ac.tgtAlt, 4000);
}
// not an arrival -> say again runway; unknown runway too
{
  const { g } = game([{ ...app.flights[2], t: 0 }]);
  assert.equal(g.reply(g.acs[0], [{ kind: 'cleared_ils', value: '24' }]), 'say again runway, Ryanair five papa delta');
}
// left alone: holds at the IAF, diverts after 7 minutes (0 points)
{
  const g = new Game({ ...app, flights: [TVS] });
  const ev = run(g, 2400, e => e.type === 'landed');
  const d = ev.find(e => e.type === 'landed');
  assert.ok(d?.diverted && d.result.pts === 0);
}
// departure: airborne off runway 24, calls in climbing to 5000 ft, 250 kt below FL100
{
  const g = new Game({ ...app, flights: [{ ...app.flights[2], t: 0 }] });
  const ev = run(g, 3, e => e.type === 'call');
  const ac = ev.find(e => e.type === 'call').ac;
  assert.match(
    initialCall(ac, g.sc),
    /^Tera Approach, Ryanair five papa delta, passing one thousand [a-z ]+ feet, climbing altitude five thousand feet$/,
  );
  g.reply(ac, [{ kind: 'climb', value: '150' }]);
  run(g, 120);
  assert.ok(ac.spd <= 250 || ac.alt >= 10000);
}
console.log('ok ILS capture + landing, tower transfer, go-around, holding/diversion, departures, feet phraseology');
