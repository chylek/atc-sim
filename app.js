// UI glue: radar scope, strips, push-to-talk, radio queue, debrief.
import rose from './scenarios/rose1.js';
import { Game, initialCall, readback, spokenCs, spell, vs } from './sim.js';
import { MODELS, transcribe, understand, speak, playRadio, audio, micStart, micStop, getKey, setKey } from './speech.js';

const $ = s => document.querySelector(s);
const game = new Game(rose);
const sc = game.sc;
let speed = 1, timer = null, over = false, keying = false, keyT = 0;

$('#scn').textContent = sc.name;

// ---------- log ----------
function log(cls, who, text) {
  const d = document.createElement('div');
  d.className = cls;
  d.innerHTML = `<span class="mono">${clock()}</span> <b>${who}</b> ${text}`;
  $('#log').prepend(d);
}
const clock = () => fmt(game.t);

// ---------- radio: one pilot transmission at a time, never over the controller ----------
const queue = [];
let radioBusy = false;
let holdUntil = 0; // after a controller transmission, other pilots wait for the addressed one's reply
function pilotSays(ac, text, urgent = false) {
  const bytes = getKey() ? speak(text, ac.voice, ac.accent).catch(e => (log('sys', 'TTS', e.message), null)) : Promise.resolve(null);
  if (urgent) holdUntil = 0;
  queue[urgent ? 'unshift' : 'push']({ ac, text, bytes }); // replies jump ahead of queued initial calls
  pump();
}
async function pump() {
  if (radioBusy) return;
  radioBusy = true;
  while (queue.length) {
    while (keying || performance.now() < holdUntil) await new Promise(r => setTimeout(r, 100));
    const { ac, text, bytes } = queue.shift();
    const b = await bytes; // show the transmission when its audio is ready, not before
    $('#rx').textContent = `◀ ${ac.cs}`; $('#rx').classList.add('live');
    log('', ac.cs, text);
    if (b) await playRadio(b).catch(e => log('sys', 'audio', e.message));
    else await new Promise(r => setTimeout(r, 1500));
    $('#rx').textContent = 'Frequency quiet'; $('#rx').classList.remove('live');
    await new Promise(r => setTimeout(r, 400));
  }
  radioBusy = false;
}

// ---------- controller transmission ----------
const judging = new Set(); // phraseology grades still in flight
const onFreq = () => game.acs.filter(a => a.called && !a.handedOff);

function asrPrompt() {
  const t = onFreq();
  return `${sc.station}. ${t.map(a => `${spokenCs(a)} (${a.cs})`).join(', ')}. Fixes ${Object.keys(sc.fixes).map(f => `${f} ${spell(f)}`).join(', ')}. `
    + 'Descend flight level one five zero. Turn left heading two seven zero. Direct KLF. Contact Prague Radar one two seven decimal one two five. Radar contact. Niner.';
}

async function controllerSaid(text) {
  try { await respond(text); } finally { holdUntil = 0; } // release the frequency even if nobody answers
}
async function respond(text) {
  if (!text || over) return;
  log('atc', 'ATC', text);
  const traffic = onFreq().map(a => ({ ...a, spoken: spokenCs(a) }));
  let res;
  const judged = understand(text, traffic, sc, MODELS.judge); // slower, better phraseology grading, doesn't block the pilot
  try { res = await understand(text, traffic, sc); } catch (e) { return log('sys', 'NLU', e.message); }
  const tx = { t: game.t, text, ...res };
  game.transmissions.push(tx);
  const grading = judged.then(j => { tx.issues = j.issues; tx.standard = j.standard; }, () => {}) // judge failed: keep the fast model's notes
    .finally(() => { tx.issues.forEach(i => game.penalise(`phraseology: ${i}`, -5)); judging.delete(grading); });
  judging.add(grading);
  const ac = game.acs.find(a => a.cs === res.callsign && !a.handedOff);
  if (ac) ac.talked = true; // judge's snapshot (taken above) still says "first reply" for this one
  const reply = (who, line) => pilotSays(who, line, true); // no artificial reaction delay: the API round trips are enough
  if (!ac) {
    if (!traffic.length) return;
    game.penalise('unclear callsign, "station calling"', -10);
    return reply(traffic[0], `Station calling ${sc.station}, say again`);
  }
  const rb = readback(ac, res.instructions, sc);
  if (rb.startsWith('Say again')) game.penalise(`${ac.cs} did not understand, said "say again"`, -10);
  reply(ac, rb);
}

