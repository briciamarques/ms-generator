const { chromium } = require('playwright');
const fs = require('node:fs'), path = require('node:path'), http = require('node:http');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const input = process.env.PROFILE_INPUT ? fs.readFileSync(process.env.PROFILE_INPUT, 'utf8')
  : Array.from({length: 10500}, (_, i) => `${125 + i / 12}\t${100 * Math.exp(-(((i - 4000) / 120) ** 2))}`).join('\n');
const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  if (pathname === '/cloud-config.json') { res.setHeader('Content-Type', 'application/json'); res.end('{}'); return; }
  const file = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end(); return; }
  res.setHeader('Content-Type', file.endsWith('.js') ? 'application/javascript' : 'text/html; charset=utf-8');
  res.end(fs.readFileSync(file));
});
(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({channel: 'msedge', headless: true});
  try {
    const page = await browser.newPage({viewport: {width: 1440, height: 1000}});
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.waitForFunction(() => $('plot')._fullLayout && !plotRenderBusy);
    assert.equal(await page.locator('#labelPeaks').isChecked(), false);
    const summary = await page.evaluate(async input => {
      spectrumSlots = [{...defaultSpectrumSlot(0), name: 'Profile spectrum', data: input}];
      activeSpectrumId = spectrumSlots[0].id; refreshSpectrumControls();
      $('minMz').value = ''; $('maxMz').value = '';
      const start = performance.now(); await renderPlot();
      return {points: getSpectra()[0].peaks.length, drawn: $('plot').data[0].x.filter(x => x !== null).length / 2,
        labels: renderedAnnotationKeys.length, elapsedMs: Math.round(performance.now() - start)};
    }, input);
    assert.equal(summary.points, 10500); assert.equal(summary.drawn, summary.points); assert.equal(summary.labels, 0);
    if (process.env.PROFILE_SCREENSHOT) await page.screenshot({path: process.env.PROFILE_SCREENSHOT});
    // Automatic labels remain opt-in; turning them off removes their SVG nodes.
    const auto = await page.evaluate(async () => {
      $('labelPeaks').checked = true;
      const start = performance.now(); await renderPlot();
      return {labels: renderedAnnotationKeys.length, elapsedMs: Math.round(performance.now() - start)};
    });
    assert(auto.labels > 0);
    await page.evaluate(async () => { $('labelPeaks').checked = false; await renderPlot(); });
    assert.equal(await page.evaluate(() => renderedAnnotationKeys.length), 0);
    // Selecting one peak adds only one label, with all original data retained.
    await page.evaluate(() => {
      $('clickMz').checked = true;
      const trace = $('plot').data[0];
      const i = trace.y.reduce((best, y, j) => y > trace.y[best] ? j : best, 1);
      handlePeakClick({points: [{x: trace.x[i], y: trace.y[i], customdata: trace.customdata[i], fullData: trace}]});
    });
    await page.waitForFunction(() => !plotRenderBusy && renderedAnnotationKeys.length === 1);
    const saved = await page.evaluate(() => projectFromForm('Dense spectrum'));
    assert.equal(saved.checks.labelPeaks, false); assert.equal(saved.spectra[0].data, input);
    await page.evaluate(saved => applyProject(saved), saved);
    await page.waitForFunction(() => !plotRenderBusy && renderedAnnotationKeys.length === 1);
    await page.evaluate(() => resetDefaults()); await page.waitForFunction(() => !plotRenderBusy);
    assert.equal(await page.locator('#labelPeaks').isChecked(), false);
    await page.evaluate(() => { $('labelPeaks').checked = true; $('figureStylePreset').value = 'mass-spectrum-publication'; applyFigureStylePreset(); });
    await page.waitForFunction(() => !plotRenderBusy);
    assert.equal(await page.locator('#labelPeaks').isChecked(), false);
    assert.deepEqual(errors, []);
    console.log('PASS: dense spectrum; all points retained; automatic labels opt-in; manual selection; save/load; reset/publication defaults.', JSON.stringify({default: summary, automatic: auto}));
  } finally { await browser.close(); server.close(); }
})().catch(e => { console.error(e); server.close(); process.exitCode = 1; });
