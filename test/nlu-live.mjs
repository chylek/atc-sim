// Live check against the real API (costs a few cents): both models must resolve the callsign;
// the judge's phraseology verdict (the one that scores) must match the expectation.
// OPENAI_API_KEY=... node test/nlu-live.mjs
import assert from 'node:assert/strict';

globalThis.localStorage = { getItem: () => process.env.OPENAI_API_KEY };
const { understand, MODELS } = await import('../speech.js');
const { Game, spokenCs } = await import('../sim.js');
const rose = (await import('../scenarios/rose1.js')).default;

const g = new Game(rose);
while (g.acs.filter(a => a.called).length < 4) g.tick(1);
const known = g.acs.filter(a => a.called).map(a => ({ ...a, spoken: spokenCs(a), talked: true })); // already in contact
const fresh = known.map(a => ({ ...a, talked: false })); // just called in

const cases = [
  // [transcript, should have issues, traffic]
  ['Skytravel zero two four, Rose Radar, radar contact', false, fresh], // first reply names the unit (Annex 10 Table 5-3)
  ['Skytravel zero two four, radar contact', true, fresh], // first reply without the unit
  ['Skytravel zero two four, Rose Radar, descend flight level one five zero', false], // later: unit optional
  ['Skytravel zero two four, radar contact', false], // TVS = SKYTRAVEL (FAA JO 7340.2P)
  ['Skytravel two four, radar contact', false], // omitted leading zero tolerated
  ['Smartwings zero two four, radar contact', true], // airline name, not its telephony designator
  ['Czech zero two four, radar contact', true], // wrong designator
  ['two four, descend flight level one five zero', true], // airline call signs have no abbreviated form
  ['Skytravel zero two four, climb to flight level two six zero', false], // ICAO wording (Doc 4444 12.3.1.2) includes 'to'
];
let fail = 0;
for (const model of [MODELS.nlu, MODELS.judge])
  for (const [text, bad, traffic = known] of cases) {
    const r = await understand(text, traffic, g.sc, model);
    const ok = r.callsign === 'TVS024' && (model !== MODELS.judge || r.issues.length > 0 === bad);
    if (!ok) fail++;
    console.log(ok ? 'ok  ' : 'FAIL', model, '|', text, '|', r.callsign, '|', r.issues.join(' ; ') || '-');
  }
// answering a pending request: the fast model must tell approve from deny
const asking = known.map(a => (a.cs === 'TVS024' ? { ...a, pending: 'flight level 330' } : a));
for (const [text, kind] of [
  ['Skytravel zero two four, approved', 'approve'],
  ['Skytravel zero two four, unable due traffic, maintain flight level two five zero', 'deny'],
  ['Skytravel zero two four, climb flight level three three zero', 'climb'],
]) {
  const r = await understand(text, asking, g.sc);
  const ok = r.callsign === 'TVS024' && r.instructions.some(i => i.kind === kind);
  if (!ok) fail++;
  console.log(ok ? 'ok  ' : 'FAIL', MODELS.nlu, '|', text, '|', r.instructions.map(i => i.kind).join(','));
}
// approach control: feet + QNH, ILS clearance
{
  const app = (await import('../scenarios/teraapp.js')).default;
  const ga = new Game(app);
  while (!ga.acs.some(x => x.called)) ga.tick(1);
  const t = ga.acs.filter(x => x.called).map(x => ({ ...x, spoken: spokenCs(x), talked: true }));
  for (const [text, want] of [
    ['Skytravel eight two alfa, descend altitude four thousand feet, QNH one zero one three', ['descend', '4000', 'qnh']],
    [
      'Skytravel eight two alfa, turn left heading two seven zero, cleared ILS approach runway two four',
      ['turn_left', '270', 'cleared_ils'],
    ],
  ]) {
    const r = await understand(text, t, ga.sc);
    const flat = r.instructions.map(i => `${i.kind} ${i.value}`).join(' | ');
    const ok = r.callsign === 'TVS82A' && want.every(w => flat.includes(w));
    if (!ok) fail++;
    console.log(ok ? 'ok  ' : 'FAIL', MODELS.nlu, '|', text, '|', flat);
  }
}
assert.equal(fail, 0, `${fail} case(s) failed`);
