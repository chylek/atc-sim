// Offline speech recognition: Whisper (transformers.js) in a worker. Third-party code runs only here, never on
// the main page, so it cannot read the API key from storage. The model is downloaded once and cached.
const TJS = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2';
const MODEL = 'onnx-community/whisper-base.en';
let asr;

self.onmessage = async ({ data }) => {
  const { id, audio } = data;
  try {
    asr ||= import(TJS).then(T =>
      T.pipeline('automatic-speech-recognition', MODEL, {
        dtype: 'q8',
        device: 'wasm',
        progress_callback: p =>
          p.status === 'progress' &&
          self.postMessage({ progress: { what: 'speech recognition', loaded: p.loaded, total: p.total, file: p.file } }),
      }),
    );
    const out = await (await asr)(audio); // 16 kHz mono Float32Array
    self.postMessage({ id, text: out.text.trim() });
  } catch (e) {
    asr = null;
    self.postMessage({ id, error: String(e?.message || e) });
  }
};
