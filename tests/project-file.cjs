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
await p.evaluate(()=>{ $('projectName').value='Portable project'; $('fontSize').value='11'; });
const before=await p.evaluate(()=>({spectra:spectrumSlots, annotations:customAnnotations, fields:projectFromForm('Portable project').fields}));
const downloadPromise=p.waitForEvent('download'); await p.locator('#downloadProject').click();
const download=await downloadPromise; const filename=await download.path();
const saved=JSON.parse(fs.readFileSync(filename,'utf8'));
assert.equal(saved.format,'ms-generator-project'); assert.deepEqual(saved.project.spectra,before.spectra);
await p.evaluate(()=>{ customAnnotations=[]; spectrumSlots[0].data='100 1'; $('fontSize').value='5';
Storage.prototype.setItem=function(){throw new Error('Storage full');}; });
p.on('dialog',d=>d.accept());
await p.locator('#projectFileInput').setInputFiles(filename);
await p.waitForFunction(()=>$('status').textContent.includes('Project opened from your computer'));
await p.waitForFunction(()=>!plotRenderBusy);
assert.deepEqual(await p.evaluate(()=>spectrumSlots),before.spectra);
assert.deepEqual(await p.evaluate(()=>customAnnotations),before.annotations);
assert.equal(await p.locator('#fontSize').inputValue(),'11');
assert.deepEqual(errors,[]);
console.log('PASS: download/open round trip retains spectra, annotations and font settings with browser storage unavailable.');
}finally{await b.close();server.close();}})().catch(e=>{console.error(e);server.close();process.exitCode=1;});