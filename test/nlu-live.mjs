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
const fresh = known.map(a => ({ ...a, talked: false }));                                          // just called in

const cases = [ // [transcript, should have issues, traffic]
  ['Skytravel zero two four, Rose Radar, radar contact', false, fresh], // first reply names the unit (Annex 10 Table 5-3)
  ['Skytravel zero two four, radar contact', true, fresh],              // first reply without the unit
  ['Skytravel zero two four, Rose Radar, descend flight level one five zero', false], // later: unit optional
  ['Skytravel zero two four, radar contact', false],  // TVS = SKYTRAVEL (FAA JO 7340.2P)
  ['Skytravel two four, radar contact', false],       // omitted leading zero tolerated
  ['Smartwings zero two four, radar contact', true],  // airline name, not its telephony designator
  ['Czech zero two four, radar contact', true],       // wrong designator
  ['two four, descend flight level one five zero', true], // airline call signs have no abbreviated form
];
let fail = 0;
for (const model of [MODELS.nlu, MODELS.judge]) for (const [text, bad, traffic = known] of cases) {
  const r = await understand(text, traffic, g.sc, model);
  const ok = r.callsign === 'TVS024' && (model !== MODELS.judge || (r.issues.length > 0) === bad);
  if (!ok) fail++;
  console.log(ok ? 'ok  ' : 'FAIL', model, '|', text, '|', r.callsign, '|', r.issues.join(' ; ') || '-');
}
assert.equal(fail, 0, `${fail} case(s) failed`);
