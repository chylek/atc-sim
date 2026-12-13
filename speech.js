// Speech in/out and language understanding. Bring-your-own OpenAI key: it is kept in
// localStorage and sent only to api.openai.com, straight from the browser (the API allows CORS).
// Optional offline engine: Whisper + Piper in workers (local-*-worker.js) and the rule parser in parse.js.

import { parse } from './parse.js';

const API = 'https://api.openai.com/v1';
// Picked 2026-12-11. nlu must be fast (the pilot waits on it: 5.4-mini ~0.8 s vs 5.6-sol ~1.7 s, same instructions);
// judge only grades phraseology for the debrief (its notes replace nlu's),
// runs in parallel and may be slower (gpt-6.x has no reasoning 'none', ~2-3 s at 'low').
export const MODELS = { asr: 'gpt-transcribe', nlu: 'gpt-5.4-mini', judge: 'gpt-6.2-sol', tts: 'gpt-4o-mini-tts' };
const EFFORT = { 'gpt-6.2-sol': 'low' };
// Session-only by default (gone when the tab closes); localStorage only if the user ticks "remember".
const KEY = 'atc.openaiKey';
export const getKey = () => globalThis.sessionStorage?.getItem(KEY) || localStorage.getItem(KEY) || '';
export const keyRemembered = () => !!localStorage.getItem(KEY);
export const forgetKey = () => {
  globalThis.sessionStorage?.removeItem(KEY);
  localStorage.removeItem(KEY);
};
export const setKey = (k, remember) => {
  forgetKey();
  if (k.trim()) (remember ? localStorage : sessionStorage).setItem(KEY, k.trim());
};

async function post(path, body) {
  const r = await fetch(API + path, {
    method: 'POST',
    headers: { Authorization: `Bearer ${getKey()}`, ...(body instanceof FormData ? {} : { 'Content-Type': 'application/json' }) },
    body: body instanceof FormData ? body : JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`${path} ${r.status}: ${(await r.text()).slice(0, 300)}`);
  return r;
}

// ---------- engine: OpenAI (BYOK) or everything in the browser (workers, no key) ----------
export const getEngine = () => (localStorage.getItem('atc.engine') === 'local' ? 'local' : 'openai');
export const setEngine = e => localStorage.setItem('atc.engine', e === 'local' ? 'local' : 'openai');
let onProgress = () => {};
export const setProgress = f => {
  onProgress = f;
};
const workers = {};
const pending = new Map();
let seq = 0;
function call(kind, msg, transfer = []) {
  if (!workers[kind]) {
    const w = kind === 'asr' ? new Worker('local-asr-worker.js', { type: 'module' }) : new Worker('local-tts-worker.js');
    w.onmessage = ({ data }) => {
      if (data.progress) return onProgress(data.progress);
      const p = pending.get(data.id);
      pending.delete(data.id);
      if (data.error) p?.reject(new Error(`${kind}: ${data.error}`));
      else p?.resolve(data);
    };
    workers[kind] = w;
  }
  return new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    workers[kind].postMessage({ ...msg, id }, transfer);
  });
}
// each model loads on its own, so the UI can show two independent progress lines
export const warmUp = () => ({ asr: call('asr', { audio: new Float32Array(1600) }), tts: call('tts', { text: 'ready', speaker: 'p226' }) });

// VCTK speakers by accent (native English varieties only; non-native accents get a spread of voices)
const POOLS = {
  irish: ['p245', 'p298', 'p364'],
  english: ['p226', 'p227', 'p232', 'p243'],
  scottish: ['p237', 'p241', 'p246', 'p247'],
  american: ['p311', 'p334', 'p345', 'p360'],
  female: ['p225', 'p228', 'p266', 'p294', 'p303', 'p314'],
  other: ['p226', 'p232', 'p237', 'p246', 'p251', 'p302', 'p311', 'p326', 'p347', 'p374', 'p376', 'p292'],
};
const hash = s => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
export function vctkSpeaker(voice, accent) {
  const a = String(accent).toLowerCase();
  const pool = ['coral', 'nova', 'shimmer'].includes(voice)
    ? POOLS.female
    : /irish/.test(a)
      ? POOLS.irish
      : /british|english/.test(a)
        ? POOLS.english
        : /scottish/.test(a)
          ? POOLS.scottish
          : /american/.test(a)
            ? POOLS.american
            : POOLS.other;
  return pool[hash(`${voice}/${a}`) % pool.length];
}

