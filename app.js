// UI glue: radar scope, strips, push-to-talk, radio queue, debrief.
import BUILTIN from './scenarios/index.js';
import TEL from './scenarios/telephony.js';
import { areaActive, brg, dist, Game, initialCall, mismatches, playthrough, spell, spokenCs, validateScenario } from './sim.js';
import {
  audio,
  forgetKey,
  generateScenario,
  getEngine,
  getKey,
  keyRemembered,
  MODELS,
  micStart,
  micStop,
  playRadio,
  setEngine,
  setKey,
  setProgress,
  speak,
  transcribe,
  understand,
  warmUp,
} from './speech.js';

const $ = s => document.querySelector(s);
const ready = () => getEngine() === 'local' || !!getKey(); // offline mode needs no key
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`); // scenario files and transcripts are untrusted
const q = new URLSearchParams(location.search);
const loadCustom = () => {
  try {
    return JSON.parse(localStorage.getItem('atc.custom') || '[]');
  } catch {
    return [];
  }
};
const saveCustom = list => localStorage.setItem('atc.custom', JSON.stringify(list));
const SCENARIOS = [...BUILTIN, ...loadCustom().filter(c => !validateScenario(c, TEL).length)]; // skip anything corrupted in storage
const scenario = SCENARIOS.find(s => s.id === (q.get('s') || localStorage.getItem('atc.scenario'))) || SCENARIOS[0];
localStorage.setItem('atc.scenario', scenario.id);
const game = new Game(scenario);
const sc = game.sc;
if (q.has('errors')) game.errRate = +q.get('errors'); // ?errors=0.5: share of misheard instructions (default 0.15)
let speed = 1,
  timer = null,
  over = false,
  keying = false,
  keyT = 0;

$('#scn').innerHTML = SCENARIOS.map(
  s => `<option value="${esc(s.id)}" ${s === scenario ? 'selected' : ''}>${s.custom ? '★ ' : ''}${esc(s.name)} · ${esc(s.level)}</option>`,
).join('');
$('#scn').onchange = e => {
  q.set('s', e.target.value);
  location.search = q;
}; // fresh game for the new scenario
$('#brief').textContent = sc.brief;

// ---------- log ----------
function log(cls, who, text) {
  const d = document.createElement('div');
  d.className = cls;
  d.innerHTML = `<span class="mono">${clock()}</span> <b>${esc(who)}</b> ${esc(text)}`;
  $('#log').prepend(d);
}
const clock = () => fmt(game.t);

// ---------- radio: one pilot transmission at a time, never over the controller ----------
const queue = [];
let radioBusy = false;
let holdUntil = 0; // after a controller transmission, other pilots wait for the addressed one's reply
function pilotSays(ac, text, urgent = false, call = false) {
  const bytes = ready()
    ? speak(text, ac.voice, ac.accent, /^(MAYDAY|PAN)/.test(text)).catch(e => {
        log('sys', 'TTS', e.message);
        return null;
      })
    : Promise.resolve(null);
  if (urgent) holdUntil = 0;
  queue[urgent ? 'unshift' : 'push']({ ac, text, bytes, call }); // replies jump ahead of queued initial calls
  pump();
}
async function pump() {
  if (radioBusy) return;
  radioBusy = true;
  while (queue.length) {
    while (keying || performance.now() < holdUntil) await new Promise(r => setTimeout(r, 100));
    const { ac, text, bytes, call } = queue.shift();
    if (call && ac.talked) continue; // controller already spoke to it while its initial call waited: drop it
    const b = await bytes; // show the transmission when its audio is ready, not before
    $('#rx').textContent = `◀ ${ac.cs}`;
    $('#rx').classList.add('live');
    log('', ac.cs, text);
    if (b) await playRadio(b).catch(e => log('sys', 'audio', e.message));
    else await new Promise(r => setTimeout(r, 1500));
    $('#rx').textContent = 'Frequency quiet';
    $('#rx').classList.remove('live');
    await new Promise(r => setTimeout(r, 400));
  }
  radioBusy = false;
}

// ---------- controller transmission ----------
const judging = new Set(); // phraseology grades still in flight
const onFreq = () => game.acs.filter(a => a.called && !a.handedOff);

function asrPrompt() {
  const t = onFreq();
  return (
    `${sc.station}. ${t.map(a => `${spokenCs(a)} (${a.cs})`).join(', ')}. Fixes ${Object.keys(sc.fixes)
      .map(f => `${f} ${spell(f)}`)
      .join(', ')}. ` +
    'Descend flight level one five zero. Turn left heading two seven zero. Direct KLF. Contact Prague Radar one two seven decimal one two five. Radar contact. Niner.'
  );
}

async function controllerSaid(text) {
  try {
    await respond(text);
  } finally {
    holdUntil = 0;
  } // release the frequency even if nobody answers
}
async function respond(text) {
  if (!text || over) return;
  log('atc', 'ATC', text);
  const pendingText = r =>
    !r
      ? ''
      : r.kind === 'weather'
        ? `deviation ${r.value} degrees ${r.side === 'L' ? 'left' : 'right'} due weather`
        : `${r.kind === 'direct' ? 'direct' : 'flight level'} ${r.value}`;
  const traffic = onFreq().map(a => ({ ...a, spoken: spokenCs(a), pending: pendingText(a.req) }));
  let res;
  const judged = understand(text, traffic, sc, MODELS.judge); // slower, better phraseology grading, doesn't block the pilot
  try {
    res = await understand(text, traffic, sc);
  } catch (e) {
    return log('sys', 'NLU', e.message);
  }
  const tx = { t: game.t, text, ...res };
  game.transmissions.push(tx);
  const grading = judged
    .then(
      j => {
        tx.issues = j.issues;
        tx.standard = j.standard;
      },
      () => {},
    ) // judge failed: keep the fast model's notes
    .finally(() => {
      for (const i of tx.issues) game.penalise(`phraseology: ${i}`, -5);
      judging.delete(grading);
    });
  judging.add(grading);
  const ac = game.acs.find(a => a.cs === res.callsign && !a.handedOff);
  if (ac) ac.talked = true; // judge's snapshot (taken above) still says "first reply" for this one
  const reply = (who, line) => pilotSays(who, line, true); // no artificial reaction delay: the API round trips are enough
  if (!ac) {
    if (!traffic.length) return;
    game.penalise('unclear callsign, "station calling"', -10);
    return reply(traffic[0], `Station calling ${sc.station}, say again`);
  }
  const rb = game.reply(ac, res.instructions); // may contain a deliberate readback error: listen!
  if (rb) reply(ac, rb); // null = radio failure, nobody answers
}

// ---------- push to talk ----------
async function pttDown() {
  if (keying || over) return;
  if (!ready()) return openKeyDlg();
  keying = true;
  keyT = performance.now();
  $('#ptt').classList.add('rec');
  $('#ptt').textContent = '● Transmitting…';
  audio().resume();
  try {
    await micStart();
  } catch (e) {
    keying = false;
    pttUi();
    return log('sys', 'mic', e.message);
  }
}
async function pttUp() {
  if (!keying) return;
  const blob = await micStop();
  const short = performance.now() - keyT < 400;
  keying = false;
  pttUi();
  if (!blob || short) return;
  holdUntil = performance.now() + 6000;
  $('#heard').textContent = 'recognising…';
  try {
    const text = await transcribe(blob, asrPrompt());
    $('#heard').textContent = text || '(nothing heard)';
    controllerSaid(text);
  } catch (e) {
    holdUntil = 0;
    $('#heard').textContent = '–';
    log('sys', 'ASR', e.message);
  }
}
const pttUi = () => {
  $('#ptt').classList.remove('rec');
  $('#ptt').textContent = '🎙 Hold to talk (SPACE)';
};
const typing = () => document.activeElement?.tagName === 'INPUT';
addEventListener('keydown', e => {
  if (e.code === 'Space' && !e.repeat && !typing()) {
    e.preventDefault();
    pttDown();
  }
});
addEventListener('keyup', e => {
  if (e.code === 'Space' && !typing()) {
    e.preventDefault();
    pttUp();
  }
});
$('#ptt').addEventListener('pointerdown', e => {
  e.preventDefault();
  pttDown();
});
for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) $('#ptt').addEventListener(ev, pttUp);
$('#typed').addEventListener('keydown', e => {
  if (e.key !== 'Enter') return;
  if (!ready()) return openKeyDlg();
  audio().resume();
  holdUntil = performance.now() + 6000;
  controllerSaid(e.target.value.trim());
  e.target.value = '';
});

// ---------- sim loop ----------
function tick() {
  for (const e of game.tick(1)) {
    if (e.type === 'call') pilotSays(e.ac, initialCall(e.ac, sc), false, true);
    if (e.type === 'request' || e.type === 'say') pilotSays(e.ac, e.text, !!e.mayday); // distress calls go first
    if (e.type === 'nordo') log('sys', '7600', `${e.ac.cs} squawks 7600: radio failure, it will not answer`);
    if (e.type === 'apw') log('sys', 'APW', `${e.ac.cs} predicted to enter ${e.area.kind} area ${e.area.name}`);
    if (e.type === 'area') log('sys', '⛔', `${e.ac.cs} entered ${e.area.kind} area ${e.area.name} (−100)`);
    if (e.type === 'wx') log('sys', '⛈', `${e.ac.cs} flew through ${e.cell.name} (−50)`);
    if (e.type === 'constraint') log('sys', '⚠', `${e.text} (−30)`);
    if (e.type === 'stca') log('sys', 'STCA', `${e.a.cs} / ${e.b.cs} predicted to lose separation within 2 min`);
    if (e.type === 'conflict') log('sys', '⚠', `separation lost ${e.a.cs} / ${e.b.cs} (−100)`);
    if (e.type === 'landed')
      log(
        'sys',
        e.diverted ? '↩' : '⬇',
        `${e.ac.cs} ${e.diverted ? 'diverted' : 'landed'}: ${e.result.pts} pts${e.result.items.length ? ` — ${e.result.items.map(i => i[0]).join(', ')}` : ''}`,
      );
    if (e.type === 'exit')
      log(
        'sys',
        '→',
        `${e.ac.cs} left the sector: ${e.result.pts} pts${e.result.items.length ? ` — ${e.result.items.map(i => i[0]).join(', ')}` : ''}`,
      );
  }
  $('#clock').textContent = clock();
  $('#score').textContent = game.score;
  $('#score').style.color = game.score < 0 ? 'var(--warn)' : '';
  strips();
  if (game.finished) end();
}
function run(on) {
  clearInterval(timer);
  timer = null;
  if (on) timer = setInterval(tick, 1000 / speed);
  $('#start').textContent = on ? 'Pause' : game.t ? 'Resume' : 'Start';
}
$('#start').onclick = () => {
  if (over) return;
  if (!ready()) openKeyDlg();
  audio().resume();
  run(!timer);
};
for (const b of document.querySelectorAll('[data-speed]')) {
  b.onclick = () => {
    speed = +b.dataset.speed;
    for (const x of document.querySelectorAll('[data-speed]')) x.classList.toggle('on', x === b);
    if (timer) run(true);
  };
}
$('#end').onclick = () => end();

// ---------- strips ----------
function strips() {
  const live = new Map(game.acs.map(a => [a.cs, a]));
  const done = new Map(game.results.map(r => [r.cs, r]));
  $('#strips').innerHTML = sc.flights
    .map(f => {
      const a = live.get(f.cs),
        r = done.get(f.cs);
      const st = r
        ? `${r.pts} pts`
        : !a
          ? `in ${Math.max(0, Math.round(f.t - game.t))} s`
          : a.nordo
            ? 'RADIO FAILURE'
            : a.emg
              ? a.emg.call
              : a.handedOff
                ? 'transferred'
                : a.called
                  ? 'on frequency'
                  : 'inbound';
      const conflict = a && [...game.conflicts].some(k => k.split('/').includes(f.cs));
      return `<div class="strip ${r ? 'gone' : a?.called ? 'active' : ''} ${conflict ? 'conflict' : ''}">
      <span><b>${esc(f.cs)}</b> ${esc(f.type)} · ${esc(f.route.join(' '))}</span><span class="mono">${lv(f.fl)}→<b>${f.land ? `RWY ${esc(f.land)}` : lv(f.exitFl)}</b></span>
      <span style="color:var(--dim)">${esc(f.next[0])} ${esc(f.next[1])}</span><span>${st}</span></div>`;
    })
    .join('');
}

// ---------- radar ----------
const cv = $('#radar'),
  g2 = cv.getContext('2d');
function draw() {
  const W = cv.clientWidth,
    H = cv.clientHeight,
    dpr = devicePixelRatio || 1;
  if (cv.width !== W * dpr || cv.height !== H * dpr) {
    cv.width = W * dpr;
    cv.height = H * dpr;
  }
  g2.setTransform(dpr, 0, 0, dpr, 0, 0);
  const s = Math.min(W, H) / 2 / (sc.radius + 9),
    cx = W / 2,
    cy = H / 2;
  const P = p => [cx + p.x * s, cy - p.y * s];
  g2.fillStyle = '#0b0f14';
  g2.fillRect(0, 0, W, H);
  g2.font = '11px ui-monospace, monospace';

  g2.strokeStyle = '#16202b';
  g2.lineWidth = 1;
  for (let r = 10; r < sc.radius; r += 10) {
    g2.beginPath();
    g2.arc(cx, cy, r * s, 0, 7);
    g2.stroke();
  }
  g2.setLineDash([6, 6]);
  g2.strokeStyle = '#2d3e52';
  g2.beginPath();
  g2.arc(cx, cy, sc.radius * s, 0, 7);
  g2.stroke();
  g2.setLineDash([]);

  // restricted areas: magenta when active, dotted grey when not
  for (const a of sc.areas) {
    const on = areaActive(a, game.t);
    g2.beginPath();
    a.poly.forEach(([x, y], i) => {
      g2[i ? 'lineTo' : 'moveTo'](...P({ x, y }));
    });
    g2.closePath();
    g2.fillStyle = on ? 'rgba(219,97,162,0.10)' : 'rgba(125,138,153,0.05)';
    g2.fill();
    g2.setLineDash(on ? [] : [3, 4]);
    g2.strokeStyle = on ? '#db61a2' : '#4a5562';
    g2.stroke();
    g2.setLineDash([]);
    const c = a.poly.reduce((m, [x, y]) => ({ x: m.x + x / a.poly.length, y: m.y + y / a.poly.length }), { x: 0, y: 0 });
    const [lx, ly] = P(c);
    g2.fillStyle = on ? '#db61a2' : '#5b6673';
    g2.fillText(`${a.kind} ${a.name}`, lx - 20, ly - 4);
    const when = a.from != null || a.to != null ? ` ${fmt(a.from ?? 0)}-${a.to != null ? fmt(a.to) : ''}` : '';
    g2.fillText(`${fl3(a.floor)}-${fl3(a.ceiling)}${when}`, lx - 20, ly + 9);
  }
  // airport: runway, extended centreline with a tick every NM (long ones at 5, 10, 15)
  for (const r of sc.airport?.runways || []) {
    const c = (r.hdg * Math.PI) / 180;
    const T = { x: r.thr[0], y: r.thr[1] };
    const at = d => ({ x: T.x - Math.sin(c) * d, y: T.y - Math.cos(c) * d }); // d NM out on the approach side
    g2.strokeStyle = '#2d4a3e';
    g2.setLineDash([5, 4]);
    g2.beginPath();
    g2.moveTo(...P(T));
    g2.lineTo(...P(at(15)));
    g2.stroke();
    g2.setLineDash([]);
    for (let d = 1; d <= 15; d++) {
      const m = at(d);
      const k = d % 5 ? 0.25 : 0.6;
      g2.beginPath();
      g2.moveTo(...P({ x: m.x + Math.cos(c) * k, y: m.y - Math.sin(c) * k }));
      g2.lineTo(...P({ x: m.x - Math.cos(c) * k, y: m.y + Math.sin(c) * k }));
      g2.stroke();
    }
    g2.strokeStyle = '#c9d1d9';
    g2.lineWidth = 3;
    g2.beginPath();
    g2.moveTo(...P(T));
    g2.lineTo(...P({ x: T.x + Math.sin(c) * 1.6, y: T.y + Math.cos(c) * 1.6 }));
    g2.stroke();
    g2.lineWidth = 1;
    g2.fillStyle = '#8b949e';
    g2.fillText(`${sc.airport.name} ${r.id}`, ...P({ x: T.x + 0.8, y: T.y - 1.2 }));
  }
  // thunderstorms: drifting cells, green rim to yellow core
  for (const w of game.wx) {
    const [x, y] = P(w);
    const grad = g2.createRadialGradient(x, y, 0, x, y, w.r * s);
    grad.addColorStop(0, 'rgba(210,153,34,0.45)');
    grad.addColorStop(1, 'rgba(63,185,80,0.12)');
    g2.fillStyle = grad;
    g2.beginPath();
    g2.arc(x, y, w.r * s, 0, 7);
    g2.fill();
    g2.fillStyle = '#d29922';
    g2.fillText(`${w.name} ${fl3(w.top)}`, x - 18, y + 4);
  }

  g2.strokeStyle = '#1f3a2e';
  for (const chain of sc.airways) {
    g2.beginPath();
    chain.forEach((n, i) => {
      g2[i ? 'lineTo' : 'moveTo'](...P(sc.fixes[n]));
    });
    g2.stroke();
  }
  for (const [n, f] of Object.entries(sc.fixes)) {
    const [x, y] = P(f);
    g2.fillStyle = g2.strokeStyle = '#4c7a62';
    g2.beginPath(); // airway fixes: triangles, other points: crosses
    if (onAirway.has(n)) {
      g2.moveTo(x, y - 5);
      g2.lineTo(x + 4.5, y + 3);
      g2.lineTo(x - 4.5, y + 3);
      g2.closePath();
      g2.fill();
    } else {
      g2.moveTo(x - 3, y);
      g2.lineTo(x + 3, y);
      g2.moveTo(x, y - 3);
      g2.lineTo(x, y + 3);
      g2.stroke();
    }
    g2.fillStyle = '#5f7f70';
    g2.fillText(n, x - 9, y + 15);
    const c = consAt.get(n);
    if (c) {
      const txt = [c.maxFl != null && `≤${fl3(c.maxFl)}`, c.minFl != null && `≥${fl3(c.minFl)}`, c.maxSpd != null && `≤${c.maxSpd}kt`];
      g2.fillStyle = '#d29922';
      g2.fillText(txt.filter(Boolean).join(' '), x - 9, y + 27);
    }
  }

  const vec = +$('#vec').value;
  const conf = new Set([...game.conflicts].flatMap(k => k.split('/')));
  const stca = new Set([...game.stca].flatMap(k => k.split('/')));
  view = { s, cx, cy };
  const hover = nearestAc(mouse);
  labelBoxes = [];
  for (const a of game.acs) {
    const col = conf.has(a.cs)
      ? '#f85149'
      : stca.has(a.cs)
        ? '#f0883e'
        : game.apw.has(a.cs)
          ? '#db61a2'
          : a.handedOff
            ? '#3b6ea8'
            : a.called
              ? '#e6edf3'
              : '#5b6673';
    const [x, y] = P(a);
    g2.fillStyle = g2.strokeStyle = col;
    for (const t of a.trail) {
      const [tx, ty] = P(t);
      g2.fillRect(tx - 1, ty - 1, 2, 2);
    }
    g2.strokeRect(x - 3.5, y - 3.5, 7, 7);
    if (vec) {
      const d = (a.spd / 60) * vec,
        h = (a.hdg * Math.PI) / 180;
      g2.beginPath();
      g2.moveTo(x, y);
      g2.lineTo(x + Math.sin(h) * d * s, y - Math.cos(h) * d * s);
      g2.stroke();
    }
    if (conf.has(a.cs)) {
      g2.beginPath();
      g2.arc(x, y, 2.5 * s, 0, 7);
      g2.stroke();
    }
    // label: callsign / FL trend CFL XFL / GS÷10 next-fix-or-heading assigned-speed; extended on hover or tap
    const ext = hover === a || pinned.has(a.cs);
    const trend = a.vrate > 0.5 ? '↑' : a.vrate < -0.5 ? '↓' : '=';
    const cfl = Math.abs(a.cfl - a.alt) > 50 ? fl3(a.cfl / 100) : '';
    const onIls = a.appr && a.appr.state !== 'armed';
    const next = onIls ? `RWY${a.land}` : a.lnav ? (a.route[a.leg] ?? a.route.at(-1)) : `H${fl3(a.asgHdg ?? a.tgtHdg)}`;
    const lines = [
      [`${a.cs}${ext ? ` ${a.type}/${a.wake}` : ''}`, col],
      [
        `${fl3(a.alt / 100)}${trend}${cfl} ${a.land ? (a.appr ? `${a.appr.state === 'armed' ? 'ILS' : a.appr.state.toUpperCase()}${a.land}` : `R${a.land}`) : `X${fl3(a.exitFl)}`}`,
        col,
      ],
      [`${Math.round(a.spd / 10)} ${next}${a.asgSpd ? ` S${a.asgSpd}` : ''}`, col],
    ];
    if (ext) lines.push([`A${a.sq} SFL${fl3(a.tgtAlt / 100)} HDG${fl3(a.hdg)} IAS${Math.round(a.spd)}`, '#8b949e']);
    const mm = a.called && !a.handedOff ? mismatches(a) : []; // CLAM-style Mode S check: selected ≠ cleared
    if (mm.length) lines.push([`⚠ ${mm.join(' ')}`, '#d29922']);
    if (a.emg || a.nordo) lines.push([a.nordo ? 'RCF 7600' : `EMG ${a.sq === '7700' ? '7700' : 'PAN'}`, '#f85149']);
    const rq = a.req;
    if (rq)
      lines.push([
        `REQ ${rq.kind === 'weather' ? `WX ${rq.side}${rq.value}` : rq.kind === 'level' ? `FL${fl3(rq.value)}` : rq.value}`,
        '#58a6ff',
      ]);
    // label at its (possibly dragged) offset; a leader line once it has been moved away from the symbol
    const off = labelOff.get(a.cs) || { dx: 9, dy: -12 };
    const lx = x + off.dx;
    const ly = y + off.dy;
    const w = Math.max(...lines.map(([l]) => g2.measureText(l).width));
    if (Math.hypot(off.dx - 9, off.dy + 12) > 4) {
      // leader: from the symbol's edge to the nearest point of the label box (3 px padding), never through the text
      const bx0 = lx - 3;
      const by0 = ly - 13;
      const bx1 = lx + w + 3;
      const by1 = ly - 13 + lines.length * 12 + 6;
      const tx = Math.min(Math.max(x, bx0), bx1);
      const ty = Math.min(Math.max(y, by0), by1);
      const d = Math.hypot(tx - x, ty - y);
      if (d > 8) {
        g2.strokeStyle = col;
        g2.beginPath();
        g2.moveTo(x + ((tx - x) / d) * 6, y + ((ty - y) / d) * 6);
        g2.lineTo(tx, ty);
        g2.stroke();
      }
    }
    lines.forEach(([l, c], i) => {
      g2.fillStyle = c;
      g2.fillText(l, lx, ly + i * 12);
    });
    labelBoxes.push({ cs: a.cs, x: lx, y: ly - 10, w, h: lines.length * 12 });
  }

  // range/bearing lines
  g2.strokeStyle = g2.fillStyle = '#e3b341';
  rbls = rbls.filter(l => l.every(e => e.cs == null || game.acs.some(a => a.cs === e.cs)));
  for (const [p, q] of rbls.concat(rblStart && mouse ? [[rblStart, toNm(mouse)]] : [])) {
    const A = endPos(p),
      B = endPos(q);
    const [x1, y1] = P(A),
      [x2, y2] = P(B);
    g2.setLineDash([4, 3]);
    g2.beginPath();
    g2.moveTo(x1, y1);
    g2.lineTo(x2, y2);
    g2.stroke();
    g2.setLineDash([]);
    g2.fillText(`${dist(A, B).toFixed(1)} NM ${fl3(brg(A, B))}°`, (x1 + x2) / 2 + 6, (y1 + y2) / 2 - 6);
  }
  requestAnimationFrame(draw);
}
requestAnimationFrame(draw);

const onAirway = new Set(sc.airways.flat());
const lv = n => (sc.ta && n * 100 <= sc.ta ? `A${String(n).padStart(3, '0')}` : `FL${String(n).padStart(3, '0')}`);
const consAt = new Map(sc.constraints.map(c => [c.fix, c]));

// ---------- radar interaction: hover/tap = extended label, Measure = range/bearing line ----------
const fl3 = n => String(Math.round(n) || (n === 0 ? 0 : 360)).padStart(3, '0');
let view = { s: 1, cx: 0, cy: 0 },
  mouse = null,
  measuring = false,
  rblStart = null,
  rbls = [];
const pinned = new Set();
const toNm = ([px, py]) => ({ x: (px - view.cx) / view.s, y: (view.cy - py) / view.s });
const nearestAc = m => {
  if (!m) return null;
  let best = null,
    bd = 14;
  for (const a of game.acs) {
    const d = Math.hypot(view.cx + a.x * view.s - m[0], view.cy - a.y * view.s - m[1]);
    if (d < bd) {
      bd = d;
      best = a;
    }
  }
  return best;
};
const endPos = e => (e.cs != null ? game.acs.find(a => a.cs === e.cs) : e); // an end snapped to an aircraft follows it
const canvasXY = e => {
  const r = cv.getBoundingClientRect();
  return [e.clientX - r.left, e.clientY - r.top];
};
// drag a label (mouse or finger) to untangle stacks; the offset sticks to that aircraft
const labelOff = new Map();
let labelBoxes = [];
let drag = null;
cv.addEventListener('pointerdown', e => {
  if (measuring) return;
  const [mx, my] = canvasXY(e);
  const box = labelBoxes.findLast(b => mx >= b.x && mx <= b.x + b.w && my >= b.y && my <= b.y + b.h);
  if (!box) return;
  drag = { cs: box.cs, mx, my, off: { ...(labelOff.get(box.cs) || { dx: 9, dy: -12 }) }, moved: false };
  cv.setPointerCapture(e.pointerId);
});
cv.addEventListener('pointermove', e => {
  mouse = canvasXY(e);
  if (!drag) return;
  const [mx, my] = mouse;
  if (Math.hypot(mx - drag.mx, my - drag.my) > 3) drag.moved = true;
  labelOff.set(drag.cs, { dx: drag.off.dx + mx - drag.mx, dy: drag.off.dy + my - drag.my });
});
cv.addEventListener('pointerup', () => {
  if (drag?.moved) suppressClick = true; // a drag is not a tap-to-pin
  drag = null;
});
let suppressClick = false;
cv.addEventListener('pointerleave', () => {
  mouse = null;
});
cv.addEventListener('click', e => {
  if (suppressClick) {
    suppressClick = false;
    return;
  }
  const m = canvasXY(e),
    ac = nearestAc(m);
  if (!measuring) {
    if (ac) pinned.has(ac.cs) ? pinned.delete(ac.cs) : pinned.add(ac.cs);
    return;
  }
  const end = ac ? { cs: ac.cs } : toNm(m);
  if (!rblStart) rblStart = end;
  else {
    rbls.push([rblStart, end]);
    rblStart = null;
  }
});
const setMeasuring = on => {
  measuring = on;
  rblStart = null;
  $('#measure').classList.toggle('on', on);
};
$('#measure').onclick = () => setMeasuring(!measuring);
$('#clearRbl').onclick = () => {
  rbls = [];
  setMeasuring(false);
};
addEventListener('keydown', e => {
  if (e.key === 'Escape') setMeasuring(false);
});

// ---------- debrief ----------
async function end() {
  if (over) return;
  over = true;
  run(false);
  await Promise.allSettled([...judging]);
  const sc0 = game.score,
    max = game.maxScore,
    pct = Math.max(0, Math.round((sc0 / max) * 100));
  const stars = pct >= 90 ? '★★★' : pct >= 70 ? '★★☆' : pct >= 40 ? '★☆☆' : '☆☆☆';
  const best = Math.max(sc0, +(localStorage.getItem(`atc.best.${sc.name}`) ?? -Infinity));
  localStorage.setItem(`atc.best.${sc.name}`, best);
  const unfinished = game.acs.map(a => a.cs).concat(game.pending.map(f => f.cs));
  const pts = p => `<td class="${p < 0 ? 'pts-neg' : 'pts-pos'} mono">${p > 0 ? '+' : ''}${p}</td>`;
  const bad = game.transmissions.filter(t => t.issues.length);
  $('#debrief').innerHTML = `
    <h2>Debrief — ${esc(sc.name)}</h2>
    <div class="big">${sc0} <span style="font-size:1rem;color:var(--dim)">/ ${max} · ${pct}% · best ${best}</span> ${stars}</div>
    <h3>Flights</h3><table>${game.results.map(r => `<tr><td><b>${esc(r.cs)}</b></td>${pts(r.pts)}<td>${r.items.map(i => `${esc(i[0])} (${i[1]})`).join('<br>') || 'clean hand-off at the right level'}</td></tr>`).join('')}
      ${unfinished.map(cs => `<tr><td><b>${esc(cs)}</b></td><td class="mono">0</td><td>still in the sector when the exercise ended</td></tr>`).join('')}</table>
    <h3>Events</h3><table>${
      game.penalties
        .filter(p => !p.text.startsWith('phraseology'))
        .map(p => `<tr><td class="mono">${fmt(p.t)}</td>${pts(p.pts)}<td>${esc(p.text)}</td></tr>`)
        .join('') || '<tr><td>none</td></tr>'
    }</table>
    <h3>Phraseology (${game.transmissions.length - bad.length}/${game.transmissions.length} transmissions clean, −5 per issue)${getEngine() === 'local' ? ' – not graded in offline mode' : ''}</h3>
    <table>${bad.map(t => `<tr><td class="mono">${fmt(t.t)}</td><td>“${esc(t.text)}”<br><span style="color:var(--warn)">${t.issues.map(esc).join('<br>')}</span>${t.standard ? `<br><span style="color:var(--acc)">✓ ${esc(t.standard)}</span>` : ''}</td></tr>`).join('') || '<tr><td>no issues</td></tr>'}</table>
    <p><button type="button" id="again">Play again</button> <button type="button" id="debriefClose">Close</button></p>`;
  $('#again').onclick = () => location.reload(); // no inline handlers: the CSP forbids them
  $('#debriefClose').onclick = () => $('#debrief').close();
  $('#debrief').showModal();
}
const fmt = t => `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

