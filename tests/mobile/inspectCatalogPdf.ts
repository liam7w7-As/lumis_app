/** Manual browser proof of the production local PDF runtime. Never calls AI. */
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { buildSupplierCatalogPdfHtml } from '../../apps/mobile/src/supplierCatalog/scan/pdfRasterHtml';

async function main() {
  assert.ok(process.argv[2], 'Pass a local PDF path.');
  const bytes = await readFile(resolve(process.argv[2]));
  const output = resolve('apps/mobile/.expo/tmp/pdfs/range-proof-' + Date.now());
  await mkdir(output, { recursive: true });
  const [engine, worker] = await Promise.all(['engine', 'worker'].map(name => readFile('apps/mobile/assets/pdfjs/' + name + '.pdfjs', 'utf8')));
  const harness = `<script>
window.proofResult = null;
const bytes = Uint8Array.from(atob(${JSON.stringify(bytes.toString('base64'))}), c=>c.charCodeAt(0));
const result={pages:0,rendered:[],skipped:0,ranges:0,maxRange:0,errors:[]}; let sequence=0;
const send=(value)=>window.dispatchEvent(new MessageEvent('message',{data:JSON.stringify({channel:'supplier-catalog-pdf',id:'proof',token:'proof',...value})}));
const finish=()=>{window.proofResult=result;send({type:'dispose'});};
const next=(page)=>{if(page>result.pages)finish();else send({type:'render',page,requestId:++sequence});};
window.ReactNativeWebView={postMessage(raw){const m=JSON.parse(raw);
if(m.type==='ready')send({type:'open',length:bytes.length});
else if(m.type==='range'){result.ranges++;result.maxRange=Math.max(result.maxRange,m.end-m.begin);let raw='';for(const byte of bytes.subarray(m.begin,m.end))raw+=String.fromCharCode(byte);queueMicrotask(()=>send({type:'rangeData',rangeRequest:m.rangeRequest,begin:m.begin,end:m.end,base64:btoa(raw)}));}
else if(m.type==='document'){result.pages=m.pages;next(1);}
else if(m.type==='page'){result.rendered.push({page:m.page,bytes:Math.floor(m.base64.length*3/4),width:m.width,height:m.height});if(result.rendered.length<=8){const image=document.createElement('img');image.src='data:image/jpeg;base64,'+m.base64;image.style.cssText='width:260px;border:1px solid #ddd;margin:8px';document.body.append(image);}next(m.page+1);}
else if(m.type==='skipped'){result.skipped+=m.through-m.page+1;next(m.through+1);}
else if(m.type==='error'){result.errors.push(m.code);finish();}
}};
</script>`;
  const html = buildSupplierCatalogPdfHtml({ engine, worker, runtime: '' }, 'proof', 'proof').replace('<body>', '<body>' + harness);
  const pagePath = join(output, 'proof.html');
  await writeFile(pagePath, html);
  const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe',
    ['--headless=new', '--disable-gpu', '--disable-background-networking', '--no-first-run', '--remote-debugging-port=0', '--user-data-dir=' + join(output, 'profile')],
    { windowsHide: true, stdio: 'ignore' });
  let socket: WebSocket | undefined;
  try {
    let port = '';
    for (let attempt = 0; attempt < 80 && !port; attempt++) {
      port = await readFile(join(output, 'profile', 'DevToolsActivePort'), 'utf8').then(value => value.split('\n')[0], () => '');
      if (!port) await delay(250);
    }
    assert.match(port, /^\d+$/);
    const target = await (await fetch('http://127.0.0.1:' + port + '/json/new?' + encodeURIComponent(pathToFileURL(pagePath).href), { method: 'PUT' })).json() as { webSocketDebuggerUrl: string };
    socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise<void>((resolve, reject) => { socket!.onopen = () => resolve(); socket!.onerror = reject; });
    let id = 0;
    const pending = new Map<number, { resolve(value: any): void; reject(error: unknown): void }>();
    socket.onmessage = event => { const message = JSON.parse(String(event.data)); const receiver = pending.get(message.id); if (receiver) { pending.delete(message.id); if (message.error) receiver.reject(message.error); else receiver.resolve(message.result); } };
    const call = (method: string, params: object = {}) => new Promise<any>((resolve, reject) => { const next = ++id; pending.set(next, { resolve, reject }); socket!.send(JSON.stringify({ id: next, method, params })); });
    let result: any;
    for (let attempt = 0; attempt < 240; attempt++) {
      result = (await call('Runtime.evaluate', { expression: 'window.proofResult', returnByValue: true })).result?.value;
      if (result) break;
      if (attempt % 10 === 0) console.log('Revisando PDF local…');
      await delay(500);
    }
    assert.ok(result, 'The PDF proof did not finish within two minutes.');
    await writeFile(join(output, 'result.json'), JSON.stringify(result, null, 2));
    const screenshot = await call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    await writeFile(join(output, 'preview.png'), Buffer.from(screenshot.data, 'base64'));
    console.log(JSON.stringify({ ...result, output }));
    assert.deepEqual(result.errors, []);
    assert.ok(result.maxRange <= 262144);
    await call('Browser.close').catch(() => {});
  } finally { socket?.close(); chrome.kill(); }
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