export async function transcribe(blob, prompt) {
  if (getEngine() === 'local') {
    // decode + resample to 16 kHz mono on the main thread, recognise in the worker
    const buf = await new OfflineAudioContext(1, 16000, 16000).decodeAudioData(await blob.arrayBuffer());
    const audio = buf.getChannelData(0).slice();
    return (await call('asr', { audio }, [audio.buffer])).text;
  }
  const fd = new FormData();
  const ext = blob.type.includes('mp4') ? 'mp4' : blob.type.includes('ogg') ? 'ogg' : 'webm';
  fd.append('file', blob, `ptt.${ext}`);
  fd.append('model', MODELS.asr);
  fd.append('language', 'en');
  fd.append('prompt', prompt);
  return (await (await post('/audio/transcriptions', fd)).json()).text.trim();
}

const KINDS = [
  'heading',
  'turn_left',
  'turn_right',
  'climb',
  'descend',
  'maintain_level',
  'speed',
  'resume_speed',
  'direct',
  'resume_navigation',
  'contact',
  'radar_contact',
  'say_level',
  'say_heading',
  'approve',
  'deny',
  'acknowledge_emergency',
  'cleared_ils',
  'qnh',
  'other',
];

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['callsign', 'instructions', 'issues', 'standard'],
  properties: {
    callsign: { type: ['string', 'null'], description: 'ICAO callsign from the traffic list, or null if it cannot be determined' },
    instructions: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['kind', 'value'],
        properties: { kind: { type: 'string', enum: KINDS }, value: { type: 'string' } },
      },
    },
    issues: { type: 'array', items: { type: 'string' } },
    standard: { type: 'string' },
  },
};

const SYSTEM = `You are the language-understanding module of an air traffic control radar trainer.
The trainee is the radar controller. You get the speech-recognition transcript of ONE controller transmission
(it may contain recognition errors) and the traffic on frequency.

1. Decide which aircraft is addressed. Be lenient: match telephony callsigns fuzzily (partial, misheard digits,
   ICAO letters vs. spelled). If you really cannot tell, callsign = null.
2. Extract what the controller MEANS, even if the phrasing is colloquial or non-standard ("go up to 190",
   "come left 270", "head over to KLF", "talk to Prague 127.125"). Values:
   heading/turn_left/turn_right: degrees, 3 digits ("090"). turn_left/right only if a direction was given.
   climb/descend/maintain_level: flight level as a number ("150"); an altitude in feet as feet ("6000").
   speed: knots. direct: fix id from the list. contact: frequency "127.125".
   radar_contact: "radar contact"/"identified". say_level/say_heading: the controller asks for them.
   approve: the controller grants the aircraft's PENDING request without restating it ("approved", "deviation
   approved", "cleared as requested"). If he restates it ("climb FL370", "direct KLF"), emit that instruction instead.
   deny: he refuses a pending request ("unable", "negative, due traffic", "maintain present level/heading").
   acknowledge_emergency: "roger MAYDAY", "roger PAN PAN", "copy your emergency" to an aircraft marked EMERGENCY.
   Approach control: cleared_ils = "cleared ILS (approach) runway 24" (value "24"); qnh = "QNH 1013" (value "1013");
   altitudes in feet go as feet ("descend altitude 4000 feet" -> descend "4000ft"), flight levels as numbers.
   other: anything else (value = the words). No instructions at all → empty list.
3. List deviations from ICAO standard phraseology (Doc 4444 / Doc 9432) as short English notes, e.g.:
   callsign missing, or given only after the instruction (a callsign at the very start is correct; judge its
   telephony separately); "go up/come down" instead of climb/descend; level without
   "flight level"; climb used for a descent; heading without "heading";
   frequency without "decimal" when spoken; several aircraft in one transmission; chatty or vague wording;
   the controller's FIRST reply to an aircraft marked "awaiting first reply" must be its call sign followed by the unit
   ("Skytravel zero two four, Rose Radar, ..."; Annex 10 Table 5-3): flag a missing unit name only then. On later
   transmissions the unit name is optional (5.2.1.7.1.2): never flag its presence or absence;
   telephony designator other than the one in the traffic list (e.g. "DLH" or "Delta Lima Hotel" for "Lufthansa");
   airline call signs (designator + flight number) have no abbreviated form, so dropping the designator counts,
   but an omitted leading zero ("Skytravel two four" for TVS024) does not. "climb/descend TO flight
   level 330" is ICAO (Doc 4444 12.3.1.2) and "climb flight level 330" a common regional variant: accept both, never flag
   either. Do NOT report capitalisation, punctuation or whether numbers
   are written as digits (that is transcription formatting), nor single filler words. Empty list if correct.
4. standard: the same message in correct ICAO phraseology, numbers as plain words (zero one two three four five six seven eight niner, "decimal").`;

