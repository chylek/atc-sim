// Offline pilot voices: Piper (VITS) with the multi-speaker VCTK English voice (CC BY 4.0, 109 speakers),
// phonemized by espeak-ng compiled to WASM. Classic worker because the phonemizer is a classic script.
// Third-party code runs only here, never on the main page.
const ORT = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';
const PHONEMIZE = 'https://cdn.jsdelivr.net/npm/@diffusionstudio/piper-wasm@1.0.0/build/piper_phonemize';
const VOICE = 'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_GB/vctk/medium/en_GB-vctk-medium';
importScripts(`${ORT}ort.wasm.min.js`, `${PHONEMIZE}.js`);
ort.env.wasm.wasmPaths = ORT;

let model;
async function load() {
  const cfg = await (await fetch(`${VOICE}.onnx.json`)).json();
  const res = await fetch(`${VOICE}.onnx`);
  const total = +res.headers.get('content-length') || 0;
  const reader = res.body.getReader();
  const parts = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    loaded += value.length;
    self.postMessage({ progress: { kind: 'tts', loaded, total, file: 'voice' } });
  }
  const bytes = new Uint8Array(loaded);
  let o = 0;
  for (const p of parts) {
    bytes.set(p, o);
    o += p.length;
  }
  return { cfg, session: await ort.InferenceSession.create(bytes) };
}

// espeak-ng is instantiated once (that costs ~2 s); each call runs its main() again with new input
let phon;
let sink;
const phonemeIds = async (text, voice) => {
  phon ||= createPiperPhonemize({
    print: line => sink?.resolve(JSON.parse(line).phoneme_ids),
    printErr: line => sink?.reject(new Error(line)),
    locateFile: f => (f.endsWith('.wasm') ? `${PHONEMIZE}.wasm` : f.endsWith('.data') ? `${PHONEMIZE}.data` : f),
  });
  const m = await phon;
  return new Promise((resolve, reject) => {
    sink = { resolve, reject };
    m.callMain(['-l', voice, '--input', JSON.stringify([{ text }]), '--espeak_data', '/espeak-ng-data']);
  });
};

self.onmessage = async ({ data }) => {
  const { id, text, speaker, speed = 1.25 } = data;
  try {
    model ||= load();
    const { cfg, session } = await model;
    const t0 = performance.now();
    const ids = await phonemeIds(text, cfg.espeak.voice);
    const t1 = performance.now();
    const sid = cfg.speaker_id_map[speaker] ?? 0;
    const inf = cfg.inference;
    const out = await session.run({
      input: new ort.Tensor('int64', BigInt64Array.from(ids, BigInt), [1, ids.length]),
      input_lengths: new ort.Tensor('int64', BigInt64Array.from([BigInt(ids.length)])),
      scales: new ort.Tensor('float32', Float32Array.from([inf.noise_scale, inf.length_scale / speed, inf.noise_w])),
      sid: new ort.Tensor('int64', BigInt64Array.from([BigInt(sid)])),
    });
    const pcm = out.output.data;
    const ms = { phonemize: Math.round(t1 - t0), infer: Math.round(performance.now() - t1) };
    self.postMessage({ id, pcm, rate: cfg.audio.sample_rate, ms }, [pcm.buffer]);
  } catch (e) {
    model = null;
    self.postMessage({ id, error: String(e?.message || e) });
  }
};
