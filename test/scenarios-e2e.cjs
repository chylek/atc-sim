// Scenario dialog end-to-end: generate (real API, ~1 min), play, export, delete, re-import.
// OPENAI_API_KEY=... PW=<playwright-core> CHROME=/usr/bin/google-chrome node test/scenarios-e2e.cjs [url]
const { chromium } = require(process.env.PW || 'playwright-core');
const fs = require('fs');
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME || undefined });
  const p = await b.newPage({ acceptDownloads: true });
  p.on('pageerror', e => console.log('PAGEERROR', e.message));
  p.on('dialog', d => d.accept());
  await p.addInitScript(k => localStorage.setItem('atc.openaiKey', k), process.env.OPENAI_API_KEY);
  await p.goto(process.argv[2] || 'http://localhost:8000/');
  await p.click('#scnTools');
  await p.fill('#genReq', 'two crossing airways, one slow turboprop, short exercise');
  await p.selectOption('#genLevel', 'medium');
  const t0 = Date.now();
  await p.click('#genGo');
  await p.waitForURL(/[?&]s=c/, { timeout: 240000 });
  console.log('generated in', Math.round((Date.now() - t0) / 1000), 's ->', await p.$eval('#scn', s => s.selectedOptions[0].textContent));
  console.log('brief:', await p.textContent('#brief'));
  const strips = await p.$$eval('.strip', s => s.length);
  await p.click('#scnTools');
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#scnExport')]);
  const file = '/tmp/atc-export.json'; await dl.saveAs(file);
  const exported = JSON.parse(fs.readFileSync(file, 'utf8'));
  console.log('exported', exported.name, exported.flights.length, 'flights; strips shown', strips);
  await p.click('#scnDelete');
  await p.waitForURL(/s=rose0/);
  console.log('after delete:', await p.$$eval('#scn option', o => o.map(x => x.textContent).join(' | ')));
  await p.click('#scnTools');
  await p.setInputFiles('#scnImport', file);
  await p.waitForURL(/[?&]s=c/);
  console.log('after import:', await p.$eval('#scn', s => s.selectedOptions[0].textContent));
  // a malicious file is rejected
  fs.writeFileSync('/tmp/atc-evil.json', JSON.stringify({ ...exported, id: 'x', name: '<img src=x onerror=alert(1)>' }));
  await p.click('#scnTools');
  await p.setInputFiles('#scnImport', '/tmp/atc-evil.json');
  await p.waitForTimeout(500);
  console.log('evil import:', await p.textContent('#genStatus'));
  await b.close();
})();
