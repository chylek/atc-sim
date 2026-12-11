// Simulation, pilot behaviour and scoring. Pure JS, no DOM: runs in node for tests.
// Units: NM, feet, knots, degrees, seconds. x east, y north, CAP at origin.

const R2D = 180 / Math.PI;
export const norm = d => ((d % 360) + 360) % 360;
export const turnDiff = (from, to) => ((to - from + 540) % 360) - 180; // signed, + = right
export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export const brg = (a, b) => norm(Math.atan2(b.x - a.x, b.y - a.y) * R2D);
const O = { x: 0, y: 0 };

const PERF = {
  // ft/min climb, ft/min descent, kt min/max, kt/s
  jet: { roc: 2200, rod: 2200, min: 160, max: 340, acc: 1 },
  prop: { roc: 1300, rod: 1500, min: 120, max: 260, acc: 0.7 },
  light: { roc: 600, rod: 700, min: 70, max: 130, acc: 0.5 },
};
const TURN_RATE = 3; // deg/s, standard rate
const SEP_NM = 5,
  SEP_FT = 1000;
const WAKE = { C172: 'L' }; // everything else in the scenarios is Medium
const squawk = cs =>
  [...cs]
    .reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7)
    .toString(8)
    .slice(-4)
    .padStart(4, '1');

// ---------- spoken phraseology ----------
const DIG = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'niner'];
const ALPHA = Object.fromEntries(
  'alfa bravo charlie delta echo foxtrot golf hotel india juliett kilo lima mike november oscar papa quebec romeo sierra tango uniform victor whiskey xray yankee zulu'
    .split(' ')
    .map((w, i) => [String.fromCharCode(65 + i), w]),
);
export const spell = s => [...String(s).toUpperCase()].map(c => (c === '.' ? 'decimal' : /\d/.test(c) ? DIG[c] : ALPHA[c] || c)).join(' ');
export const spokenCs = ac => (ac.tel ? `${ac.tel} ${spell(ac.cs.slice(3))}` : spell(ac.cs));
export const spokenFl = fl => `flight level ${spell(String(fl).padStart(3, '0'))}`;
export const spokenHdg = h => spell(String(h).padStart(3, '0'));
export const normFreq = f => {
  const n = parseFloat(
    String(f)
      .replace(/decimal|,/gi, '.')
      .replace(/[^\d.]/g, ''),
  );
  return Number.isNaN(n) ? '' : n.toFixed(3);
};

// ---------- aircraft ----------
export function spawn(f, sc) {
  const entry = sc.fixes[f.route[0]];
  const b = brg(O, entry),
    d = Math.hypot(entry.x, entry.y) + 10;
  const ac = {
    ...f,
    plan: f.route,
    route: [...f.route],
    leg: 0,
    lnav: true,
    turn: null,
    x: d * Math.sin(b / R2D),
    y: d * Math.cos(b / R2D),
    alt: f.fl * 100,
    spd: f.spd,
    tgtAlt: f.fl * 100,
    tgtSpd: f.spd,
    trail: [],
    trailT: 0,
    called: false,
    radarContact: false,
    handedOff: false,
    transferFreq: null,
    // what the controller cleared (system label) vs. what the pilot set (tgt*, = Mode S selected values)
    cfl: f.fl * 100,
    asgHdg: null,
    asgSpd: null,
    rbErr: null,
    wake: WAKE[f.type] || 'M',
    sq: squawk(f.cs),
  };
  ac.hdg = ac.tgtHdg = brg(ac, entry);
  return ac;
}

