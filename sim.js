// Simulation, pilot behaviour and scoring. Pure JS, no DOM: runs in node for tests.
// Units: NM, feet, knots, degrees, seconds. x east, y north, CAP at origin.

const R2D = 180 / Math.PI;
export const norm = d => ((d % 360) + 360) % 360;
export const turnDiff = (from, to) => ((to - from + 540) % 360) - 180; // signed, + = right
export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export const brg = (a, b) => norm(Math.atan2(b.x - a.x, b.y - a.y) * R2D);
const O = { x: 0, y: 0 };

// point-in-polygon (ray casting); poly = [[x, y], ...]
export function inPoly(p, poly) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > p.y !== yj > p.y && p.x < ((xj - xi) * (p.y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
// shortest distance from point c to segment a-b
export function segDist(a, b, c) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const L = dx * dx + dy * dy;
  const t = L ? Math.max(0, Math.min(1, ((c.x - a.x) * dx + (c.y - a.y) * dy) / L)) : 0;
  return Math.hypot(a.x + t * dx - c.x, a.y + t * dy - c.y);
}
// heading that passes storm c on the given side with a 2 NM margin (tangent to the enlarged circle)
const avoidHdg = (ac, c, side) => {
  const off = Math.asin(Math.min(1, (c.r + 2) / Math.max(dist(ac, c), 0.1))) * R2D + 5;
  return Math.round(norm(brg(ac, c) + (side === 'L' ? -off : off)) / 5) * 5 || 360;
};
const ahead = (ac, nm) => ({ x: ac.x + Math.sin(ac.hdg / R2D) * nm, y: ac.y + Math.cos(ac.hdg / R2D) * nm });
// straight-line prediction t seconds ahead: current track and speed, vertical rate towards the selected level
const predict = (a, t) => {
  const nm = (a.spd / 3600) * t;
  const r = ((Math.sign(a.tgtAlt - a.alt) > 0 ? PERF[a.perf].roc : PERF[a.perf].rod) / 60) * t;
  return {
    x: a.x + Math.sin(a.hdg / R2D) * nm,
    y: a.y + Math.cos(a.hdg / R2D) * nm,
    alt: Math.abs(a.tgtAlt - a.alt) <= r ? a.tgtAlt : a.alt + Math.sign(a.tgtAlt - a.alt) * r,
  };
};
export const areaActive = (a, t) => (a.from ?? 0) <= t && t <= (a.to ?? Number.POSITIVE_INFINITY);
// ---------- airport (approach scenarios) ----------
export const runway = (sc, id) => sc.airport?.runways.find(r => r.id === id);
const GS_FT_PER_NM = 318; // 3 degree glideslope
// along = NM before the threshold on the approach side (negative past it); xtk = NM right of the inbound course
export function ilsGeometry(ac, sc, rwy) {
  const [tx, ty] = rwy.thr;
  const c = rwy.hdg / R2D;
  const dx = ac.x - tx;
  const dy = ac.y - ty;
  return {
    along: -(dx * Math.sin(c) + dy * Math.cos(c)),
    xtk: dx * Math.cos(c) - dy * Math.sin(c),
    gsAlt: sc.airport.elev + -(dx * Math.sin(c) + dy * Math.cos(c)) * GS_FT_PER_NM,
  };
}
const inArea = (p, a) => inPoly(p, a.poly) && p.alt >= a.floor * 100 && p.alt <= a.ceiling * 100;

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
export const spokenAlt = ft => {
  const th = Math.floor(ft / 1000);
  const h = Math.round((ft % 1000) / 100);
  return `${th ? `${spell(th)} thousand` : ''}${h ? ` ${DIG[h]} hundred` : ''} feet`.trim();
};
// Below the transition altitude (approach scenarios) levels are altitudes in feet, above it flight levels.
// "passing one thousand five hundred feet" (no "altitude"), "passing flight level one two zero"
const spokenPassing = (ft, sc) => (sc.ta && ft <= sc.ta ? spokenAlt(ft) : spokenFl(Math.round(ft / 100)));
export const spokenLevel = (ft, sc) => (sc.ta && ft <= sc.ta ? `altitude ${spokenAlt(ft)}` : spokenFl(Math.round(ft / 100)));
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
    requests: [...(f.requests || [])], // scripted pilot requests, consumed in order
    req: null, // pending request the controller has not answered yet
    emg: null, // active emergency {kind, t, ack}
    nordo: false, // radio failure: hears nothing, says nothing
  };
  ac.hdg = ac.tgtHdg = brg(ac, entry);
  if (f.depart) {
    // airborne 0.5 NM past the threshold, 500 ft above the field, climbing to the initial (stop) altitude
    const r = runway(sc, f.depart);
    Object.assign(ac, {
      x: r.thr[0] + Math.sin(r.hdg / R2D) * 0.5,
      y: r.thr[1] + Math.cos(r.hdg / R2D) * 0.5,
      hdg: r.hdg,
      tgtHdg: r.hdg,
      alt: sc.airport.elev + 500,
      spd: 180,
    });
  }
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
  } else if (ac.lnav && ac.land && !ac.appr) {
    ac.turn = 'R'; // arrival past its last fix (the IAF): orbit there until cleared
    ac.tgtHdg = norm(ac.hdg + 90);
  } else if (ac.lnav) ac.tgtHdg = Math.round(brg(O, fixes[ac.route.at(-1)])); // past the last fix: outbound radial

  const need =
    ac.turn === 'L' ? norm(ac.hdg - ac.tgtHdg) : ac.turn === 'R' ? norm(ac.tgtHdg - ac.hdg) : Math.abs(turnDiff(ac.hdg, ac.tgtHdg));
  const dir = ac.turn === 'L' ? -1 : ac.turn === 'R' ? 1 : Math.sign(turnDiff(ac.hdg, ac.tgtHdg));
  if (need <= TURN_RATE * dt) {
    ac.hdg = ac.tgtHdg;
    ac.turn = null;
  } else ac.hdg = norm(ac.hdg + dir * TURN_RATE * dt);

  const da = ac.tgtAlt - ac.alt,
    rate = ((da > 0 ? p.roc : (ac.emgRod ?? p.rod)) / 60) * dt;
  const a0 = ac.alt;
  ac.alt = Math.abs(da) <= rate ? ac.tgtAlt : ac.alt + Math.sign(da) * rate;
  ac.vrate = (ac.alt - a0) / dt; // ft/s actually flown (Mode C trend), also on the glideslope
  const ds = Math.min(ac.tgtSpd, ac.alt < 10000 ? 250 : Number.POSITIVE_INFINITY) - ac.spd; // 250 kt below FL100
  ac.spd = Math.abs(ds) <= p.acc * dt ? ac.spd + ds : ac.spd + Math.sign(ds) * p.acc * dt;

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
    ? `passing ${spokenPassing(Math.round(ac.alt / 100) * 100, sc)}, ${vs(ac) > 0 ? 'climbing' : 'descending'} ${spokenLevel(ac.tgtAlt, sc)}`
    : spokenLevel(ac.alt, sc);
  return `${sc.station}, ${spokenCs(ac)}, ${lvl}`;
}

