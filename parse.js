// Offline "understanding": a lenient rule-based parser for controller transmissions, used when speech runs
// in the browser instead of OpenAI. Same output shape as speech.js understand() (minus phraseology notes).
// Built for Whisper output: numbers as digits or words, odd spellings ("Sky travel", "3-Kilo mic", "8.2 Alpha").

const NUM = {
  zero: '0',
  oh: '0',
  one: '1',
  two: '2',
  three: '3',
  tree: '3',
  four: '4',
  fower: '4',
  five: '5',
  fife: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  niner: '9',
};
const TENS = {
  ten: '10',
  eleven: '11',
  twelve: '12',
  thirteen: '13',
  fourteen: '14',
  fifteen: '15',
  sixteen: '16',
  seventeen: '17',
  eighteen: '18',
  nineteen: '19',
  twenty: '20',
  thirty: '30',
  forty: '40',
  fifty: '50',
  sixty: '60',
  seventy: '70',
  eighty: '80',
  ninety: '90',
};
const PHON = Object.fromEntries(
  'alfa alpha bravo charlie delta echo foxtrot golf hotel india juliett juliet kilo lima mike mic november oscar papa quebec romeo sierra tango uniform victor whiskey whisky xray yankee zulu'
    .split(' ')
    .map(w => [w, w === 'mic' ? 'm' : w === 'whisky' ? 'w' : w === 'juliet' ? 'j' : w[0]]),
);
// words that end a call sign: everything after them is the message
const KEY = new Set(
  'turn heading fly climb descend maintain direct proceed contact radar report say speed reduce increase resume cleared roger negative unable approved approve qnh go come identified continue expedite stop'.split(
    ' ',
  ),
);
const ALIAS = [
  [/\b(?:descent|decent|to send|the send|descended|descending)\b/g, 'descend'],
  [/\b(?:climbed|climbing|clime)\b/g, 'climb'],
  [/\b(?:reduced|reduces)\b/g, 'reduce'],
  [/\b(?:increased|increases)\b/g, 'increase'],
  [/\bflight ?level\b|\bfl\b/g, 'fl'],
  [/\b(?:go|come) down\b/g, 'descend'],
  [/\bgo up\b|\bclimb up\b/g, 'climb'],
  [/\bx-?ray\b/g, 'xray'],
  [/\bpan[ -]?pan\b/g, 'pan'],
  [/\bmay ?day\b/g, 'mayday'],
];

// Lowercase, words -> digits, digit groups collapsed ("1 5 0" / "2.1.0" -> 150 / 210), frequencies kept as 127d125.
export function normalize(text) {
  let s = ` ${String(text).toLowerCase()} `;
  s = s.replace(/(\d),(\d{3})\b/g, '$1$2'); // 4,000
  for (const [re, w] of ALIAS) s = s.replace(re, w);
  s = s.replace(/([a-z])(\d)/g, '$1 $2').replace(/(\d)([a-z])/g, '$1 $2'); // qnh1013, 3k
  s = s.replace(/[^a-z0-9.\s]/g, ' ');
  s = s.replace(/\b([a-z]+)\b/g, w => NUM[w] ?? TENS[w] ?? w);
  s = s.replace(/(\d) or (\d)/g, '$1 $2'); // "1 9 or 0" = one niner zero
  s = s.replace(/(\d+) thousand(?: (\d) hundred)?/g, (_, t, h) => String(t * 1000 + (h ? h * 100 : 0)));
  s = s.replace(/(\d+) hundred/g, (_, h) => String(h * 100));
  s = s.replace(/\b(\d{3})\s*(?:decimal|point|\.)\s*(\d{1,3})\b/g, '$1d$2'); // frequency
  s = s.replace(/(\d)\.(?=\d)/g, '$1 '); // 8.2 alpha, 2.1.0
  s = s.replace(/\./g, ' ');
  s = s.replace(/\b\d+(?: \d+)+\b/g, m => m.replace(/ /g, '')); // 1 5 0 -> 150, 1 50 -> 150
  return s.replace(/\s+/g, ' ').trim();
}

const lev = (a, b) => {
  const d = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0];
    d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const t = d[j];
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = t;
    }
  }
  return d[b.length];
};
const sim = (a, b) => (!a && !b ? 1 : 1 - lev(a, b) / Math.max(a.length, b.length));
const strip0 = s => s.replace(/^0+(?=\d)/, '');
// a token's call-sign characters: digits, spelled letters, or a short letter group like "qbk"
const chars = t => (/^\d+$/.test(t) ? t : (PHON[t] ?? (/^[a-z]{1,3}$/.test(t) && !KEY.has(t) ? t : null)));