export function step(ac, dt, fixes) {
  const p = PERF[ac.perf];
  if (ac.lnav && ac.leg < ac.route.length) {
    const fx = fixes[ac.route[ac.leg]];
    const d = dist(ac, fx),
      b = brg(ac, fx);
    // fly-by: switch leg when close, or when the fix is already behind us
    if (d < 1.5 || (d < 4 && Math.abs(turnDiff(ac.hdg, b)) > 100)) ac.leg++;
    else {
      ac.tgtHdg = b;
      ac.turn = null;
    }
  } else if (ac.lnav) ac.tgtHdg = Math.round(brg(O, fixes[ac.route.at(-1)])); // past the last fix: outbound radial

  const need =
    ac.turn === 'L' ? norm(ac.hdg - ac.tgtHdg) : ac.turn === 'R' ? norm(ac.tgtHdg - ac.hdg) : Math.abs(turnDiff(ac.hdg, ac.tgtHdg));
  const dir = ac.turn === 'L' ? -1 : ac.turn === 'R' ? 1 : Math.sign(turnDiff(ac.hdg, ac.tgtHdg));
  if (need <= TURN_RATE * dt) {
    ac.hdg = ac.tgtHdg;
    ac.turn = null;
  } else ac.hdg = norm(ac.hdg + dir * TURN_RATE * dt);

  const da = ac.tgtAlt - ac.alt,
    rate = ((da > 0 ? p.roc : p.rod) / 60) * dt;
  ac.alt = Math.abs(da) <= rate ? ac.tgtAlt : ac.alt + Math.sign(da) * rate;
  const ds = ac.tgtSpd - ac.spd;
  ac.spd = Math.abs(ds) <= p.acc * dt ? ac.tgtSpd : ac.spd + Math.sign(ds) * p.acc * dt;

  const nm = (ac.spd / 3600) * dt;
  ac.x += Math.sin(ac.hdg / R2D) * nm;
  ac.y += Math.cos(ac.hdg / R2D) * nm;
  ac.trailT += dt;
  if (ac.trailT >= 5) {
    ac.trailT = 0;
    ac.trail.push({ x: ac.x, y: ac.y });
    if (ac.trail.length > 6) ac.trail.shift();
  }
}

export const vs = ac => Math.sign(ac.tgtAlt - ac.alt); // -1 descending, 0 level, 1 climbing

// ---------- pilot ----------
export function initialCall(ac, sc) {
  const lvl = vs(ac)
    ? `passing ${spokenFl(Math.round(ac.alt / 100))}, ${vs(ac) > 0 ? 'climbing' : 'descending'} ${spokenFl(ac.tgtAlt / 100)}`
    : spokenFl(ac.alt / 100);
  return `${sc.station}, ${spokenCs(ac)}, ${lvl}`;
}

const toFl = v => {
  const n = parseInt(String(v).replace(/\D/g, ''), 10);
  return n >= 1000 ? Math.round(n / 100) : n;
};

// Applies one understood instruction. Returns the readback fragment ('' = nothing to read back).
export function apply(ac, ins, sc) {
  const p = PERF[ac.perf],
    v = String(ins.value ?? '').trim();
  switch (ins.kind) {
    case 'heading':
    case 'turn_left':
    case 'turn_right': {
      const h = parseInt(v, 10);
      if (!(h >= 1 && h <= 360)) return 'say again heading';
      ac.lnav = false;
      ac.tgtHdg = h % 360;
      ac.turn = ins.kind === 'turn_left' ? 'L' : ins.kind === 'turn_right' ? 'R' : null;
      return `${ac.turn ? `turn ${ac.turn === 'L' ? 'left' : 'right'} ` : ''}heading ${spokenHdg(h)}`;
    }
    case 'climb':
    case 'descend':
    case 'maintain_level': {
      const fl = toFl(v);
      if (!(fl >= 10 && fl <= 450)) return 'say again level';
      const verb = fl * 100 > ac.alt + 50 ? 'climb' : fl * 100 < ac.alt - 50 ? 'descend' : 'maintain';
      if (ins.kind !== 'maintain_level' && verb !== 'maintain' && verb !== ins.kind) return `confirm ${ins.kind} ${spokenFl(fl)}`;
      ac.tgtAlt = fl * 100;
      return `${verb} ${spokenFl(fl)}`;
    }
    case 'speed': {
      const s = parseInt(v, 10);
      if (!(s >= p.min && s <= p.max)) return `unable speed ${spell(s || 0)}`;
      ac.tgtSpd = s;
      return `speed ${spell(s)} knots`;
    }
    case 'resume_speed':
      ac.tgtSpd = ac.spd0 ?? ac.tgtSpd;
      return 'resume normal speed';
    case 'direct': {
      const fix = v.toUpperCase();
      if (!Object.hasOwn(sc.fixes, fix)) return `say again fix`;
      const i = ac.plan.indexOf(fix);
      ac.route = i >= 0 ? ac.plan.slice(i) : [fix, ac.plan.at(-1)];
      ac.leg = 0;
      ac.lnav = true;
      ac.turn = null;
      return `direct ${spell(fix)}`;
    }
    case 'resume_navigation':
      ac.lnav = true;
      ac.turn = null;
      return `resuming own navigation${ac.route[ac.leg] ? `, direct ${spell(ac.route[ac.leg])}` : ''}`;
    case 'contact': {
      const f = normFreq(v);
      if (!f) return 'say again frequency';
      ac.handedOff = true;
      ac.transferFreq = f;
      return `${spell(f.replace(/0+$/, '').replace(/\.$/, ''))}, good day`;
    }
    case 'radar_contact':
      ac.radarContact = true;
      return '';
    case 'say_level':
      return vs(ac)
        ? `passing ${spokenFl(Math.round(ac.alt / 100))} for ${spokenFl(ac.tgtAlt / 100)}`
        : `maintaining ${spokenFl(Math.round(ac.alt / 100))}`;
    case 'say_heading':
      return `heading ${spokenHdg(Math.round(ac.hdg) || 360)}`;
    default:
      return null; // not understood
  }
}