// ---------- scenarios: generate / import / export / delete ----------
const playScenario = id => {
  q.set('s', id);
  location.search = q;
};
const status = t => {
  $('#genStatus').textContent = t;
};
// Checks a candidate; returns problems or '' if it is fine to keep.
function check(s) {
  const err = validateScenario(s, TEL);
  if (err.length) return err.join('\n');
  const p = playthrough(s);
  return p.finished ? '' : 'left alone, it did not finish within 40 minutes (routes too long or flights too slow)';
}
$('#scnTools').onclick = () => {
  $('#scnDelete').disabled = !scenario.custom;
  $('#scnDlg').showModal();
};
$('#scnClose').onclick = () => $('#scnDlg').close();
$('#genGo').onclick = async () => {
  if (getEngine() === 'local' || !getKey())
    return status('Generating scenarios needs the OpenAI engine and a key (Speech engine in the API key dialog).');
  const req = $('#genReq').value.trim(),
    level = $('#genLevel').value;
  $('#genGo').disabled = true;
  let feedback = '';
  try {
    for (let attempt = 1; attempt <= 2; attempt++) {
      status(`generating${attempt > 1 ? ' (fixing problems)' : ''}… about a minute`);
      const s = await generateScenario(req, level, TEL, feedback);
      feedback = check(s);
      if (feedback) {
        status(`attempt ${attempt} rejected:\n${feedback}`);
        continue;
      }
      const p = playthrough(s);
      saveCustom([...loadCustom(), s]);
      status(`✓ ${s.name}: ${s.flights.length} flights, ~${p.minutes} min at ×1, ${p.conflicts} conflicts if left alone. Starting…`);
      return setTimeout(() => playScenario(s.id), 1500);
    }
    status(`gave up after 2 attempts:\n${feedback}`);
  } catch (e) {
    status(`error: ${e.message}`);
  } finally {
    $('#genGo').disabled = false;
  }
};
$('#scnExport').onclick = () => {
  const { custom, ...s } = scenario;
  const a = Object.assign(document.createElement('a'), {
    href: URL.createObjectURL(new Blob([JSON.stringify(s, null, 2)], { type: 'application/json' })),
    download: `${s.id}-${s.name.replace(/\W+/g, '_')}.json`,
  });
  a.click();
  URL.revokeObjectURL(a.href);
};
$('#scnImportBtn').onclick = () => $('#scnImport').click();
$('#scnImport').onchange = async e => {
  const file = e.target.files[0];
  if (!file) return;
  let s;
  try {
    s = JSON.parse(await file.text());
  } catch {
    return status('import: not valid JSON');
  }
  const problems = check(s);
  if (problems) return status(`import rejected:\n${problems}`);
  if (SCENARIOS.some(x => x.id === s.id)) s.id = `c${Date.now().toString(36)}`; // never shadow a built-in or another import
  saveCustom([...loadCustom(), { ...s, custom: true }]);
  status(`✓ imported ${s.name}. Starting…`);
  setTimeout(() => playScenario(s.id), 1000);
};
$('#scnDelete').onclick = () => {
  if (!scenario.custom || !confirm(`Delete ${scenario.name} from this browser?`)) return;
  saveCustom(loadCustom().filter(s => s.id !== scenario.id));
  localStorage.removeItem('atc.scenario');
  playScenario(BUILTIN[0].id);
};