export async function understand(text, traffic, sc, model = MODELS.nlu) {
  if (getEngine() === 'local') return parse(text, traffic, sc); // rules instead of a model, no phraseology notes
  const apt = sc.airport
    ? ` Approach control for ${sc.airport.name}: runways ${sc.airport.runways.map(r => r.id).join(', ')} (ILS), transition altitude ${sc.ta} ft, QNH 1013, tower ${sc.airport.tower.join(' ')}. Below the transition altitude levels are altitudes in feet; when first clearing an aircraft below it the QNH should be included.`
    : '';
  const lvl = ft => (sc.ta && ft <= sc.ta ? `${Math.round(ft / 100) * 100} ft` : `FL${Math.round(ft / 100)}`);
  const ctx = `Sector: ${sc.station}, ${sc.freq}.${apt} Fixes: ${Object.keys(sc.fixes).join(', ')}.
Traffic on frequency:
${traffic.map(a => `- ${a.cs} (telephony "${a.spoken}"${a.talked ? '' : ', called in, awaiting first reply'}${a.pending ? `, PENDING REQUEST: ${a.pending}` : ''}${a.emg ? `, EMERGENCY ${a.emg.call} (${a.emg.kind})` : ''}), ${a.type}${a.land ? `, arrival for runway ${a.land}${a.appr ? ' (cleared ILS)' : ''}` : ''}${a.depart ? ', departure' : ''}, ${lvl(a.alt)}${a.tgtAlt !== a.alt ? ` cleared ${lvl(a.tgtAlt)}` : ''}, heading ${Math.round(a.hdg)}, ${Math.round(a.spd)} kt, route ${a.route.join(' ')}; next sector ${a.next.join(' ')}`).join('\n')}

Transcript: "${text}"`;
  const r = await post('/chat/completions', {
    model,
    reasoning_effort: EFFORT[model] ?? 'none',
    messages: [
      { role: 'system', content: SYSTEM },
      { role: 'user', content: ctx },
    ],
    response_format: { type: 'json_schema', json_schema: { name: 'atc', strict: true, schema: SCHEMA } },
  });
  return JSON.parse((await r.json()).choices[0].message.content);
}

export async function speak(text, voice, accent, distress = false) {
  if (getEngine() === 'local') {
    const { pcm, rate, ms } = await call('tts', { text, speaker: vctkSpeaker(voice, accent), speed: distress ? 1.35 : 1.25 });
    return { pcm, rate, ms };
  }
  const r = await post('/audio/speech', {
    model: MODELS.tts,
    voice,
    input: text,
    response_format: 'mp3',
    speed: 1.3, // ~30% shorter than the default pace
    instructions: distress
      ? `Airline pilot declaring an emergency on VHF radio. ${accent} accent in English. Tense, urgent and breathing hard but controlled, clear and fast.`
      : `Busy airline pilot reading back an ATC clearance on VHF radio. ${accent} accent in English. Speak FAST, like a routine readback you have said a thousand times: rapid, flat, words run together, no pauses, no careful enunciation.`,
  });
  return r.arrayBuffer();
}

// ---------- radio effect (Web Audio) ----------
let ctx, noiseBuf;
export const audio = () => (ctx ??= new AudioContext());

function noise(c) {
  if (noiseBuf) return noiseBuf;
  noiseBuf = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return noiseBuf;
}

const radioChain = (c, src) => {
  const hp = new BiquadFilterNode(c, { type: 'highpass', frequency: 300 });
  const lp = new BiquadFilterNode(c, { type: 'lowpass', frequency: 3000 });
  const shaper = new WaveShaperNode(c, { curve: Float32Array.from({ length: 256 }, (_, i) => Math.tanh(3 * (i / 128 - 1))) });
  src.connect(hp).connect(lp).connect(shaper);
  return shaper;
};