// Labels show the controller's clearance; Mode S downlinks what the pilot actually selected.
export function mismatches(ac) {
  const out = [];
  if (ac.tgtAlt !== ac.cfl) out.push(`SFL${String(ac.tgtAlt / 100).padStart(3, '0')}`);
  if (!ac.lnav && ac.asgHdg != null && ac.tgtHdg !== ac.asgHdg % 360)
    out.push(`SHDG${String(Math.round(ac.tgtHdg) || 360).padStart(3, '0')}`);
  if (ac.asgSpd != null && ac.tgtSpd !== ac.asgSpd) out.push(`SSPD${ac.tgtSpd}`);
  return out;
}

const GROUP = {
  heading: 'heading',
  turn_left: 'heading',
  turn_right: 'heading',
  climb: 'level',
  descend: 'level',
  maintain_level: 'level',
  speed: 'speed',
};

// A plausible mishearing: level ±10, heading ±20, speed ±20.
function garble(ins, ac, rng) {
  const g = GROUP[ins.kind],
    sign = rng() < 0.5 ? -1 : 1;
  if (g === 'level') {
    const fl = toFl(ins.value);
    const w = fl + 10 * sign;
    return { ...ins, value: String(w >= 10 && w <= 450 ? w : fl - 10 * sign) };
  }
  if (g === 'heading') {
    const h = parseInt(ins.value, 10);
    return { ...ins, value: String(norm(h + 20 * sign) || 360).padStart(3, '0') };
  }
  const s = parseInt(ins.value, 10),
    p = PERF[ac.perf],
    w = s + 20 * sign;
  return { ...ins, value: String(w >= p.min && w <= p.max ? w : s - 20 * sign) };
}

// The controller's intent goes into the label once the pilot has accepted an instruction.
function record(ac, ins) {
  const v = String(ins.value ?? '');
  if (GROUP[ins.kind] === 'level') ac.cfl = toFl(v) * 100;
  else if (GROUP[ins.kind] === 'heading') ac.asgHdg = parseInt(v, 10);
  else if (ins.kind === 'speed') ac.asgSpd = parseInt(v, 10);
  else if (ins.kind === 'direct' || ins.kind === 'resume_navigation') ac.asgHdg = null;
  else if (ins.kind === 'resume_speed') ac.asgSpd = null;
}
const refused = r => r === null || /^(say again|confirm|unable)/.test(r);

// Builds the pilot's whole reply to one controller transmission. With probability errRate the first
// level/heading/speed instruction is misheard: read back AND flown wrong (Mode S then shows the mismatch).
export function readback(ac, instructions, sc, { rng = Math.random, errRate = 0 } = {}) {
  let erred = false;
  const parts = instructions.map(i => {
    const wrong = !erred && !ac.rbErr && GROUP[i.kind] && rng() < errRate;
    const flown = wrong ? garble(i, ac, rng) : i;
    const r = apply(ac, flown, sc);
    if (!refused(r)) {
      record(ac, i);
      if (wrong) {
        erred = true;
        ac.rbErr = { group: GROUP[i.kind], said: i.value, flown: flown.value, t: null };
      }
    }
    return r;
  });
  if (!parts.length || parts.every(p => p === null)) return `Say again, ${spokenCs(ac)}`;
  const said = parts.filter(Boolean);
  return said.length ? `${said.join(', ')}, ${spokenCs(ac)}` : spokenCs(ac);
}

