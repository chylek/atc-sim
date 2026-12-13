// node test/parse.test.mjs — the offline parser on real in-browser Whisper output (base.en and small.en,
// transformers.js 4.3.2, 2026-12-13), including its typical mistakes.
import assert from 'node:assert/strict';
import { normalize, parse } from '../parse.js';
import luna from '../scenarios/luna2.js';
import rose from '../scenarios/rose1.js';
import app from '../scenarios/teraapp.js';
import { loadScenario } from '../sim.js';

assert.equal(normalize('Turn right heading 2.1.0'), 'turn right heading 210');
assert.equal(normalize('one niner zero'), '190');
assert.equal(normalize('QNH1013'), 'qnh 1013');
assert.equal(normalize('127 decimal 125'), '127d125');
assert.equal(normalize('4,000 feet'), '4000 feet');
assert.equal(normalize('1 9 or 0'), '190');

const sc = loadScenario({ ...rose, fixes: { ...rose.fixes, ...luna.fixes } });
const T = (cs, tel) => ({ cs, tel });
const traffic = [
  T('TVS024', 'Skytravel'),
  T('TVS7EM', 'Skytravel'),
  T('TVS82A', 'Skytravel'),
  T('DLH3KM', 'Lufthansa'),
  T('MTL572', 'Mitavia'),
  T('RYR2AB', 'Ryanair'),
  T('RYR8QK', 'Ryanair'),
  T('EZY45TR', 'Easy'),
  T('AUA63K', 'Austrian'),
  T('WZZ4410', 'Wizzair'),
  T('OKHUA', ''),
];
const kinds = r => r.instructions.map(i => `${i.kind}${i.value ? ` ${i.value}` : ''}`).join(' | ');
const cases = [
  // [transcript, callsign, instructions]
  ['Sky Travel 024, Rose Radar, Radar Contact. To send to Flight Level 150.', 'TVS024', 'descend 150 | radar_contact'],
  ['Sky Travel 024, Rose Radar, Radar Contact. Descend to Flight Level 150.', 'TVS024', 'descend 150 | radar_contact'],
  ['Luftanza 3-Kilo Mike, turn left heading 270.', 'DLH3KM', 'turn_left 270'],
  ['Lufthansa 3k mic, turn left heading 270.', 'DLH3KM', 'turn_left 270'],
  ['Maitavia 572, climb flight level 190.', 'MTL572', 'climb 190'],
  ['Metavia 572, climb flight level 1 9 or 0.', 'MTL572', 'climb 190'],
  ['Ryanair 2 Alpha Bravo. Contact PROD radar 127 decimal 125.', 'RYR2AB', 'contact 127.125'],
  ['Easy 4-5 Tango Romeo Proceed Direct Kilo Lima Foxtrot.', 'EZY45TR', 'direct KLF'],
  ['Sky travel 7 Echo Mike Roger Mayday. Descend Flight Level 100.', 'TVS7EM', 'descend 100 | acknowledge_emergency'],
  ['Austrian 6.3 Tilo. Reduce speed to 250 knots.', 'AUA63K', 'speed 250'],
  ['Austrian 6.3 kilo, reduced speed to 250 knots.', 'AUA63K', 'speed 250'],
  ['Sky travel 8-2 alpha. Descend to altitude 4,000 feet. QNH1013.', 'TVS82A', 'descend 4000ft | qnh 1013'],
  ['Sky travel 8.2 Alpha. Turn right heading 2.1.0. Cleared ILS approach runway 24.', 'TVS82A', 'turn_right 210 | cleared_ils 24'],
  ['Ryanair 8 QbK, climb flight level 350.', 'RYR8QK', 'climb 350'],
  ['WIS AIR-4410. Resume own navigation. Direct Lima India X-Ray.', 'WZZ4410', 'resume_navigation | direct LIX'],
  ['Wizz Air 4410. Resume own navigation. Direct Lima, India X-ray.', 'WZZ4410', 'resume_navigation | direct LIX'],
  ['Sky travels 024, negative, I say again. Descend flight level 150.', 'TVS024', 'descend 150'],
  ['Sky Travel 24. Go down to 150, please.', 'TVS024', 'descend 150'],
  ['Lufthansa 3-Kilo mic, report heading and flight level.', 'DLH3KM', 'say_heading | say_level'],
  ['Skytravel zero two four, approved', 'TVS024', 'approve'],
  ['Skytravel zero two four, unable due traffic', 'TVS024', 'deny'],
  ['Oscar Kilo Hotel Uniform Alfa, Rose Radar, radar contact', 'OKHUA', 'radar_contact'],
  ['descend flight level 150', null, 'descend 150'],
];
let fail = 0;
for (const [text, cs, want] of cases) {
  const r = parse(text, traffic, sc);
  const ok = r.callsign === cs && kinds(r) === want;
  if (!ok) fail++;
  console.log(ok ? 'ok  ' : 'FAIL', text, '=>', r.callsign, '|', kinds(r), ok ? '' : `   (want ${cs} | ${want})`);
}
const ra = parse('Skytravel eight two alfa, contact Tera Tower 118.1', [T('TVS82A', 'Skytravel')], loadScenario(app));
assert.equal(kinds(ra), 'contact 118.100');
assert.equal(fail, 0, `${fail} parser case(s) failed`);
console.log(`ok parser: ${cases.length} Whisper transcripts`);
