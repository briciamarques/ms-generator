const {chromium}=require('playwright');const fs=require('fs'),path=require('path'),http=require('http'),assert=require('assert/strict');
const root = path.resolve(__dirname, '..');
const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  if (pathname === '/cloud-config.json') { res.setHeader('Content-Type', 'application/json'); res.end('{}'); return; }
  const file = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end(); return; }
  res.setHeader('Content-Type', file.endsWith('.js') ? 'application/javascript' : 'text/html; charset=utf-8');
  res.end(fs.readFileSync(file));
});
(async()=>{await new Promise(r=>server.listen(0,'127.0.0.1',r));const b=await chromium.launch({channel:'msedge',headless:true});try{const p=await b.newPage({viewport:{width:1440,height:1000}});const errors=[];p.on('pageerror',e=>errors.push(e.message));await p.goto('http://127.0.0.1:'+server.address().port);await p.waitForFunction(()=>document.getElementById('plot')._fullLayout);await p.locator('#toggleAnnotations').click();
await p.evaluate(()=>{customAnnotations=[{id:'a',mode:'paper',x:.3,y:.7,originalText:'286.1',fontSizePt:15},{id:'b',mode:'paper',x:.7,y:.3,originalText:'286.1',fontSizePt:10},{id:'c',mode:'data',spectrumId:spectrumSlots[0].id,x:300,y:40,originalText:'Arrow',showarrow:true,ax:20,ay:-30},{id:'d',mode:'data',spectrumId:spectrumSlots[0].id,x:320,y:25,originalText:'Data'}].map(normalizeCustomAnnotation);refreshCustomAnnotationList();renderPlot();});await p.waitForTimeout(400);
await p.evaluate(async()=>{
 spectrumSlots.push({...defaultSpectrumSlot(1),data:'200 100',color:'#ff0000'});
 $('spectrumLayout').value='mirror'; await renderPlot();
});
const colors=await p.evaluate(()=>[...renderedNameAnnotations.keys()].map(i=>$('plot').layout.annotations[i].font.color));
assert.deepEqual(colors,await p.evaluate(()=>getSpectra().map(s=>s.color)));
await p.evaluate(async()=>{ $('insideNameColorMode').value='custom'; $('insideLegendTextColor').value='#123456'; await renderPlot(); });
assert.deepEqual(await p.evaluate(()=>[...renderedNameAnnotations.keys()].map(i=>$('plot').layout.annotations[i].font.color)),['#123456','#123456']);
const saved=await p.evaluate(()=>projectFromForm('Colors')); await p.evaluate(saved=>applyProject(saved),saved);
await p.waitForFunction(()=>!plotRenderBusy); assert.equal(await p.locator('#insideNameColorMode').inputValue(),'custom');
assert.deepEqual(errors,[]); console.log('PASS: mirror names match peaks, custom override and save/load.');
}finally{await b.close();server.close();}})().catch(e=>{console.error(e);server.close();process.exitCode=1;});