// ---------- game ----------
export function exitResult(ac, sc) {
  const exitFix = sc.fixes[ac.plan.at(-1)],
    items = [];
  if (!ac.handedOff) items.push(['left the sector without transfer', -50]);
  else if (ac.transferFreq !== normFreq(ac.next[1]))
    items.push([`transferred to ${ac.transferFreq}, should be ${ac.next[0]} ${ac.next[1]}`, -30]);
  const fl = Math.round(ac.alt / 100);
  if (Math.abs(ac.alt - ac.exitFl * 100) > 300) items.push([`exited at FL${fl}, should be FL${ac.exitFl}`, -50]);
  if (Math.abs(turnDiff(brg(O, ac), brg(O, exitFix))) > 25) items.push([`exited away from ${ac.plan.at(-1)}`, -30]);
  return { cs: ac.cs, items, pts: 100 + items.reduce((s, [, p]) => s + p, 0) };
}

export function conflictPairs(acs, sc) {
  const live = acs.filter(a => Math.hypot(a.x, a.y) <= sc.radius);
  const out = [];
  for (let i = 0; i < live.length; i++)
    for (let j = i + 1; j < live.length; j++) {
      const a = live[i],
        b = live[j];
      if (dist(a, b) < SEP_NM && Math.abs(a.alt - b.alt) < SEP_FT) out.push([a, b]);
    }
  return out;
}

// Short-term conflict alert: straight-line prediction (current track, speed and vertical rate towards the
// selected level), sampled every 10 s up to `horizon` seconds ahead.
export function stcaPairs(acs, sc, horizon = 120) {
  const live = acs.filter(a => Math.hypot(a.x, a.y) <= sc.radius + 5);
  const at = (a, t) => {
    const nm = (a.spd / 3600) * t,
      r = ((Math.sign(a.tgtAlt - a.alt) > 0 ? PERF[a.perf].roc : PERF[a.perf].rod) / 60) * t;
    return {
      x: a.x + Math.sin(a.hdg / R2D) * nm,
      y: a.y + Math.cos(a.hdg / R2D) * nm,
      alt: Math.abs(a.tgtAlt - a.alt) <= r ? a.tgtAlt : a.alt + Math.sign(a.tgtAlt - a.alt) * r,
    };
  };
  const out = [];
  for (let i = 0; i < live.length; i++)
    for (let j = i + 1; j < live.length; j++) {
      for (let t = 0; t <= horizon; t += 10) {
        const a = at(live[i], t),
          b = at(live[j], t);
        if (dist(a, b) < SEP_NM && Math.abs(a.alt - b.alt) < SEP_FT) {
          out.push([live[i], live[j]]);
          break;
        }
      }
    }
  return out;
}

export function loadScenario(raw) {
  const fixes = Object.fromEntries(Object.entries(raw.fixes).map(([k, [x, y]]) => [k, { x, y }]));
  return { ...raw, fixes };
}

export class Game {
  constructor(raw) {
    this.sc = loadScenario(raw);
    this.t = 0;
    this.pending = [...this.sc.flights].sort((a, b) => a.t - b.t);
    this.acs = [];
    this.results = []; // exit results
    this.penalties = []; // {t, text, pts}
    this.transmissions = []; // {t, text, cs, issues, standard}
    this.inConflict = new Set();
    this.stca = new Set();
    this.rng = Math.random;
    this.errRate = raw.readbackErrors ?? 0.15; // share of instructions the pilot mishears
  }

  // Pilot reply incl. readback-error bookkeeping: correcting the same kind of instruction counts as caught.
  reply(ac, instructions) {
    const pending = ac.rbErr;
    const rb = readback(ac, instructions, this.sc, { rng: this.rng, errRate: pending ? 0 : this.errRate });
    if (pending && instructions.some(i => GROUP[i.kind] === pending.group)) {
      this.penalise(`caught ${ac.cs}'s wrong readback (${pending.group} ${pending.flown} instead of ${pending.said})`, 20);
      ac.rbErr = null;
    }
    if (ac.rbErr && ac.rbErr.t === null) ac.rbErr.t = this.t;
    if (rb.startsWith('Say again')) this.penalise(`${ac.cs} did not understand, said "say again"`, -10);
    return rb;
  }

  missedReadback(ac) {
    this.penalise(`missed ${ac.cs}'s wrong readback (${ac.rbErr.group} ${ac.rbErr.flown} instead of ${ac.rbErr.said})`, -30);
    ac.rbErr = null;
  }