// Plays mp3 bytes through band-pass + clipping + hiss + squelch tail. Resolves when done.
export async function playRadio(bytes, level = 0.06) {
  const c = audio();
  // OpenAI gives mp3 bytes, the offline voice raw PCM
  const buf = bytes.pcm
    ? new AudioBuffer({ length: bytes.pcm.length, sampleRate: bytes.rate, numberOfChannels: 1 })
    : await c.decodeAudioData(bytes);
  if (bytes.pcm) buf.copyToChannel(bytes.pcm, 0);
  // TTS ends with ~0.4 s of silence: cut it so the squelch tail follows the last word
  const d = buf.getChannelData(0);
  let last = d.length - 1;
  while (last > 0 && Math.abs(d[last]) < 0.02) last--;
  const dur = Math.min(buf.duration, last / buf.sampleRate + 0.08);
  const t0 = c.currentTime + 0.05,
    t1 = t0 + 0.12 + dur;
  const voice = new AudioBufferSourceNode(c, { buffer: buf });
  radioChain(c, voice)
    .connect(new GainNode(c, { gain: 0.7 }))
    .connect(c.destination);
  const hiss = new AudioBufferSourceNode(c, { buffer: noise(c), loop: true });
  const g = new GainNode(c, { gain: 0 });
  radioChain(c, hiss).connect(g).connect(c.destination);
  g.gain.setValueAtTime(0.25, t0);
  g.gain.setValueAtTime(level, t0 + 0.04); // key-up click
  g.gain.setValueAtTime(0.3, t1);
  g.gain.setValueAtTime(0, t1 + 0.15); // squelch tail
  hiss.start(t0);
  hiss.stop(t1 + 0.2);
  voice.start(t0 + 0.12, 0, dur);
  await new Promise(res => {
    hiss.onended = res;
  });
}

// ---------- push-to-talk recorder ----------
let stream, rec, chunks;
export async function micStart() {
  stream ??= await navigator.mediaDevices.getUserMedia({ audio: true });
  chunks = [];
  rec = new MediaRecorder(stream);
  rec.ondataavailable = e => chunks.push(e.data);
  rec.start();
}
export function micStop() {
  return new Promise(res => {
    if (!rec || rec.state === 'inactive') return res(null);
    rec.onstop = () => res(new Blob(chunks, { type: rec.mimeType }));
    rec.stop();
  });
}

// ---------- scenario generator ----------
// The model designs geometry and traffic; telephony is filled from the FAA table, never trusted from the model.
const GEN_MODEL = 'gpt-6.2-sol';
const GEN_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['name', 'station', 'freq', 'radius', 'brief', 'fixes', 'airways', 'flights', 'areas', 'weather', 'constraints', 'approach'],
  properties: {
    name: { type: 'string', description: 'e.g. "VEGA 5": a 4-letter word and a digit' },
    station: { type: 'string', description: 'e.g. "Vega Radar"' },
    freq: { type: 'string', description: 'e.g. "128.475"' },
    radius: { type: 'integer' },
    brief: { type: 'string', description: '2-3 sentences for the trainee: what happens and what to watch' },
    fixes: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'x', 'y'],
        properties: { name: { type: 'string' }, x: { type: 'number' }, y: { type: 'number' } },
      },
    },
    airways: { type: 'array', items: { type: 'array', items: { type: 'string' } } },
    areas: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'kind', 'poly', 'floor', 'ceiling', 'from', 'to'],
        properties: {
          name: { type: 'string' },
          kind: { type: 'string', enum: ['P', 'R', 'D', 'TRA'] },
          poly: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['x', 'y'],
              properties: { x: { type: 'number' }, y: { type: 'number' } },
            },
          },
          floor: { type: 'integer' },
          ceiling: { type: 'integer' },
          from: { type: ['integer', 'null'] },
          to: { type: ['integer', 'null'] },
        },
      },
    },
    weather: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['x', 'y', 'r', 'top', 'dx', 'dy'],
        properties: {
          x: { type: 'number' },
          y: { type: 'number' },
          r: { type: 'number' },
          top: { type: 'integer' },
          dx: { type: 'number' },
          dy: { type: 'number' },
        },
      },
    },
    constraints: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['fix', 'maxFl', 'minFl', 'maxSpd'],
        properties: {
          fix: { type: 'string' },
          maxFl: { type: ['integer', 'null'] },
          minFl: { type: ['integer', 'null'] },
          maxSpd: { type: ['integer', 'null'] },
        },
      },
    },
    approach: {
      type: ['object', 'null'],
      additionalProperties: false,
      required: ['airport', 'elev', 'ta', 'runway', 'thr_x', 'thr_y', 'hdg', 'tower_unit', 'tower_freq'],
      properties: {
        airport: { type: 'string' },
        elev: { type: 'integer' },
        ta: { type: 'integer' },
        runway: { type: 'string' },
        thr_x: { type: 'number' },
        thr_y: { type: 'number' },
        hdg: { type: 'integer' },
        tower_unit: { type: 'string' },
        tower_freq: { type: 'string' },
      },
    },
    flights: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'role',
          't',
          'cs',
          'type',
          'perf',
          'route',
          'fl',
          'spd',
          'exitFl',
          'next_unit',
          'next_freq',
          'voice',
          'accent',
          'requests',
          'emergency',
        ],
        properties: {
          role: { type: 'string', enum: ['overflight', 'arrival', 'departure'] },
          t: { type: 'integer' },
          cs: { type: 'string' },
          type: { type: 'string' },
          perf: { type: 'string', enum: ['jet', 'prop', 'light'] },
          route: { type: 'array', items: { type: 'string' } },
          fl: { type: 'integer' },
          spd: { type: 'integer' },
          exitFl: { type: 'integer' },
          next_unit: { type: 'string' },
          next_freq: { type: 'string' },
          voice: { type: 'string', enum: ['alloy', 'ash', 'ballad', 'coral', 'echo', 'fable', 'onyx', 'nova', 'sage', 'shimmer', 'verse'] },
          accent: { type: 'string' },
          emergency: {
            type: ['object', 'null'],
            additionalProperties: false,
            required: ['after', 'kind'],
            properties: { after: { type: 'integer' }, kind: { type: 'string', enum: ['decompression', 'engine', 'medical', 'radio'] } },
          },
          requests: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['after', 'kind', 'fix', 'fl'],
              properties: {
                after: { type: 'integer' },
                kind: { type: 'string', enum: ['direct', 'level'] },
                fix: { type: ['string', 'null'] },
                fl: { type: ['integer', 'null'] },
              },
            },
          },
        },
      },
    },
  },
};

