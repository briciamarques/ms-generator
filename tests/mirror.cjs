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
    // Real pointer drags: an aligned text centre must not leave a guide line,
    // and a sideways displacement must still show one, on both halves.
    const geometry = yref => page.evaluate(yref => {
      const p = $('plot'), i = p.layout.annotations.findIndex(a => a.yref === yref && a.text === '253');
      const a = p.layout.annotations[i], rect = p.getBoundingClientRect();
      const box = p.querySelector(`.annotation[data-index="${i}"] .annotation-text`).getBoundingClientRect();
      const axis = p._fullLayout[yref === 'y' ? 'xaxis' : 'xaxis2'];
      return { cx: box.x + box.width / 2, cy: box.y + box.height / 2,
        peakX: rect.x + (axis._offset + axis.l2p(a.x)) * rect.width / p._fullLayout.width,
        color: a.arrowcolor.replace(/\s/g, ''), ax: a.ax, ay: a.ay, scale: rect.width / p._fullLayout.width };
    }, yref);
    for (const yref of ['y', 'y2']) {
      const start = await geometry(yref);
      await page.mouse.move(start.cx, start.cy); await page.mouse.down();
      await page.mouse.move(start.cx + (start.peakX - start.cx) / start.scale, start.cy + (yref === 'y' ? -24 : 24), { steps: 12 }); await page.mouse.up();
      await page.waitForTimeout(250); await settle();
      const aligned = await geometry(yref);
      assert(Math.abs(aligned.cx - aligned.peakX) < 2, `${yref}: text centre stays on peak after drag: ${JSON.stringify({ start, aligned })}`);
      assert.equal(aligned.color, 'rgba(0,0,0,0)', `${yref}: no guide when centred`);
      await page.mouse.move(aligned.cx, aligned.cy); await page.mouse.down();
      await page.mouse.move(aligned.cx + 35, aligned.cy, { steps: 12 }); await page.mouse.up();
      await page.waitForTimeout(250); await settle();
      const shifted = await geometry(yref);
      assert.notEqual(shifted.color, 'rgba(0,0,0,0)', `${yref}: guide for sideways offset`);
      await page.mouse.move(shifted.cx, shifted.cy); await page.mouse.down();
      await page.mouse.move(shifted.cx + (shifted.peakX - shifted.cx) / shifted.scale, shifted.cy, { steps: 12 }); await page.mouse.up();
      await page.waitForTimeout(250); await settle();
      assert.equal((await geometry(yref)).color, 'rgba(0,0,0,0)', `${yref}: guide disappears on realignment`);
    }
    const centredProject = await page.evaluate(() => projectFromForm('Centred mirror'));
    await page.evaluate(saved => applyProject(saved), centredProject); await settle();
    for (const ref of ['y', 'y2']) {
      const saved = await geometry(ref);
      assert(Math.abs(saved.cx - saved.peakX) < 2);
      assert.equal(saved.color, 'rgba(0,0,0,0)');
    }
    // Simulate a saved project from the left-anchored release. Its text was
    // centred visually using a negative half-width offset, with a spurious guide.
    await page.evaluate(saved => {
      delete saved.mzLabelAnchorVersion;
      for (const key of Object.keys(saved.labelEdits)) {
        saved.labelEdits[key].ax = -mzLabelWidth(formatMzLabel(Number(key.split('|').pop()))) / 2;
      }
      applyProject(saved);
    }, centredProject); await settle();
    for (const ref of ['y', 'y2']) {
      const migrated = await geometry(ref);
      assert(Math.abs(migrated.cx - migrated.peakX) < 2);
      assert.equal(migrated.color, 'rgba(0,0,0,0)');
    }
    await page.evaluate(saved => applyProject(saved), state.saved); await settle();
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
    assert(Math.abs(pairs.domains[1][0] - pairs.domains[2][1]) < 1e-10, 'Default pair spacing is zero');
    assert.equal(pairs.finalRange[0], 0); assert.equal(pairs.shapes, 2);
    await page.evaluate(async () => { $('spectrumGap').value = '8'; await renderPlot(); }); await settle();
    assert(await page.evaluate(() => $('plot').layout.yaxis2.domain[0] > $('plot').layout.yaxis3.domain[1]));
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
    console.log('PASS: mirror baseline, shared scales, real label drags/centred guides on both halves, saved positions and legacy anchor migration, SVG export, label edits, save/load, multiple pairs, visibility, raw intensities, single spectrum and reset.');
  } finally { await browser.close(); server.close(); }
})().catch(error => { console.error(error); server.close(); process.exitCode = 1; });