  // Advances one step. Returns events: {type:'call'|'conflict'|'exit', ...}
  tick(dt = 1) {
    const ev = [];
    this.t += dt;
    while (this.pending.length && this.pending[0].t <= this.t) {
      const ac = spawn(this.pending.shift(), this.sc);
      ac.spd0 = ac.spd;
      this.acs.push(ac);
    }
    for (const ac of this.acs) {
      step(ac, dt, this.sc.fixes);
      if (!ac.called && Math.hypot(ac.x, ac.y) <= this.sc.radius) {
        ac.called = true;
        ev.push({ type: 'call', ac });
      }
    }
    const now = new Set();
    for (const [a, b] of conflictPairs(this.acs, this.sc)) {
      const key = [a.cs, b.cs].sort().join('/');
      now.add(key);
      if (!this.inConflict.has(key)) {
        this.penalise(`separation lost: ${key}`, -100);
        ev.push({ type: 'conflict', a, b });
      }
    }
    this.inConflict = now;
    const stca = new Set();
    for (const [a, b] of stcaPairs(this.acs, this.sc)) {
      const key = [a.cs, b.cs].sort().join('/');
      if (now.has(key)) continue;
      stca.add(key);
      if (!this.stca.has(key)) ev.push({ type: 'stca', a, b });
    }
    this.stca = stca;
    for (const ac of this.acs) if (ac.rbErr?.t != null && this.t - ac.rbErr.t > 60) this.missedReadback(ac);
    for (const ac of [...this.acs]) {
      // gone: beyond the boundary, after its first call, and moving away from CAP
      if (ac.called && Math.hypot(ac.x, ac.y) > this.sc.radius + 3 && Math.abs(turnDiff(ac.hdg, brg(O, ac))) < 90) {
        if (ac.rbErr) this.missedReadback(ac);
        const r = exitResult(ac, this.sc);
        this.results.push(r);
        this.acs.splice(this.acs.indexOf(ac), 1);
        ev.push({ type: 'exit', ac, result: r });
      }
    }
    return ev;
  }

  penalise(text, pts) {
    this.penalties.push({ t: this.t, text, pts });
  }
  get conflicts() {
    return this.inConflict;
  }
  get finished() {
    return !this.pending.length && !this.acs.length;
  }
  get score() {
    return this.results.reduce((s, r) => s + r.pts, 0) + this.penalties.reduce((s, p) => s + p.pts, 0);
  }
  get maxScore() {
    return this.sc.flights.length * 100;
  }
}

// ---------- scenario checks (built-in, generated and imported scenarios all go through these) ----------
export const VOICES = ['alloy', 'ash', 'ballad', 'coral', 'echo', 'fable', 'onyx', 'nova', 'sage', 'shimmer', 'verse'];

