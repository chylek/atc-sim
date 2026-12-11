// Live check of callsign judging against the real API (costs a few cents):
// OPENAI_API_KEY=... node test/nlu-live.mjs
import assert from 'node:assert/strict';
globalThis.localStorage = { getItem: () => process.env.OPENAI_API_KEY };
const { understand, MODELS } = await import('../speech.js');
const { Game, spokenCs } = await import('../sim.js');
const rose = (await import('../scenarios/rose1.js')).default;

const g = new Game(rose);
while (g.acs.filter(a => a.called).length < 4) g.tick(1);
const traffic = g.acs.filter(a => a.called).map(a => ({ ...a, spoken: spokenCs(a) }));

const cases = [ // [transcript, should have issues]
  ['CSA Lines zero two four, radar contact', false], // official designator CSA-LINES
  ['CSA zero two four, radar contact', false],       // accepted local shortening
  ['CSA two four, radar contact', false],            // omitted leading zero tolerated
  ['Czech zero two four, radar contact', true],      // wrong designator
  ['two four, descend flight level one five zero', true], // airline call signs have no abbreviated form
];
let fail = 0;
for (const model of [MODELS.nlu, MODELS.judge]) for (const [text, bad] of cases) {
  const r = await understand(text, traffic, g.sc, model);
  const ok = r.callsign === 'CSA024' && (r.issues.length > 0) === bad;
  if (!ok) fail++;
  console.log(ok ? 'ok  ' : 'FAIL', model, '|', text, '|', r.callsign, '|', r.issues.join(' ; ') || '-');
}
assert.equal(fail, 0, `${fail} case(s) failed`);