const genSystem = tel => `You design exercises for a radar air traffic control trainer (English ICAO phraseology).
Geometry: a circular sector of radius R NM (30-50) centred on (0,0); x east, y north, in NM. Fix names: exactly
3 capital letters, fictional, unique. Entry and exit fixes lie 0-10 NM inside the boundary; inner fixes anywhere.
airways = chains of fix names drawn on the scope (every route leg should lie on one).
Simulation: each flight appears at second t, 10 NM outside its FIRST fix on the line from the centre through that
fix, and flies its route at constant speed (kt; NM per second = kt/3600), constant level, standard-rate turns.
After the last fix it continues outbound and leaves. Nobody acts unless the trainee does.
Loss of separation = under 5 NM and under 1000 ft. To set up a conflict, make two flights at the same level reach the
same point within ~30 s: time to a point = t + (10 NM + route distance to the point) / (kt/3600). Overtakes: same
route and level, faster one behind. Give exit levels (exitFl) that differ from entry levels (fl) for some flights so
the trainee must climb/descend through other traffic. Keep every t <= 600 and routes 60-110 NM so a run lasts
about 20-25 minutes. Levels in flight levels (e.g. 250). perf: jet (160-340 kt, airliners), prop (120-260 kt,
turboprops), light (70-130 kt, e.g. C172, fly FL045-FL095). Realistic ICAO aircraft type codes.
Callsigns: airline = designator + 1-4 characters (digits, optionally ending in 1-2 letters), e.g. DLH3KM, TVS024.
Use ONLY these designators: ${Object.entries(tel)
  .map(([k, v]) => `${k} (${v})`)
  .join(', ')}.
Light aircraft: a 5-letter registration like OKHUA (no designator). next_unit/next_freq: the adjacent unit
the flight is handed to (e.g. "Prague Radar", "127.125"). accent: matching the airline's country.
APPROACH scenarios (only when the trainee asks for approach, arrivals, ILS, an airport or departures; else approach = null):
the trainee is "<Name> Approach". approach = airport name, elev ft, ta (transition altitude, e.g. 5000), one runway id
(e.g. "24" = heading 240), its threshold thr_x/thr_y near the centre, hdg = runway heading, tower unit/freq (118.100).
Aircraft land flying hdg; the final approach extends from the threshold in the OPPOSITE direction (hdg+180) for 15 NM:
keep it clear of fixes. Arrivals (role arrival): route = boundary entry fix -> an IAF 10-18 NM from the airport beside
the final (not on it); they orbit at the IAF until vectored; fl = entry FL100-150 (number, e.g. 120); exitFl = fl.
Departures (role departure): they start airborne over the runway flying hdg; route = a fix 8-15 NM out roughly along hdg
-> a boundary exit fix; fl = initial climb altitude in hundreds of feet (e.g. 50 = 5000 ft); exitFl = FL120-200;
next_unit = the en-route radar. 4-7 arrivals, 1-3 departures; radius 30-40. Overflights only on en-route scenarios.
intro = 2-3 flights, no conflicts; medium = 5-7 flights, 2-3 conflicts; hard = 7-9 flights, 3-5 conflicts or a tight merge.
Optional elements (use them when the trainee asks, sometimes on medium/hard; otherwise empty lists):
- areas: restricted/danger/prohibited/TRA polygons (3-12 points, NM), vertical limits floor-ceiling in FL, optional active
  window from/to in seconds (null = always). Put one across an airway so traffic must be vectored or levelled around it.
- weather: thunderstorm cells (x, y, radius r 2-8 NM, top FL300-450), drifting dx/dy kt (0-15). Pilots ask to deviate.
- constraints: published restrictions at a fix: maxFl/minFl (e.g. "at or below FL260 at KLF"), maxSpd kt; null if unused.
- flights[].emergency: null, or {after seconds on frequency, kind: decompression (MAYDAY, emergency descent to FL100 through the
  levels below), engine (MAYDAY drift-down), medical (PAN PAN, priority direct to the exit fix), radio (silent, squawk 7600)}.
  Only when the trainee asks for emergencies, or at most one on hard.
- flights[].requests: pilot requests after \`after\` seconds on frequency: kind direct (fix) or level (fl); 0-2 per scenario.`;

