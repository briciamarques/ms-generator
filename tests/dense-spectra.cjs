const { chromium } = require('playwright');
const fs = require('node:fs'), path = require('node:path'), http = require('node:http');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const input = process.env.PROFILE_INPUT ? fs.readFileSync(process.env.PROFILE_INPUT, 'utf8')
  : Array.from({length: 10500}, (_, i) => `${125 + i / 12}\t${100 * Math.exp(-(((i - 4000) / 120) ** 2))}`).join('\n');
const expectedPeaks = input.split(/\r?\n/).map(line => line.trim().split(/[,\t; ]+/).map(Number))
  .filter(parts => parts.length >= 2 && parts.slice(0, 2).every(Number.isFinite));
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
      return {points: getSpectra()[0].peaks.length, hoverPoints: $('plot').data[0].x.length,
        drawn: ($('plot').layout.shapes[0]?.path.match(/M/g) || []).length,
        svgNodes: $('plot').querySelectorAll('path').length,
        labels: renderedAnnotationKeys.length, elapsedMs: Math.round(performance.now() - start)};
    }, input);
    assert.equal(summary.points, expectedPeaks.length); assert.equal(summary.hoverPoints, summary.points);
    assert.equal(summary.drawn, expectedPeaks.filter(p => p[1] !== 0).length); assert.equal(summary.labels, 0);
    assert(summary.svgNodes < 100, 'Dense sticks must not create thousands of SVG nodes');
    assert(summary.elapsedMs < 5000, 'Dense render exceeded 5 seconds');
    await page.click('[data-tab="style"]');
    assert.equal(await page.locator('#spectrumGap').evaluate(el => el.closest('.panel').id), 'panel-style');
    assert.equal(await page.locator('#spectrumGap').inputValue(), '0');
    for (const id of ['fontFamily', 'fontSize', 'titleFontSize', 'axisTitleFontSize', 'tickFontSize', 'mzLabelFontSize', 'insideLegendFontSize', 'panelLabelFontSize']) {
      assert.equal(await page.locator(`#${id}`).evaluate(el => el.closest('details').id), 'styleFonts');
    }
    assert(await page.locator('#styleFonts').evaluate(el => el.open));
    if (process.env.PROFILE_SCREENSHOT) await page.screenshot({path: process.env.PROFILE_SCREENSHOT});
    // Automatic labels remain opt-in; turning them off removes their SVG nodes.
    const auto = await page.evaluate(async () => {
      $('labelPeaks').checked = true;
      const start = performance.now(); await renderPlot();
      return {labels: renderedAnnotationKeys.length, elapsedMs: Math.round(performance.now() - start)};
    });
    assert(auto.labels > 0 && auto.labels <= 100);
    if (auto.labels === 100) {
      const extra = await page.evaluate(async () => {
        $('clickMz').checked = true;
        const trace = $('plot').data[0], spectrum = getSpectra()[0];
        const i = trace.x.findIndex((mz, index) => trace.y[index] >= 10 && !automaticLabelKeys.has(`${spectrum.id}|${mz.toFixed(6)}`));
        if (i < 0) return null;
        handlePeakClick({points: [{x: trace.x[i], y: trace.y[i], customdata: trace.customdata[i], fullData: trace}]});
        while (plotRenderBusy) await new Promise(resolve => setTimeout(resolve, 10));
        return renderedAnnotationKeys.length;
      });
      assert.equal(extra, 101, 'Peaks beyond the automatic limit remain manually selectable');
    }
    await page.evaluate(async () => { selectedPeaks = []; labelEdits = {}; $('labelPeaks').checked = false; await renderPlot(); });
    assert.equal(await page.evaluate(() => renderedAnnotationKeys.length), 0);
    // Selecting one peak adds only one label, with all original data retained.
    const tip = await page.evaluate(() => {
      $('clickMz').checked = true;
      const trace = $('plot').data[0];
      // Stay below the inside spectrum name, which can cover the base peak.
      const i = trace.y.reduce((best, y, j) => y <= 80 && y > trace.y[best] ? j : best, 0);
      const plot = $('plot'), layout = plot._fullLayout, box = plot.getBoundingClientRect();
      return {x: box.x + (layout.xaxis._offset + layout.xaxis.l2p(trace.x[i])) * box.width / layout.width,
        y: box.y + (layout.yaxis._offset + layout.yaxis.l2p(trace.y[i])) * box.height / layout.height};
    });
    await page.mouse.move(tip.x, tip.y);
    await page.waitForFunction(() => $('plot').querySelector('.hovertext'));
    await page.mouse.click(tip.x, tip.y);
    await page.waitForFunction(() => !plotRenderBusy && renderedAnnotationKeys.length === 1);
    const vector = await page.evaluate(async () => {
      const uri = await Plotly.toImage('plot', {format: 'svg', width: 1200, height: 700});
      const svg = new DOMParser().parseFromString(decodeURIComponent(uri.split(',')[1]), 'image/svg+xml');
      return {images: svg.querySelectorAll('image').length,
        sticks: [...svg.querySelectorAll('.shapelayer path')].reduce((n, p) => n + (p.getAttribute('d').match(/M/g) || []).length, 0)};
    });
    assert.equal(vector.images, 0, 'SVG export must remain vector');
    assert.equal(vector.sticks, summary.drawn);
    // A dense shape and its hover/dot traces share one legend group.
    await page.evaluate(async () => {
      spectrumSlots.push({...defaultSpectrumSlot(1), data: '200 100\n400 50'});
      $('legendMode').value = 'legend'; $('showDots').checked = true;
      await renderPlot();
    });
    const legendLabels = await page.locator('#plot .legendtext').allTextContents();
    assert.deepEqual(legendLabels, ['Profile spectrum', 'Spectrum 2']);
    await page.locator('#plot .legendtoggle').first().click();
    await page.waitForFunction(() => $('plot').layout.shapes[0].visible === 'legendonly');
    assert.equal(await page.evaluate(() => $('plot')._fullData[0].visible), 'legendonly');
    await page.locator('#plot .legendtoggle').first().click();
    await page.waitForFunction(() => $('plot').layout.shapes[0].visible === true);
    await page.evaluate(async () => { $('spectrumLayout').value = 'mirror'; await renderPlot(); });
    assert.deepEqual(await page.evaluate(() => $('plot').layout.yaxis2.range), [110, 0]);
    await page.evaluate(async () => { spectrumSlots.reverse(); await renderPlot(); });
    assert.equal(await page.evaluate(() => $('plot').layout.shapes[0].yref), 'y2');
    assert.deepEqual(await page.evaluate(() => $('plot').layout.yaxis2.range), [110, 0]);
    await page.evaluate(async () => {
      spectrumSlots.reverse();
      spectrumSlots.pop(); $('legendMode').value = 'inside'; $('showDots').checked = false;
      $('spectrumLayout').value = 'stacked'; await renderPlot();
    });
    const saved = await page.evaluate(() => projectFromForm('Dense spectrum'));
    assert.equal(saved.checks.labelPeaks, false); assert.equal(saved.spectra[0].data, input);
    await page.evaluate(saved => applyProject(saved), saved);
    await page.waitForFunction(() => !plotRenderBusy && renderedAnnotationKeys.length === 1);
    await page.evaluate(() => resetDefaults()); await page.waitForFunction(() => !plotRenderBusy);
    assert.equal(await page.locator('#labelPeaks').isChecked(), false);
    assert.equal(await page.locator('#spectrumGap').inputValue(), '0');
    await page.evaluate(() => { $('labelPeaks').checked = true; $('figureStylePreset').value = 'mass-spectrum-publication'; applyFigureStylePreset(); });
    await page.waitForFunction(() => !plotRenderBusy);
    assert.equal(await page.locator('#labelPeaks').isChecked(), false);
    assert.deepEqual(errors, []);
    console.log('PASS: dense spectrum; all points retained; automatic labels opt-in; manual selection; save/load; reset/publication defaults.', JSON.stringify({default: summary, automatic: auto}));
  } finally { await browser.close(); server.close(); }
})().catch(e => { console.error(e); server.close(); process.exitCode = 1; });
