// Push-to-talk end-to-end check with a fake microphone (Chrome plays a WAV as the mic).
// OPENAI_API_KEY=... PW=<path to playwright-core> CHROME=/usr/bin/google-chrome node test/ptt-e2e.cjs [url] [wav]
// Make the WAV from any controller phrase, padded with ~1 s silence before and 3 s after (48 kHz mono).
const { chromium } = require(process.env.PW || 'playwright-core');
(async () => {
  const b = await chromium.launch({
    executablePath: process.env.CHROME || undefined,
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-audio-capture=${process.argv[3] || '/tmp/atc_ctl.wav'}`,
      '--autoplay-policy=no-user-gesture-required',
    ],
  });
  const p = await b.newPage();
  await p.addInitScript(k => localStorage.setItem('atc.openaiKey', k), process.env.OPENAI_API_KEY);
  p.on('pageerror', e => console.log('PAGEERROR', e.message));
  await p.goto(process.argv[2] || 'http://localhost:8000/');
  await p.click('[data-speed="4"]');
  await p.click('#start');
  await p.waitForFunction(() => document.querySelector('#log').textContent.includes('TVS024'), null, { timeout: 60000 });
  await p.keyboard.down('Space');
  await p.waitForTimeout(19500);
  await p.keyboard.up('Space');
  await p
    .waitForFunction(() => /TVS024.*descend/.test([...document.querySelectorAll('#log div')].map(d => d.textContent).join('\n')), null, {
      timeout: 40000,
    })
    .catch(() => console.log('no readback'));
  console.log('HEARD:', await p.textContent('#heard'));
  console.log((await p.$$eval('#log div', ds => ds.map(d => d.textContent).reverse())).join('\n'));
  await b.close();
})();