// ---------- phraseology quick reference: modal (iframe of phraseology.html) or its own tab ----------
const openRef = () => {
  if (!$('#refFrame').getAttribute('src')) $('#refFrame').src = 'phraseology.html'; // loaded on first open
  $('#refDlg').showModal();
};
$('#refBtn').onclick = openRef;
$('#refClose').onclick = () => $('#refDlg').close();
$('#refPop').onclick = () => $('#refDlg').close();
addEventListener('keydown', e => {
  if (e.key === '?' && !typing()) openRef();
});

// ---------- settings ----------
function openKeyDlg() {
  keyUi();
  $('#keyDlg').showModal();
}
const keyUi = () => {
  for (const r of document.querySelectorAll('[name=engine]')) r.checked = r.value === getEngine();
  $('#keyIn').value = getKey();
  $('#keyRemember').checked = keyRemembered();
  $('#keyState').textContent = !getKey()
    ? 'No key set.'
    : keyRemembered()
      ? 'Key saved on this device.'
      : 'Key kept until this tab closes.';
};
$('#settings').onclick = () => openKeyDlg();
$('#keySave').onclick = () => {
  setKey($('#keyIn').value, $('#keyRemember').checked);
  $('#keyDlg').close();
};
$('#keyForget').onclick = () => {
  forgetKey();
  keyUi();
};
$('#keyClose').onclick = () => $('#keyDlg').close();
for (const r of document.querySelectorAll('[name=engine]')) r.onchange = () => setEngine(r.value);
// offline mode: show model download progress, and allow downloading before the first transmission
// one line per model; Whisper downloads several files at once, so sum them per model
const dl = { asr: new Map(), tts: new Map() };
setProgress(p => {
  dl[p.kind].set(p.file, p);
  const files = [...dl[p.kind].values()];
  const mb = n => (n / 1e6).toFixed(0);
  const loaded = files.reduce((s, f) => s + (f.loaded || 0), 0);
  const total = files.reduce((s, f) => s + (f.total || 0), 0);
  $(`#${p.kind}State`).textContent = !loaded && !total ? 'starting…' : `downloading… ${mb(loaded)}${total ? ` / ${mb(total)}` : ''} MB`;
});
$('#warmUp').onclick = async () => {
  setEngine('local');
  keyUi();
  const jobs = warmUp();
  for (const kind of ['asr', 'tts']) {
    $(`#${kind}State`).textContent = 'loading…';
    jobs[kind].then(
      () => ($(`#${kind}State`).textContent = '✓ ready (cached by the browser)'),
      e => ($(`#${kind}State`).textContent = `failed: ${e.message}`),
    );
  }
};
strips();
