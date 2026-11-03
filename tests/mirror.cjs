const { chromium } = require('playwright');
const fs = require('node:fs'), path = require('node:path'), http = require('node:http');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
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
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.waitForFunction(() => document.getElementById('plot')._fullLayout);
    const settle = () => page.waitForFunction(() => !plotRenderBusy && !pendingPlotRender);
    await page.evaluate(async () => {
      spectrumSlots = [
        { ...defaultSpectrumSlot(0), name: 'Sample', color: '#2479c7', data: '136 0.12\n182 0.2\n253 0.8' },
        { ...defaultSpectrumSlot(1), name: 'Reference', color: '#c54460', data: '136 8\n253 40' }
      ];
      activeSpectrumId = spectrumSlots[0].id;
      $('normalize').checked = true; $('labelPeaks').checked = true;
      $('threshold').value = '10'; $('decimals').value = '0'; $('minMz').value = '70'; $('maxMz').value = '600';
      $('yScale').value = '115'; $('yTickMax').value = '100'; $('yTickStep').value = '50';
      $('lockX').checked = false; $('closeBox').checked = false;
      refreshSpectrumControls(); await renderPlot();
    });
    await page.locator('#spectrumLayout').selectOption('mirror');
    await page.waitForFunction(() => document.getElementById('plot').layout.yaxis2.range[0] === 115);
    await settle();
    assert(await page.locator('#mirrorHelp').isVisible());
    assert(await page.locator('#lockX').isDisabled());
    const state = await page.evaluate(() => {
      const p = $('plot'), l = p.layout, f = p._fullLayout;
      return { upper: l.yaxis.range, lower: l.yaxis2.range,
        baselineUpper: f.yaxis._offset + f.yaxis.l2p(0), baselineLower: f.yaxis2._offset + f.yaxis2.l2p(0),
        tipUpper: f.yaxis._offset + f.yaxis.l2p(100), tipLower: f.yaxis2._offset + f.yaxis2.l2p(100),
        ranges: [f.xaxis.range, f.xaxis2.range], maxima: p.data.map(t => Math.max(...t.y.filter(Number.isFinite))),
        upperLabel: l.annotations.find(a => a.yref === 'y' && a.text === '253').ay,
        lowerLabel: l.annotations.find(a => a.yref === 'y2' && a.text === '253').ay,
        ticktext: l.yaxis2.ticktext, baseline: l.shapes.length,
        raw: spectrumSlots.map(s => s.data), saved: projectFromForm('Mirror') };
    });
    assert.deepEqual(state.upper, [0, 115]); assert.deepEqual(state.lower, [115, 0]);
    assert(Math.abs(state.baselineUpper - state.baselineLower) < 0.01);
    assert(state.tipUpper < state.baselineUpper && state.tipLower > state.baselineLower);
    assert.deepEqual(state.ranges, [[70, 600], [70, 600]]);
    assert.deepEqual(state.maxima, [100, 100]);
    assert.equal(Math.abs(state.upperLabel), 0); assert.equal(Math.abs(state.lowerLabel), 0);
    assert.deepEqual(state.ticktext, ['', '50', '100']); assert.equal(state.baseline, 1);
    assert.equal(state.saved.fields.spectrumLayout, 'mirror');
    await page.evaluate(() => Plotly.relayout('plot', { 'yaxis2.range': [50, 0] }));
    await page.evaluate(() => Plotly.relayout('plot', { 'yaxis2.autorange': true }));
    await page.waitForFunction(() => $('plot').layout.yaxis2.range[0] === 115 && $('plot').layout.yaxis2.range[1] === 0);
    // SVG export must retain both directions and labels.
    const svg = await page.evaluate(async () => decodeURIComponent((await Plotly.toImage('plot', { format: 'svg' })).split(',').slice(1).join(',')));
    assert(svg.includes('253') && svg.includes('Reference') && svg.includes('Sample'));
    assert(svg.includes('xy2') || svg.includes('x2y2'));
    // Dragging a lower label must persist its screen offset without flipping it again.
    await page.evaluate(() => {
      const i = $('plot').layout.annotations.findIndex(a => a.yref === 'y2' && a.text === '253');
      handleRelayout({ [`annotations[${i}].ay`]: 36 });
    });
    await page.waitForFunction(() => $('plot').layout.annotations.some(a => a.yref === 'y2' && a.text === '253' && Math.abs(a.ay - 36) < 0.01));
    await settle();
    // Restore, legacy migration, paired scales and multiple pairs.
    await page.evaluate(saved => applyProject(saved), state.saved); await settle();
    assert.equal(await page.locator('#spectrumLayout').inputValue(), 'mirror');
    await page.evaluate(async () => {
      $('lockY').checked = false; spectrumSlots[0].yScale = '120'; spectrumSlots[1].yScale = '200';
      spectrumSlots.push({ ...defaultSpectrumSlot(2), data: '300 10' }, { ...defaultSpectrumSlot(3), data: '310 10' }, { ...defaultSpectrumSlot(4), data: '320 10' });
      refreshSpectrumControls(); await renderPlot();
    }); await settle();
    const pairs = await page.evaluate(() => ({ ranges: [$('plot').layout.yaxis.range, $('plot').layout.yaxis2.range],
      domains: Array.from({length: 5}, (_, i) => $('plot').layout[i ? `yaxis${i+1}` : 'yaxis'].domain),
      finalRange: $('plot').layout.yaxis5.range, shapes: $('plot').layout.shapes.length }));
    assert.deepEqual(pairs.ranges, [[0, 200], [200, 0]]);
    assert.equal(pairs.domains[0][0], pairs.domains[1][1]);
    assert.equal(pairs.domains[2][0], pairs.domains[3][1]);
    assert(pairs.domains[1][0] > pairs.domains[2][1]);
    assert.equal(pairs.finalRange[0], 0); assert.equal(pairs.shapes, 2);
    await page.evaluate(async () => { spectrumSlots[0].visible = false; await renderPlot(); }); await settle();
    assert.equal(await page.evaluate(() => $('plot').data[0].name), 'Reference');
    await page.evaluate(saved => { delete saved.fields.spectrumLayout; applyProject(saved); }, state.saved); await settle();
    assert.equal(await page.locator('#spectrumLayout').inputValue(), 'stacked');
    assert.deepEqual(await page.evaluate(() => $('plot').layout.yaxis2.range), [0, 115]);
    assert(!(await page.locator('#lockX').isDisabled()));
    assert.deepEqual(await page.evaluate(() => spectrumSlots.map(s => s.data)), state.raw);
    await page.locator('#spectrumLayout').selectOption('mirror');
    await page.waitForFunction(() => $('plot').layout.yaxis2.range[1] === 0);
    await page.evaluate(async () => { $('normalize').checked = false; await renderPlot(); }); await settle();
    assert.deepEqual(await page.evaluate(() => $('plot').data.map(t => Math.max(...t.y.filter(Number.isFinite)))), [0.8, 40]);
    await page.evaluate(async () => { $('normalize').checked = true; await renderPlot(); }); await settle();
    if (process.env.MIRROR_SCREENSHOT) await page.screenshot({ path: process.env.MIRROR_SCREENSHOT, fullPage: true });
    await page.evaluate(async () => { spectrumSlots[1].visible = false; await renderPlot(); }); await settle();
    assert.deepEqual(await page.evaluate(() => $('plot').layout.yaxis.domain), [0, 1]);
    await page.evaluate(() => resetDefaults()); await settle();
    assert.equal(await page.locator('#spectrumLayout').inputValue(), 'stacked');
    assert.deepEqual(errors, []);
    console.log('PASS: mirror baseline, shared scales, lower labels, SVG export, label edits, save/load, legacy projects, multiple pairs, visibility, raw intensities, single spectrum and reset.');
  } finally { await browser.close(); server.close(); }
})().catch(error => { console.error(error); server.close(); process.exitCode = 1; });