// Which aircraft is addressed: best fuzzy match of telephony + suffix anywhere in the transmission.
export function findCallsign(tokens, traffic) {
  let best = null;
  for (const a of traffic) {
    const tel = (a.tel || '').toLowerCase().replace(/\s+/g, '');
    const suffix = (a.tel ? a.cs.slice(3) : a.cs).toLowerCase();
    for (let i = 0; i < tokens.length; i++) {
      let telScore = 1;
      let j = i;
      if (tel) {
        const one = sim(tel, tokens[i]);
        const two = i + 1 < tokens.length ? sim(tel, tokens[i] + tokens[i + 1]) : 0;
        telScore = Math.max(one, two);
        if (telScore < 0.6) continue;
        j = i + (two > one ? 2 : 1);
      }
      let got = '';
      for (; j < tokens.length && got.length < 8; j++) {
        const c = chars(tokens[j]);
        if (c == null) break;
        got += c;
      }
      if (!got) continue;
      const sufScore = Math.max(sim(suffix, got), sim(strip0(suffix), strip0(got)));
      const score = tel ? 0.45 * telScore + 0.55 * sufScore : sufScore;
      if (score >= 0.7 && (!best || score > best.score)) best = { cs: a.cs, score, at: i };
    }
  }
  return best;
}

const pad3 = n => String(n).padStart(3, '0');

// -> { callsign, instructions: [{kind, value}], issues: [], standard: '' }
export function parse(text, traffic, sc) {
  const norm = normalize(text);
  const tokens = norm.split(' ');
  const who = findCallsign(tokens, traffic);
  const ins = [];
  const add = (kind, value = '') => ins.push({ kind, value: String(value) });
  const m = (re, f) => {
    for (const x of norm.matchAll(re)) f(x);
  };
  const fixOf = words => {
    const ws = words.split(' ');
    const direct = ws.find(w => Object.hasOwn(sc.fixes, w.toUpperCase()));
    if (direct) return direct.toUpperCase();
    const spelled = ws
      .map(w => PHON[w])
      .filter(Boolean)
      .join('')
      .toUpperCase();
    return Object.hasOwn(sc.fixes, spelled.slice(0, 3)) ? spelled.slice(0, 3) : null;
  };

  m(/\bturn (left|right)(?: heading)? (\d{1,3})\b/g, x => add(`turn_${x[1]}`, pad3(x[2])));
  m(/\b(?<!turn (?:left|right) )(?:fly |continue )?heading (\d{1,3})\b/g, x => add('heading', pad3(x[1])));
  // levels: flight level, or an altitude in feet
  m(/\b(climb|descend|maintain)(?: and maintain)?(?: to)?(?: reach)? fl (\d{2,3})\b/g, x =>
    add(x[1] === 'maintain' ? 'maintain_level' : x[1], x[2]),
  );
  m(/\b(climb|descend)(?: to)?(?: altitude)? (\d{3,5}) (?:feet|ft)\b/g, x => add(x[1], `${x[2]}ft`));
  m(/\b(climb|descend)(?: to)? (\d{2,3})\b(?! (?:feet|ft|knots))/g, x => add(x[1], x[2])); // "go down to 150"
  m(/\bspeed(?: to)? (\d{2,3})(?: knots)?\b/g, x => add('speed', x[1]));
  m(/\bmaintain (\d{3}) knots\b/g, x => add('speed', x[1]));
  if (/\b(?:resume normal speed|no speed restrictions?)\b/.test(norm)) add('resume_speed');
  if (/\bresume own navigation\b/.test(norm)) add('resume_navigation');
  m(/\bdirect(?: to)? ((?:[a-z]+ ?){1,3})/g, x => {
    const f = fixOf(x[1].trim());
    if (f) add('direct', f);
  });
  m(/\bcontact\b(?:[a-z ]*?)(\d{3})d(\d{1,3})\b/g, x => add('contact', `${x[1]}.${x[2].padEnd(3, '0')}`));
  m(/\bcontact\b(?:[a-z ]*?)\b(1[1-3]\d)(\d{2,3})\b/g, x => add('contact', `${x[1]}.${x[2].padEnd(3, '0')}`));
  if (/\bradar contact\b|\bidentified\b/.test(norm)) add('radar_contact');
  if (/\b(?:report|say) (?:your )?heading\b/.test(norm)) add('say_heading');
  if (/\b(?:report|say)(?: heading and)? (?:your )?(?:fl|level|altitude)\b/.test(norm)) add('say_level');
  m(/\bcleared (?:for )?ils(?: approach)?(?: runway)? (\d{2}[lrc]?)\b/g, x => add('cleared_ils', x[1].toUpperCase()));
  m(/\bqnh (\d{3,4})\b/g, x => add('qnh', x[1]));
  if (/\broger (?:mayday|pan)\b/.test(norm)) add('acknowledge_emergency');
  const concrete = ins.some(i => !['radar_contact', 'acknowledge_emergency', 'qnh'].includes(i.kind));
  if (/\bapprove[d]?\b/.test(norm) && !concrete) add('approve');
  if (/\bunable\b/.test(norm) || (/\bnegative\b/.test(norm) && !concrete)) add('deny');

  // one instruction per kind group, in spoken order of first appearance is good enough for the pilot
  const seen = new Set();
  const instructions = ins.filter(i => {
    const k = `${i.kind}:${i.value}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return { callsign: who?.cs ?? null, instructions, issues: [], standard: '' };
}