// What the pilot says when asking for something (again = second attempt after no answer).
export function requestText(ac, r, sc, again = false) {
  const head = `${sc.station}, ${spokenCs(ac)}, ${again ? 'I say again, ' : ''}${r.prefix || ''}`;
  if (r.kind === 'direct') return `${head}request direct ${spell(r.value)}`;
  if (r.kind === 'level') return `${head}request ${r.value * 100 > ac.alt ? 'climb' : 'descent'} ${spokenFl(r.value)}`;
  return `${head}request deviation ${spell(r.value)} degrees ${r.side === 'L' ? 'left' : 'right'} due weather`;
}

// "approved" means: do what you asked for. Turned into a concrete instruction so readback/labels/errors all apply.
function approveAs(ac, ins) {
  const r = ac.req;
  if (ins.kind !== 'approve' || !r) return ins;
  if (r.kind === 'direct') return { kind: 'direct', value: r.value };
  if (r.kind === 'level') return { kind: r.value * 100 > ac.alt ? 'climb' : 'descend', value: String(r.value) };
  return {
    kind: r.side === 'L' ? 'turn_left' : 'turn_right',
    value: String(r.hdg).padStart(3, '0'),
    say: `deviating ${r.side === 'L' ? 'left' : 'right'}, wilco`,
  };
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
      if (ins.kind !== 'maintain_level' && verb !== 'maintain' && verb !== ins.kind)
        return `confirm ${ins.kind} ${spokenLevel(fl * 100, sc)}`;
      ac.tgtAlt = fl * 100;
      return `${verb} ${spokenLevel(fl * 100, sc)}`;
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
        ? `passing ${spokenPassing(Math.round(ac.alt / 100) * 100, sc)} for ${spokenLevel(ac.tgtAlt, sc)}`
        : `maintaining ${spokenLevel(Math.round(ac.alt / 100) * 100, sc)}`;
    case 'say_heading':
      return `heading ${spokenHdg(Math.round(ac.hdg) || 360)}`;
    case 'cleared_ils': {
      const rwy = runway(sc, v.replace(/^(runway|rwy)\s*/i, '').toUpperCase());
      if (!rwy || !ac.land) return 'say again runway';
      ac.appr = { rwy: rwy.id, state: 'armed' };
      return `cleared ILS approach runway ${spell(rwy.id)}`;
    }
    case 'qnh': {
      const q = parseInt(v, 10);
      return q >= 900 && q <= 1100 ? `QNH ${spell(q)}` : 'say again QNH';
    }
    case 'deny':
      return ac.req ? 'roger' : null;
    case 'acknowledge_emergency':
      return ac.emg ? '' : null;
    default:
      return null; // not understood (incl. 'approve' with nothing pending)
  }
}