// Returns a list of problems ([] = valid). tel = designator table (scenarios/telephony.js).
// Scenario files are untrusted (imported, or written by a model). This checks structure, types, ranges and
// lengths. It does NOT ban characters: any text may contain "CAP->KLF" or "<", because every place that
// shows scenario text escapes it (app.js esc()/textContent/canvas) and a CSP blocks inline script.
export function validateScenario(s, tel) {
  try {
    return check(s, tel);
  } catch (e) {
    return [`malformed scenario (${e.message})`];
  }
}
function check(s, tel) {
  const err = [];
  const str = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max;
  const num = (v, lo, hi) => typeof v === 'number' && v >= lo && v <= hi; // '280' would pass >= and then concatenate
  const has = (o, k) => typeof k === 'string' && Object.hasOwn(o, k); // never match inherited names like "toString"
  if (!s || typeof s !== 'object') return ['not an object'];
  if (!str(s.id, 40) || !/^[A-Za-z0-9_-]+$/.test(s.id)) err.push('id must be 1-40 letters, digits, _ or -');
  for (const [k, max] of [
    ['name', 40],
    ['level', 20],
    ['station', 40],
    ['brief', 600],
  ])
    if (!str(s[k], max)) err.push(`${k} must be text of 1-${max} characters`);
  if (!/^1[1-3]\d\.\d{3}$/.test(s.freq)) err.push('freq must look like 128.475');
  if (!num(s.radius, 30, 60)) err.push('radius must be 30..60 NM');
  if (s.readbackErrors != null && !num(s.readbackErrors, 0, 1)) err.push('readbackErrors must be 0..1');
  if (!s.fixes || typeof s.fixes !== 'object' || Array.isArray(s.fixes)) return [...err, 'fixes must be an object'];
  if (!Array.isArray(s.airways) || !Array.isArray(s.flights)) return [...err, 'airways and flights must be arrays'];
  const fixes = s.fixes;
  if (Object.keys(fixes).length > 60) err.push('at most 60 fixes');
  for (const [n, p] of Object.entries(fixes)) {
    if (!/^[A-Z]{3}$/.test(n)) err.push(`fix name ${n.slice(0, 20)} must be 3 capital letters`);
    else if (!Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite)) err.push(`fix ${n} must be [x, y] numbers`);
    else if (Math.hypot(...p) > s.radius) err.push(`fix ${n} outside the sector`);
  }
  for (const chain of s.airways) {
    if (!Array.isArray(chain)) {
      err.push('each airway must be a list of fixes');
      continue;
    }
    for (const f of chain) if (!has(fixes, f)) err.push(`airway uses unknown fix ${String(f).slice(0, 20)}`);
  }
  if (!s.flights.length || s.flights.length > 20) err.push('1-20 flights');
  if (new Set(s.flights.map(f => f?.cs)).size !== s.flights.length) err.push('duplicate callsigns');
  for (const f of s.flights) {
    if (!f || typeof f !== 'object') {
      err.push('flight must be an object');
      continue;
    }
    const id = String(f.cs).slice(0, 20);
    if (!/^[A-Z0-9]{3,8}$/.test(f.cs)) {
      err.push(`callsign ${id} must be 3-8 capital letters/digits`);
      continue;
    }
    if (!Array.isArray(f.route) || f.route.length < 2 || f.route.length > 12) {
      err.push(`${id}: route must be 2-12 fixes`);
      continue;
    }
    const bad = f.route.filter(fx => !has(fixes, fx));
    if (bad.length) {
      err.push(`${id}: unknown fix ${String(bad[0]).slice(0, 20)}`);
      continue;
    }
    if (Math.hypot(...fixes[f.route[0]]) < s.radius - 12) err.push(`${id}: entry fix ${f.route[0]} must be within 12 NM of the boundary`);
    if (Math.hypot(...fixes[f.route.at(-1)]) < s.radius - 12)
      err.push(`${id}: exit fix ${f.route.at(-1)} must be within 12 NM of the boundary`);
    if (f.tel) {
      if (typeof f.tel !== 'string' || f.tel.toUpperCase() !== tel[f.cs.slice(0, 3)])
        err.push(`${id}: telephony "${String(f.tel).slice(0, 20)}" is not the designator of ${f.cs.slice(0, 3)}`);
    } else if (!/^[A-Z]{5}$/.test(f.cs)) err.push(`${id}: without telephony the callsign must be a registration like OKHUA`);
    if (!str(f.type, 4) || !/^[A-Z0-9]{2,4}$/.test(f.type)) err.push(`${id}: type must be an ICAO type code`);
    if (!str(f.accent, 40)) err.push(`${id}: accent must be text of 1-40 characters`);
    const p = PERF[f.perf];
    if (!Object.hasOwn(PERF, f.perf)) err.push(`${id}: perf must be jet, prop or light`);
    else if (!num(f.spd, p.min, p.max)) err.push(`${id}: speed ${f.spd} outside ${p.min}..${p.max} kt for ${f.perf}`);
    for (const k of ['fl', 'exitFl']) if (!num(f[k], 30, 450)) err.push(`${id}: ${k} must be 30..450`);
    if (!num(f.t, 0, 1200)) err.push(`${id}: t must be 0..1200 s`);
    if (!Array.isArray(f.next) || !str(f.next[0], 40) || !/^1[1-3]\d\.\d{3}$/.test(f.next[1]))
      err.push(`${id}: next must be ["Unit name", "127.125"]`);
    if (!VOICES.includes(f.voice)) err.push(`${id}: unknown voice`);
  }
  return err;
}

// Runs the scenario with nobody talking: does it end, how long, how many conflicts.
export function playthrough(s, limit = 2400) {
  const g = new Game(s);
  let conflicts = 0;
  while (!g.finished && g.t < limit) conflicts += g.tick(1).filter(e => e.type === 'conflict').length;
  return { finished: g.finished, minutes: +(g.t / 60).toFixed(1), conflicts, exited: g.results.length };
}