const telCase = t => (!t ? '' : t.length <= 3 ? t : t[0] + t.slice(1).toLowerCase()); // KLM stays spelled, SPEEDBIRD -> Speedbird

export async function generateScenario(request, level, tel, feedback = '') {
  const r = await post('/chat/completions', {
    model: GEN_MODEL,
    reasoning_effort: 'medium',
    messages: [
      { role: 'system', content: genSystem(tel) },
      {
        role: 'user',
        content: `Difficulty: ${level}. Trainee wants: ${request || 'anything interesting'}${feedback ? `\n\nYour previous attempt had problems, fix them and return the whole scenario again:\n${feedback}` : ''}`,
      },
    ],
    response_format: { type: 'json_schema', json_schema: { name: 'scenario', strict: true, schema: GEN_SCHEMA } },
  });
  const g = JSON.parse((await r.json()).choices[0].message.content);
  const a = g.approach;
  const app = a && {
    kind: 'approach',
    ta: a.ta,
    sepNm: 3,
    airport: {
      name: a.airport,
      elev: a.elev,
      missed: Math.max(3000, Math.ceil((a.elev + 3000) / 1000) * 1000),
      tower: [a.tower_unit, a.tower_freq],
      runways: [{ id: a.runway, thr: [a.thr_x, a.thr_y], hdg: a.hdg }],
    },
  };
  return {
    ...app,
    id: `c${Date.now().toString(36)}`,
    name: g.name,
    level,
    brief: g.brief,
    station: g.station,
    freq: g.freq,
    radius: g.radius,
    fixes: Object.fromEntries(g.fixes.map(f => [f.name.toUpperCase(), [Math.round(f.x * 10) / 10, Math.round(f.y * 10) / 10]])),
    airways: g.airways,
    areas: g.areas.map(({ poly, from, to, ...a }) => ({
      ...a,
      poly: poly.map(p => [p.x, p.y]),
      ...(from != null && { from }),
      ...(to != null && { to }),
    })),
    weather: g.weather.map(({ dx, dy, ...w }) => ({ ...w, drift: [dx, dy] })),
    constraints: g.constraints.map(c => Object.fromEntries(Object.entries(c).filter(([, v]) => v != null))),
    flights: g.flights.map(({ next_unit, next_freq, role, ...f }) => ({
      ...f,
      ...(app && role === 'arrival' && { land: a.runway, exitFl: undefined }),
      ...(app && role === 'departure' && { depart: a.runway }),
      cs: f.cs.toUpperCase(),
      tel: telCase(tel[f.cs.slice(0, 3).toUpperCase()]),
      ...(!(app && role === 'arrival') && { next: [next_unit, next_freq] }),
      requests: f.requests.map(r => ({ after: r.after, kind: r.kind, value: r.kind === 'direct' ? r.fix : r.fl })),
      ...(f.emergency && { emergency: f.emergency }),
    })),
    custom: true,
    request,
  };
}