// Labels show the controller's clearance; Mode S downlinks what the pilot actually selected.
export function mismatches(ac) {
  const out = [];
  if (ac.appr && ac.appr.state !== 'armed') return out; // established on the ILS: glidepath, not the cleared level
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
  const parts = instructions.map(approveAs.bind(null, ac)).map(i => {
    const wrong = !erred && !ac.rbErr && GROUP[i.kind] && rng() < errRate;
    const flown = wrong ? garble(i, ac, rng) : i;
    const applied = apply(ac, flown, sc);
    const r = i.say && !refused(applied) ? i.say : applied; // e.g. "deviating left, wilco" instead of the heading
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
  if (ac.land) return { cs: ac.cs, items: [['left the sector instead of landing', -100]], pts: 0 };
  // an emergency (or a silent radio) changes priorities: exit level, point and transfer are not scored
  if (ac.emg || ac.nordo) return { cs: ac.cs, items: [[`${ac.nordo ? 'radio failure' : ac.emg.kind}: exit rules waived`, 0]], pts: 100 };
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
      if (dist(a, b) < (sc.sepNm ?? SEP_NM) && Math.abs(a.alt - b.alt) < SEP_FT) out.push([a, b]);
    }
  return out;
}

// Short-term conflict alert: straight-line prediction (current track, speed and vertical rate towards the
// selected level), sampled every 10 s up to `horizon` seconds ahead.
export function stcaPairs(acs, sc, horizon = 120) {
  const live = acs.filter(a => Math.hypot(a.x, a.y) <= sc.radius + 5);
  const at = predict;
  const out = [];
  for (let i = 0; i < live.length; i++)
    for (let j = i + 1; j < live.length; j++) {
      for (let t = 0; t <= horizon; t += 10) {
        const a = at(live[i], t),
          b = at(live[j], t);
        if (dist(a, b) < (sc.sepNm ?? SEP_NM) && Math.abs(a.alt - b.alt) < SEP_FT) {
          out.push([live[i], live[j]]);
          break;
        }
      }
    }
  return out;
}

export function loadScenario(raw) {
  const fixes = Object.fromEntries(Object.entries(raw.fixes).map(([k, [x, y]]) => [k, { x, y }]));
  // arrivals are handed to the tower: that is their 'next' unit
  const flights = raw.flights.map(f => (f.land && !f.next ? { ...f, next: raw.airport.tower } : f));
  return { areas: [], weather: [], constraints: [], ...raw, fixes, flights };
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
    this.areaHits = new Set(); // ac/area and ac/storm pairs already penalised
    this.rng = Math.random;
    this.errRate = raw.readbackErrors ?? 0.15; // share of instructions the pilot mishears
    this.wx = this.sc.weather.map((w, id) => ({ ...w, id, name: w.name || `CB${id + 1}` })); // cells drift
    this.apw = new Set(); // callsigns predicted to enter an active area
  }

  ask(ac, r, ev) {
    ac.req = { ...r, t: this.t };
    ev.push({ type: 'request', ac, text: requestText(ac, ac.req, this.sc) });
  }

  // Pilot reply incl. readback-error bookkeeping: correcting the same kind of instruction counts as caught.
  reply(ac, instructions) {
    if (ac.nordo) return null; // radio failure: the call goes unanswered
    const pending = ac.rbErr;
    const req = ac.req;
    const rb = readback(ac, instructions, this.sc, { rng: this.rng, errRate: pending ? 0 : this.errRate });
    // a request is answered by approve/deny or by any instruction of its kind (e.g. a different heading)
    const answers = {
      direct: ['direct', 'resume_navigation'],
      level: ['climb', 'descend', 'maintain_level'],
      weather: ['heading', 'turn_left', 'turn_right'],
    };
    if (req && instructions.some(i => i.kind === 'approve' || i.kind === 'deny' || answers[req.kind].includes(i.kind))) {
      if (req.kind === 'weather' && !instructions.some(i => i.kind === 'deny')) ac.wxDev = req.cell;
      ac.req = null;
    }
    if (pending && instructions.some(i => GROUP[i.kind] === pending.group)) {
      this.penalise(`caught ${ac.cs}'s wrong readback (${pending.group} ${pending.flown} instead of ${pending.said})`, 20);
      ac.rbErr = null;
    }
    if (ac.emg && !ac.emg.ack && instructions.some(i => i.kind === 'acknowledge_emergency')) {
      ac.emg.ack = true;
      if (this.t - ac.emg.t <= 30) this.penalise(`acknowledged ${ac.cs}'s ${ac.emg.call} promptly`, 20);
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
      this.approach(ac, ev);
      if (ac.done) continue;
      step(ac, dt, this.sc.fixes);
      if (!ac.called && Math.hypot(ac.x, ac.y) <= this.sc.radius) {
        ac.called = true;
        ev.push({ type: 'call', ac });
      }
    }
    this.acs = this.acs.filter(a => !a.done); // landed or diverted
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
    for (const w of this.wx) {
      w.x += ((w.drift?.[0] || 0) / 3600) * dt;
      w.y += ((w.drift?.[1] || 0) / 3600) * dt;
    }
    const apw = new Set();
    for (const ac of this.acs) {
      if (!ac.called) continue;
      this.requests(ac, ev);
      this.weather(ac, ev);
      // restricted areas: infringement now, or predicted within 2 minutes (APW)
      for (const a of this.sc.areas) {
        if (!areaActive(a, this.t)) continue;
        const key = `${ac.cs}/${a.name}`;
        if (inArea(ac, a) && !this.areaHits.has(key)) {
          this.areaHits.add(key);
          this.penalise(`${ac.cs} entered ${a.kind} area ${a.name}`, -100);
          ev.push({ type: 'area', ac, area: a });
        }
        if (!inArea(ac, a) && [10, 30, 60, 90, 120].some(t => inArea(predict(ac, t), a))) {
          apw.add(ac.cs);
          if (!this.apw.has(ac.cs)) ev.push({ type: 'apw', ac, area: a });
        }
      }
      // published restrictions at fixes, checked once when passing within 2 NM
      for (const c of this.sc.constraints) {
        if (ac.consDone?.has(c.fix) || dist(ac, this.sc.fixes[c.fix]) > 2) continue;
        ac.consDone ??= new Set();
        ac.consDone.add(c.fix);
        const fl = Math.round(ac.alt / 100);
        const bad = [];
        if (c.maxFl != null && fl > c.maxFl + 2) bad.push(`FL${fl} above FL${c.maxFl}`);
        if (c.minFl != null && fl < c.minFl - 2) bad.push(`FL${fl} below FL${c.minFl}`);
        if (c.maxSpd != null && ac.spd > c.maxSpd + 5) bad.push(`${Math.round(ac.spd)} kt above ${c.maxSpd} kt`);
        if (bad.length) {
          this.penalise(`${ac.cs} at ${c.fix}: ${bad.join(', ')}`, -30);
          ev.push({ type: 'constraint', ac, text: `${ac.cs} at ${c.fix}: ${bad.join(', ')}` });
        }
      }
    }
    this.apw = apw;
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

  // Scripted requests (once the controller has talked to the aircraft), repeats and ignored requests.
  requests(ac, ev) {
    if (ac.handedOff || ac.nordo) return;
    ac.calledT ??= this.t;
    if (ac.talked && ac.emergency && !ac.emg && this.t - ac.calledT >= ac.emergency.after) this.declare(ac, ac.emergency.kind, ev);
    if (ac.emg && !ac.emg.ack && !ac.emg.nagged && this.t - ac.emg.t >= 60) {
      ac.emg.nagged = true;
      this.penalise(`${ac.cs}'s ${ac.emg.call} was not acknowledged within a minute`, -20);
    }
    if (ac.talked && !ac.req && ac.wxDev == null && ac.requests.length && this.t - ac.calledT >= ac.requests[0].after) {
      this.ask(ac, ac.requests.shift(), ev);
    }
    if (!ac.req) return;
    const age = this.t - ac.req.t;
    if (age >= 120) {
      this.penalise(
        `${ac.cs}'s ${ac.req.priority ? 'priority ' : ''}request (${ac.req.kind} ${ac.req.value}) was never answered`,
        ac.req.priority ? -40 : -20,
      );
      ac.req = null;
    } else if (age >= 60 && !ac.req.repeated) {
      ac.req.repeated = true;
      ev.push({ type: 'request', ac, text: requestText(ac, ac.req, this.sc, true) });
    }
  }

  // ---------- approach: holding at the IAF, ILS capture, landing, go-around, diversion ----------
  approach(ac, ev) {
    if (!ac.land) return;
    const r = ac.appr && runway(this.sc, ac.appr.rwy);
    if (!r) {
      if (ac.called && ac.lnav && ac.leg >= ac.route.length) {
        ac.holdT = (ac.holdT || 0) + 1;
        if (ac.holdT > 420)
          this.finish(ac, [['diverted after 7 minutes in the hold', -100]], ev, 'unable to hold any longer, diverting to alternate');
      }
      return;
    }
    const g = ilsGeometry(ac, this.sc, r);
    if (ac.appr.state === 'armed') {
      if (!(g.along > 2 && g.along < 25 && Math.abs(g.xtk) < 1 && Math.abs(turnDiff(ac.hdg, r.hdg)) <= 70)) return;
      ac.appr.state = 'loc';
    }
    ac.lnav = false;
    ac.turn = null;
    ac.tgtHdg = norm(r.hdg - Math.max(-30, Math.min(30, g.xtk * 45))); // localizer: steer back onto the centreline
    // glideslope is captured from below or right on it, never dived onto from above
    if (ac.appr.state === 'loc' && ac.alt >= g.gsAlt - 100 && ac.alt <= g.gsAlt + 150) ac.appr.state = 'gs';
    if (ac.appr.state === 'loc' && g.along < 4 && ac.alt > g.gsAlt + 500)
      return this.goAround(ac, r, ev, 'too high to capture the glideslope');
    if (ac.appr.state !== 'gs') return;
    ac.tgtAlt = Math.max(this.sc.airport.elev, Math.round(g.gsAlt));
    ac.tgtSpd = Math.min(ac.tgtSpd, g.along > 6 ? 180 : 150);
    if (g.along < 0.5) {
      const tower = this.sc.airport.tower;
      const items = [];
      if (!ac.handedOff) items.push(['landed without a transfer to the tower', -50]);
      else if (ac.transferFreq !== normFreq(tower[1])) items.push([`transferred to ${ac.transferFreq}, tower is ${tower[1]}`, -30]);
      this.finish(ac, items, ev);
    }
  }

  goAround(ac, r, ev, why) {
    const missed = this.sc.airport.missed ?? 4000;
    this.penalise(`${ac.cs} went around: ${why}`, -50);
    Object.assign(ac, {
      appr: null,
      lnav: false,
      turn: null,
      tgtHdg: r.hdg,
      asgHdg: r.hdg,
      tgtAlt: missed,
      cfl: missed,
      tgtSpd: 200,
      handedOff: false,
    });
    ev.push({ type: 'say', ac, text: `${this.sc.station}, ${spokenCs(ac)}, going around, climbing ${spokenLevel(missed, this.sc)}` });
  }

  // Ends an arrival (landing or diversion). Items are scored like exit items.
  finish(ac, items, ev, says) {
    if (ac.rbErr) this.missedReadback(ac);
    const result = { cs: ac.cs, items, pts: 100 + items.reduce((s, [, p]) => s + p, 0) };
    this.results.push(result);
    ac.done = true;
    if (says) ev.push({ type: 'say', ac, text: `${this.sc.station}, ${spokenCs(ac)}, ${says}` });
    ev.push({ type: 'landed', ac, result, diverted: !!says });
  }

  // Emergencies, declared by the crew at a scripted time after first contact.
  declare(ac, kind, ev) {
    const head = `${this.sc.station}, ${spokenCs(ac)}`;
    const fl = Math.round(ac.alt / 100);
    if (kind === 'radio') {
      ac.nordo = true;
      ac.sq = '7600';
      ac.req = null;
      ev.push({ type: 'nordo', ac });
      return;
    }
    ac.emg = { kind, t: this.t, ack: false, call: kind === 'medical' ? 'PAN PAN' : 'MAYDAY' };
    ac.req = null;
    if (kind === 'decompression') {
      ac.sq = '7700';
      ac.emgRod = 5000; // emergency descent
      ac.tgtAlt = Math.min(ac.tgtAlt, 10000);
      ev.push({
        type: 'say',
        ac,
        mayday: true,
        text: `MAYDAY MAYDAY MAYDAY, ${head}, rapid decompression, emergency descent to ${spokenFl(100)}`,
      });
    } else if (kind === 'engine') {
      const down = Math.max(Math.round((fl - 80) / 10) * 10, 180);
      ac.sq = '7700';
      ac.emgRod = 1000; // drift-down
      ac.tgtAlt = Math.min(ac.tgtAlt, down * 100);
      ac.tgtSpd = Math.min(ac.tgtSpd, 240);
      ev.push({
        type: 'say',
        ac,
        mayday: true,
        text: `MAYDAY MAYDAY MAYDAY, ${head}, engine failure, unable to maintain ${spokenFl(fl)}, descending to ${spokenFl(down)}`,
      });
    } else {
      const fix = ac.plan.at(-1);
      ac.req = { kind: 'direct', value: fix, t: this.t, priority: true };
      ev.push({
        type: 'say',
        ac,
        mayday: true,
        text: `PAN PAN, PAN PAN, PAN PAN, ${head}, medical emergency on board, request direct ${spell(fix)} and priority`,
      });
    }
  }

  // Thunderstorms: ask to deviate when one is ahead, deviate anyway when too close, report clear afterwards.
  weather(ac, ev) {
    if (ac.handedOff || ac.nordo) return; // after transfer the storm is the next sector's business
    for (const c of this.wx) {
      const key = `${ac.cs}/${c.id}`;
      if (dist(ac, c) < c.r && ac.alt < c.top * 100 && !this.areaHits.has(key)) {
        this.areaHits.add(key);
        this.penalise(`${ac.cs} flew through a thunderstorm (${c.name})`, -50);
        ev.push({ type: 'wx', ac, cell: c });
      }
    }
    const cell = id => this.wx.find(c => c.id === id);
    if (ac.req?.kind === 'weather') {
      const c = cell(ac.req.cell);
      if (dist(ac, c) - c.r < 3) {
        // no answer and nearly there: the pilot deviates on his own (as real crews would)
        const r = ac.req;
        apply(ac, { kind: r.side === 'L' ? 'turn_left' : 'turn_right', value: String(avoidHdg(ac, c, r.side)) }, this.sc);
        ac.wxDev = r.cell;
        ac.req = null;
        this.penalise(`${ac.cs} had to deviate around ${c.name} without a clearance`, -30);
        ev.push({
          type: 'say',
          ac,
          text: `${this.sc.station}, ${spokenCs(ac)}, deviating ${r.side === 'L' ? 'left' : 'right'} due weather`,
        });
      }
      return;
    }
    if (ac.wxDev != null) {
      const c = cell(ac.wxDev);
      const next = this.sc.fixes[ac.route[ac.leg]];
      if (!next || segDist(ac, next, c) > c.r + 3) {
        ac.wxDev = null;
        if (next && !ac.req) this.ask(ac, { kind: 'direct', value: ac.route[ac.leg], prefix: 'clear of weather, ' }, ev);
      }
      return;
    }
    for (const c of this.wx) {
      // a storm ahead outranks any other pending request
      if (ac.alt >= c.top * 100 || dist(ac, c) < c.r || segDist(ac, ahead(ac, 25), c) > c.r + 2) continue;
      const side = turnDiff(ac.hdg, brg(ac, c)) >= 0 ? 'L' : 'R'; // storm on the right -> go left
      const hdg = avoidHdg(ac, c, side);
      const deg = Math.max(10, Math.round(Math.abs(turnDiff(ac.hdg, hdg)) / 10) * 10);
      this.ask(ac, { kind: 'weather', cell: c.id, side, hdg, value: deg }, ev);
      return;
    }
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
  for (const k of ['areas', 'weather', 'constraints']) if (s[k] != null && !Array.isArray(s[k])) return [...err, `${k} must be an array`];
  const pt = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
  for (const a of s.areas || []) {
    const n = String(a?.name).slice(0, 20);
    if (!str(a?.name, 12)) err.push('area name must be text of 1-12 characters');
    if (!['P', 'R', 'D', 'TRA'].includes(a?.kind)) err.push(`area ${n}: kind must be P, R, D or TRA`);
    if (!Array.isArray(a?.poly) || a.poly.length < 3 || a.poly.length > 24 || !a.poly.every(pt))
      err.push(`area ${n}: poly must be 3-24 [x, y] points`);
    if (!num(a?.floor, 0, 600) || !num(a?.ceiling, 0, 600) || a.floor >= a.ceiling) err.push(`area ${n}: floor < ceiling, FL 0..600`);
    for (const k of ['from', 'to']) if (a?.[k] != null && !num(a[k], 0, 7200)) err.push(`area ${n}: ${k} must be 0..7200 s`);
  }
  for (const w of s.weather || []) {
    if (!num(w?.x, -80, 80) || !num(w?.y, -80, 80) || !num(w?.r, 1, 15) || !num(w?.top, 100, 600))
      err.push('weather cell needs x, y (NM), r 1..15 NM, top FL100..600');
    if (w?.drift != null && !(pt(w.drift) && w.drift.every(v => Math.abs(v) <= 40)))
      err.push('weather drift must be [dx, dy] kt, each within 40');
    if (w?.name != null && !str(w.name, 12)) err.push('weather name must be text of 1-12 characters');
  }
  for (const c of s.constraints || []) {
    if (!has(fixes, c?.fix)) err.push(`constraint at unknown fix ${String(c?.fix).slice(0, 20)}`);
    for (const k of ['maxFl', 'minFl']) if (c?.[k] != null && !num(c[k], 30, 450)) err.push(`constraint ${k} must be 30..450`);
    if (c?.maxSpd != null && !num(c.maxSpd, 100, 400)) err.push('constraint maxSpd must be 100..400 kt');
  }
  const rwys = new Set();
  if (s.airport != null) {
    const a = s.airport;
    if (!str(a?.name, 30) || !num(a?.elev, 0, 10000)) err.push('airport needs a name and elev 0..10000 ft');
    if (!Array.isArray(a?.tower) || !str(a.tower[0], 40) || !/^1[1-3]\d\.\d{3}$/.test(a.tower[1]))
      err.push('airport tower must be ["Unit", "118.100"]');
    if (a?.missed != null && !num(a.missed, 1000, 10000)) err.push('airport missed must be 1000..10000 ft');
    if (!Array.isArray(a?.runways) || !a.runways.length || a.runways.length > 4) err.push('airport needs 1-4 runways');
    else
      for (const r of a.runways) {
        if (!/^\d{2}[LRC]?$/.test(r?.id) || !pt(r?.thr) || Math.hypot(...r.thr) > s.radius || !num(r?.hdg, 1, 360))
          err.push('runway needs id like "24", thr [x, y] in the sector, hdg 1..360');
        else rwys.add(r.id);
      }
    if (!num(s.ta, 3000, 18000)) err.push('approach scenarios need ta (transition altitude) 3000..18000 ft');
  }
  if (s.sepNm != null && !num(s.sepNm, 2.5, 10)) err.push('sepNm must be 2.5..10');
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
    if (f.land != null && !rwys.has(f.land)) err.push(`${id}: land must be a runway of the airport`);
    if (f.depart != null && !rwys.has(f.depart)) err.push(`${id}: depart must be a runway of the airport`);
    if (f.land != null && f.depart != null) err.push(`${id}: a flight either lands or departs`);
    if (f.depart == null && Math.hypot(...fixes[f.route[0]]) < s.radius - 12)
      err.push(`${id}: entry fix ${f.route[0]} must be within 12 NM of the boundary`);
    if (f.land == null && Math.hypot(...fixes[f.route.at(-1)]) < s.radius - 12)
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
    for (const k of f.land != null ? ['fl'] : ['fl', 'exitFl'])
      if (!num(f[k], 10, 450)) err.push(`${id}: ${k} must be 10..450 (hundreds of feet)`);
    if (!num(f.t, 0, 1200)) err.push(`${id}: t must be 0..1200 s`);
    if (f.land == null && (!Array.isArray(f.next) || !str(f.next[0], 40) || !/^1[1-3]\d\.\d{3}$/.test(f.next[1])))
      err.push(`${id}: next must be ["Unit name", "127.125"]`);
    if (!VOICES.includes(f.voice)) err.push(`${id}: unknown voice`);
    if (
      f.emergency != null &&
      !(num(f.emergency?.after, 0, 1800) && ['decompression', 'engine', 'medical', 'radio'].includes(f.emergency?.kind))
    )
      err.push(`${id}: emergency must be {after: 0..1800 s, kind: decompression|engine|medical|radio}`);
    if (f.requests != null) {
      if (!Array.isArray(f.requests) || f.requests.length > 5) err.push(`${id}: requests must be a list of at most 5`);
      else
        for (const r of f.requests) {
          if (!num(r?.after, 0, 1800)) err.push(`${id}: request after must be 0..1800 s`);
          if (r?.kind === 'direct') {
            if (!has(fixes, r.value)) err.push(`${id}: request direct to unknown fix`);
          } else if (r?.kind === 'level') {
            if (!num(r.value, 30, 450)) err.push(`${id}: requested level must be 30..450`);
          } else err.push(`${id}: request kind must be direct or level`);
        }
    }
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