// ---------- push to talk ----------
async function pttDown() {
  if (keying || over) return;
  if (!getKey()) return $('#keyDlg').showModal();
  keying = true; keyT = performance.now();
  $('#ptt').classList.add('rec'); $('#ptt').textContent = '● Transmitting…';
  audio().resume();
  try { await micStart(); } catch (e) { keying = false; pttUi(); return log('sys', 'mic', e.message); }
}
async function pttUp() {
  if (!keying) return;
  const blob = await micStop();
  const short = performance.now() - keyT < 400;
  keying = false; pttUi();
  if (!blob || short) return;
  holdUntil = performance.now() + 6000;
  $('#heard').textContent = 'recognising…';
  try {
    const text = await transcribe(blob, asrPrompt());
    $('#heard').textContent = text || '(nothing heard)';
    controllerSaid(text);
  } catch (e) { holdUntil = 0; $('#heard').textContent = '–'; log('sys', 'ASR', e.message); }
}
const pttUi = () => { $('#ptt').classList.remove('rec'); $('#ptt').textContent = '🎙 Hold to talk (SPACE)'; };
const typing = () => document.activeElement?.tagName === 'INPUT';
addEventListener('keydown', e => { if (e.code === 'Space' && !e.repeat && !typing()) { e.preventDefault(); pttDown(); } });
addEventListener('keyup', e => { if (e.code === 'Space' && !typing()) { e.preventDefault(); pttUp(); } });
$('#ptt').addEventListener('pointerdown', e => { e.preventDefault(); pttDown(); });
['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => $('#ptt').addEventListener(ev, pttUp));
$('#typed').addEventListener('keydown', e => {
  if (e.key !== 'Enter') return;
  if (!getKey()) return $('#keyDlg').showModal();
  audio().resume();
  holdUntil = performance.now() + 6000;
  controllerSaid(e.target.value.trim()); e.target.value = '';
});

// ---------- sim loop ----------
function tick() {
  for (const e of game.tick(1)) {
    if (e.type === 'call') pilotSays(e.ac, initialCall(e.ac, sc));
    if (e.type === 'conflict') log('sys', '⚠', `separation lost ${e.a.cs} / ${e.b.cs} (−100)`);
    if (e.type === 'exit') log('sys', '→', `${e.ac.cs} left the sector: ${e.result.pts} pts${e.result.items.length ? ' — ' + e.result.items.map(i => i[0]).join(', ') : ''}`);
  }
  $('#clock').textContent = clock();
  $('#score').textContent = game.score;
  $('#score').style.color = game.score < 0 ? 'var(--warn)' : '';
  strips();
  if (game.finished) end();
}
function run(on) {
  clearInterval(timer); timer = null;
  if (on) timer = setInterval(tick, 1000 / speed);
  $('#start').textContent = on ? 'Pause' : (game.t ? 'Resume' : 'Start');
}
$('#start').onclick = () => { if (over) return; if (!getKey()) $('#keyDlg').showModal(); audio().resume(); run(!timer); };
document.querySelectorAll('[data-speed]').forEach(b => b.onclick = () => {
  speed = +b.dataset.speed;
  document.querySelectorAll('[data-speed]').forEach(x => x.classList.toggle('on', x === b));
  if (timer) run(true);
});
$('#end').onclick = () => end();

// ---------- strips ----------
function strips() {
  const live = new Map(game.acs.map(a => [a.cs, a]));
  const done = new Map(game.results.map(r => [r.cs, r]));
  $('#strips').innerHTML = sc.flights.map(f => {
    const a = live.get(f.cs), r = done.get(f.cs);
    const st = r ? `${r.pts} pts` : !a ? `in ${Math.max(0, Math.round(f.t - game.t))} s` : a.handedOff ? 'transferred' : a.called ? 'on frequency' : 'inbound';
    const conflict = a && [...game.conflicts].some(k => k.split('/').includes(f.cs));
    return `<div class="strip ${r ? 'gone' : a?.called ? 'active' : ''} ${conflict ? 'conflict' : ''}">
      <span><b>${f.cs}</b> ${f.type} · ${f.route.join(' ')}</span><span class="mono">FL${String(f.fl).padStart(3, '0')}→<b>${String(f.exitFl).padStart(3, '0')}</b></span>
      <span style="color:var(--dim)">${f.next[0]} ${f.next[1]}</span><span>${st}</span></div>`;
  }).join('');
}

// ---------- radar ----------
const cv = $('#radar'), g2 = cv.getContext('2d');
function draw() {
  const W = cv.clientWidth, H = cv.clientHeight, dpr = devicePixelRatio || 1;
  if (cv.width !== W * dpr || cv.height !== H * dpr) { cv.width = W * dpr; cv.height = H * dpr; }
  g2.setTransform(dpr, 0, 0, dpr, 0, 0);
  const s = Math.min(W, H) / 2 / (sc.radius + 9), cx = W / 2, cy = H / 2;
  const P = p => [cx + p.x * s, cy - p.y * s];
  g2.fillStyle = '#0b0f14'; g2.fillRect(0, 0, W, H);
  g2.font = '11px ui-monospace, monospace';

  g2.strokeStyle = '#16202b'; g2.lineWidth = 1;
  for (let r = 10; r < sc.radius; r += 10) { g2.beginPath(); g2.arc(cx, cy, r * s, 0, 7); g2.stroke(); }
  g2.setLineDash([6, 6]); g2.strokeStyle = '#2d3e52';
  g2.beginPath(); g2.arc(cx, cy, sc.radius * s, 0, 7); g2.stroke(); g2.setLineDash([]);

  const cap = sc.fixes.CAP;
  g2.strokeStyle = '#1f3a2e';
  for (const [n, f] of Object.entries(sc.fixes)) if (Math.hypot(f.x, f.y) > 30) { g2.beginPath(); g2.moveTo(...P(cap)); g2.lineTo(...P(f)); g2.stroke(); }
  for (const [n, f] of Object.entries(sc.fixes)) {
    const [x, y] = P(f), outer = Math.hypot(f.x, f.y) > 30;
    g2.fillStyle = g2.strokeStyle = '#4c7a62';
    g2.beginPath();
    if (outer || n === 'CAP') { g2.moveTo(x, y - 5); g2.lineTo(x + 4.5, y + 3); g2.lineTo(x - 4.5, y + 3); g2.closePath(); g2.fill(); }
    else { g2.moveTo(x - 3, y); g2.lineTo(x + 3, y); g2.moveTo(x, y - 3); g2.lineTo(x, y + 3); g2.stroke(); }
    g2.fillStyle = '#5f7f70'; g2.fillText(n, x - 9, y + 15);
  }

  const vec = +$('#vec').value;
  const conf = new Set([...game.conflicts].flatMap(k => k.split('/')));
  for (const a of game.acs) {
    const col = conf.has(a.cs) ? '#f85149' : a.handedOff ? '#3b6ea8' : a.called ? '#e6edf3' : '#5b6673';
    const [x, y] = P(a);
    g2.fillStyle = g2.strokeStyle = col;
    for (const t of a.trail) { const [tx, ty] = P(t); g2.fillRect(tx - 1, ty - 1, 2, 2); }
    g2.strokeRect(x - 3.5, y - 3.5, 7, 7);
    if (vec) {
      const d = a.spd / 60 * vec, h = a.hdg * Math.PI / 180;
      g2.beginPath(); g2.moveTo(x, y); g2.lineTo(x + Math.sin(h) * d * s, y - Math.cos(h) * d * s); g2.stroke();
    }
    if (conf.has(a.cs)) { g2.beginPath(); g2.arc(x, y, 2.5 * s, 0, 7); g2.stroke(); }
    const fl = String(Math.round(a.alt / 100)).padStart(3, '0');
    const trend = ['↓', '=', '↑'][vs(a) + 1];
    const cfl = a.tgtAlt !== a.alt ? String(a.tgtAlt / 100).padStart(3, '0') : '';
    const next = a.lnav ? (a.route[a.leg] ?? a.route.at(-1)) : `H${String(Math.round(a.tgtHdg) || 360).padStart(3, '0')}`;
    [a.cs, `${fl}${trend}${cfl}`, `${Math.round(a.spd / 10)} ${next}`].forEach((l, i) => g2.fillText(l, x + 9, y - 12 + i * 12));
  }
  requestAnimationFrame(draw);
}
requestAnimationFrame(draw);

// ---------- debrief ----------
async function end() {
  if (over) return;
  over = true; run(false);
  await Promise.allSettled([...judging]);
  const sc0 = game.score, max = game.maxScore, pct = Math.max(0, Math.round(sc0 / max * 100));
  const stars = pct >= 90 ? '★★★' : pct >= 70 ? '★★☆' : pct >= 40 ? '★☆☆' : '☆☆☆';
  const best = Math.max(sc0, +(localStorage.getItem('atc.best.' + sc.name) ?? -Infinity));
  localStorage.setItem('atc.best.' + sc.name, best);
  const unfinished = game.acs.map(a => a.cs).concat(game.pending.map(f => f.cs));
  const pts = p => `<td class="${p < 0 ? 'pts-neg' : 'pts-pos'} mono">${p > 0 ? '+' : ''}${p}</td>`;
  const bad = game.transmissions.filter(t => t.issues.length);
  $('#debrief').innerHTML = `
    <h2>Debrief — ${sc.name}</h2>
    <div class="big">${sc0} <span style="font-size:1rem;color:var(--dim)">/ ${max} · ${pct}% · best ${best}</span> ${stars}</div>
    <h3>Flights</h3><table>${game.results.map(r => `<tr><td><b>${r.cs}</b></td>${pts(r.pts)}<td>${r.items.map(i => `${i[0]} (${i[1]})`).join('<br>') || 'clean hand-off at the right level'}</td></tr>`).join('')}
      ${unfinished.map(cs => `<tr><td><b>${cs}</b></td><td class="mono">0</td><td>still in the sector when the exercise ended</td></tr>`).join('')}</table>
    <h3>Penalties</h3><table>${game.penalties.filter(p => !p.text.startsWith('phraseology')).map(p => `<tr><td class="mono">${fmt(p.t)}</td>${pts(p.pts)}<td>${p.text}</td></tr>`).join('') || '<tr><td>none</td></tr>'}</table>
    <h3>Phraseology (${game.transmissions.length - bad.length}/${game.transmissions.length} transmissions clean, −5 per issue)</h3>
    <table>${bad.map(t => `<tr><td class="mono">${fmt(t.t)}</td><td>“${t.text}”<br><span style="color:var(--warn)">${t.issues.join('<br>')}</span>${t.standard ? `<br><span style="color:var(--acc)">✓ ${t.standard}</span>` : ''}</td></tr>`).join('') || '<tr><td>no issues</td></tr>'}</table>
    <p><button onclick="location.reload()">Play again</button> <button onclick="this.closest('dialog').close()">Close</button></p>`;
  $('#debrief').showModal();
}
const fmt = t => `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

// ---------- settings ----------
$('#settings').onclick = () => { $('#keyIn').value = getKey(); $('#keyDlg').showModal(); };
$('#keySave').onclick = () => { setKey($('#keyIn').value); $('#keyDlg').close(); };
$('#keyClose').onclick = () => $('#keyDlg').close();
strips();
