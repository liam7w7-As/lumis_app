import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import * as importStatus from '../../apps/mobile/src/assistantImport/status';
import { importRowId } from '../../apps/api/src/contracts/assistantImportIdentity';

const tick = () => new Promise<void>(resolve => setImmediate(resolve));
async function drain() { for(let index=0;index<8;index++)await tick(); }
function loadFile(name:string,modules:Record<string,unknown>) {
  const source=readFileSync(new URL('../../apps/mobile/src/assistantImport/'+name,import.meta.url),'utf8');
  const code=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
  const exports:any={};runInNewContext(code,{exports,Error,AbortController,Uint8Array,DataView,setTimeout,clearTimeout,require:(name:string)=>{assert.ok(name in modules,name);return modules[name];}});return exports;
}
function png(width:number,height:number) {const bytes=new Uint8Array(32);bytes.set([137,80,78,71,13,10,26,10]);bytes.set(Buffer.from('IHDR'),12);const view=new DataView(bytes.buffer);view.setUint32(16,width);view.setUint32(20,height);return bytes;}
function media() {
  const files=new Map<string,Uint8Array>(),deleted:string[]=[],resizes:any[]=[],readSizes:number[]=[];
  let decodes=0,releases=0,serial=0,afterSave:(()=>void)|undefined;
  class File {readonly uri:string;constructor(...parts:any[]){this.uri=parts.map(part=>typeof part==='string'?part:part.uri).join('/');}
    get size(){return files.get(this.uri)?.length??0;}create(){files.set(this.uri,new Uint8Array());}write(bytes:Uint8Array){files.set(this.uri,bytes);}delete(){deleted.push(this.uri);files.delete(this.uri);}
    open(){return {readBytes:(size:number)=>{readSizes.push(size);return files.get(this.uri)!.subarray(0,size);},close(){}};}}
  const api=loadFile('media.ts',{'expo-file-system':{File,FileMode:{ReadOnly:'r'},Paths:{cache:{uri:'file:///cache'}}},
    'expo-image-manipulator':{SaveFormat:{JPEG:'jpeg'},ImageManipulator:{manipulate(){decodes++;let size={width:100,height:100};return {crop(value:any){size={width:value.width,height:value.height};},resize(value:any){size=value;resizes.push(value);},release(){releases++;},async renderAsync(){return {release(){releases++;},async saveAsync(){const uri='file:///rendered-'+(++serial)+'.jpg';files.set(uri,new Uint8Array([1]));afterSave?.();return {uri,base64:'/9j/2Q==',...size};}};}};}}},
    '../supplierCatalog/ids':{createSupplierCatalogId:()=>String(++serial)},
    '../../../api/src/contracts/assistantImportIdentity':{importRowId}});
  return {api,files,deleted,resizes,readSizes,decodes:()=>decodes,releases:()=>releases,onSave:(fn:()=>void)=>{afterSave=fn;}};
}
const draftId='12345678-1234-4234-8234-000000000001';

test('los identificadores usan el UUID completo y distinguen página, fila y recibo de escaneo',()=>{
  const {api}=media(),ids=new Set<string>();
  for(let index=0;index<200;index++){
    const id='12345678-1234-4234-8234-'+index.toString(16).padStart(12,'0');
    for(const [page,row] of [[1,1],[1,65535],[20000,100]]){const value=api.importRowId(id,page,row);assert.match(value,/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-a[a-f0-9]{3}-[a-f0-9]{12}$/);assert.ok(!ids.has(value));ids.add(value);assert.equal(api.importRowId(id.toUpperCase(),page,row),value);}
  }
  assert.throws(()=>api.importRowId(draftId,0,1),/identidad/);assert.throws(()=>api.importRowId(draftId,1,65536),/identidad/);
});

test('las dimensiones se validan antes del decodificador y el resize limita ambos lados sin ampliar originales',async()=>{
  const app=media(),signal=new AbortController().signal;
  app.files.set('file:///bomb.png',png(100000,1));await assert.rejects(()=>app.api.imageJpeg('file:///bomb.png',signal),/resolución/);assert.equal(app.decodes(),0);
  app.files.set('file:///tall.png',png(1,10000));await app.api.imageJpeg('file:///tall.png',signal);assert.equal(app.resizes[0].height,2400);assert.equal(app.resizes[0].width,1);
  app.files.set('file:///small.png',png(100,100));const previous=app.resizes.length;await app.api.imageJpeg('file:///small.png',signal,true);assert.equal(app.resizes.length,previous);
  assert.ok(app.readSizes.every(size=>size<=512000));assert.equal(app.releases(),4);
  await assert.rejects(()=>app.api.bytesThumbnail(png(7000,7000),signal),/resolución/);
});

test('la cancelación durante el guardado libera recursos y elimina únicamente temporales generados',async()=>{
  const app=media(),controller=new AbortController();app.files.set('file:///source.png',png(100,100));app.onSave(()=>controller.abort());
  await assert.rejects(()=>app.api.imageJpeg('file:///source.png',controller.signal),/pausada/);
  assert.equal(app.releases(),2);assert.equal(app.deleted.length,1);assert.ok(app.deleted[0].startsWith('file:///rendered-'));assert.ok(app.files.has('file:///source.png'));
});

function worker(options:{total?:number;name?:string;rows?:number;structured?:boolean}={}) {
  let cursor=0,tree:any,finished=0,bytesReads=0;
  const hooks:any[]=[],pending:(()=>void)[]=[],calls:{path:string;options:any}[]=[],errors:string[]=[],messages:string[]=[],ids=new Set<string>();
  const statuses: importStatus.ImportReadingProgress[] = [], failures: importStatus.ImportReadingFailure[] = [];
  const sourceRows=Array.from({length:options.rows??1},(_,index)=>({name:'Producto '+(index+1),sku:'',description:'',unit:'Unidad',brand:'',origin:'',supplierPrice:1,salePrice:2,quantity:1}));
  const actualMedia=media().api;
  if(options.total)for(let index=0;index<90;index++)ids.add(actualMedia.importRowId(draftId,1,index+1));
  let heldScan:(()=>Promise<any>)|undefined,heldBytes:(()=>Promise<Uint8Array>)|undefined,cropFails=false;
  const react={
    useState(initial:any){const index=cursor++;hooks[index]??={value:typeof initial==='function'?initial():initial};return [hooks[index].value,(value:any)=>{hooks[index].value=typeof value==='function'?value(hooks[index].value):value;}];},
    useRef(initial:any){const index=cursor++;hooks[index]??={current:initial};return hooks[index];},
    useEffect(fn:()=>void|(()=>void),deps:any[]){const index=cursor++,old=hooks[index];if(old?.deps&&deps.every((dep,i)=>Object.is(dep,old.deps[i])))return;pending.push(()=>{old?.cleanup?.();hooks[index]={effect:true,deps,cleanup:fn()};});},
  };
  const api=loadFile('AssistantImportReader.tsx',{
    react,'react/jsx-runtime':{jsx:(type:any,props:any)=>({type,props})},
    'expo-file-system':{File:class {size=100;async bytes(){bytesReads++;return heldBytes?heldBytes():new Uint8Array([1]);}}},
    '../lib/api':{requestOnline:async(path:string,input:any)=>{calls.push({path,options:input});if(path==='/api/assistant/import-scan')return heldScan?heldScan():{data:{scan:{items:sourceRows,warnings:[]}}};if(path.endsWith('/rows')){for(const row of input.body.rows)ids.add(row.id);return {data:{total:options.total?1910+ids.size:ids.size}};}return {data:{}};}},
    '../lib/assistantImportFile':{parseAssistantSpreadsheet:()=>({rows:sourceRows.map(({supplierPrice,...row},index)=>({...row,cost:supplierPrice,sheetName:'Lista',rowNumber:index+2})),warnings:[]})},
    '../supplierCatalog/scan/SupplierCatalogPdfRenderer':{SupplierCatalogPdfRenderer:'Renderer'},
    '../supplierCatalog/scan/media':{persistCatalogPage:async()=> 'file:///page.jpg',removeCatalogMedia(){}},
    './media':{importRowId:actualMedia.importRowId,bytesThumbnail:async()=>'/9j/2Q==',imageJpeg:async()=>{if(cropFails)throw Error('crop failed');return {base64:'/9j/2Q==',width:100,height:100};}},
  });
  const props={token:'test-token',local:{id:draftId,asset:{uri:'file:///file',name:options.name??'Lista.pdf'}},review:{total:options.total??0,nextPage:1},
    onFinished:()=>{finished++;},onError:(value:string)=>errors.push(value),onProgress:(value:string)=>messages.push(value),
    onStatus:(value:importStatus.ImportReadingProgress)=>statuses.push(value),
    onInterrupted:options.structured?(failure:importStatus.ImportReadingFailure)=>failures.push(failure):undefined};
  const render=()=>{cursor=0;tree=api.AssistantImportReader(props);for(const fn of pending.splice(0))fn();};
  render();
  return {calls,errors,messages,statuses,failures,render,props,finished:()=>finished,bytesReads:()=>bytesReads,
    document:(count:number)=>tree.props.onDocument(count),page:(page:number)=>tree.props.onPage({page,base64:'/9j/2Q==',width:100,height:100}),skip:(from:number,through:number)=>tree.props.onSkipped({from,through}),
    scan:(fn:()=>Promise<any>)=>{heldScan=fn;},bytes:(fn:()=>Promise<Uint8Array>)=>{heldBytes=fn;},cropFailure:()=>{cropFails=true;},
    restart(){for(const hook of hooks)if(hook?.effect){hook.cleanup?.();hook.deps=undefined;}render();},
    unmount(){for(const hook of hooks)hook?.cleanup?.();},
  };
}

test('reintentar una página parcialmente subida cerca de 2000 reutiliza UUIDs y completa sin rechazar filas repetidas',async()=>{
  const app=worker({total:2000,rows:100});app.render();app.document(1);app.page(1);await drain();
  assert.deepEqual(app.errors,[]);assert.equal(app.finished(),1);const writes=app.calls.filter(call=>call.path.endsWith('/rows'));
  assert.equal(writes.length,5);assert.ok(writes.every(call=>call.options.body.rows.length===20));assert.equal(new Set(writes.flatMap(call=>call.options.body.rows.map((row:any)=>row.id))).size,100);
  const final=app.calls.filter(call=>call.path.endsWith('/progress')).at(-1);assert.equal(final?.options.body.complete,true);app.unmount();
});

test('el progreso cuenta productos confirmados y entrega la causa original con la página que se interrumpió',async()=>{
  const app=worker({structured:true});
  const cause=Object.assign(new Error('La solicitud tardó demasiado.'),{code:'TIMEOUT',status:0});
  app.document(15);app.skip(1,1);await drain();app.render();
  app.scan(async()=>{throw cause;});app.page(2);await drain();
  assert.equal(app.failures.length,1);assert.equal(app.failures[0].cause,cause);
  assert.equal(app.failures[0].progress.page,2);assert.equal(app.failures[0].progress.pageCount,15);
  assert.equal(app.failures[0].progress.completedPages,1);assert.equal(app.failures[0].progress.total,0);
  assert.deepEqual(app.errors,[]);assert.equal(app.finished(),0);app.unmount();
  const completed=worker({rows:3});completed.document(1);completed.page(1);await drain();
  assert.ok(completed.statuses.some(value=>value.stage==='uploading'&&value.total===3));
  assert.equal(completed.statuses.at(-1)?.stage,'complete');assert.equal(completed.statuses.at(-1)?.completedPages,1);completed.unmount();
});

test('no acepta saltos o eventos duplicados mientras se analiza otra página y finaliza una sola vez',async()=>{
  const app=worker();let resolve!:(value:any)=>void;app.scan(()=>new Promise(done=>{resolve=done;}));app.render();app.document(3);app.page(1);app.skip(1,3);
  assert.equal(app.calls.filter(call=>call.path.endsWith('/progress')).length,0);
  resolve({data:{scan:{items:[],warnings:[]}}});await drain();app.render();app.skip(1,3);await drain();assert.equal(app.finished(),0);
  app.skip(2,3);app.skip(2,3);await drain();assert.equal(app.finished(),1);app.unmount();
});

test('al cerrar no sube ni confirma respuestas tardías; la nueva generación no hereda una cancelación de StrictMode',async()=>{
  const app=worker();let resolve!:(value:any)=>void;app.scan(()=>new Promise(done=>{resolve=done;}));app.render();app.document(1);app.page(1);app.unmount();
  resolve({data:{scan:{items:[{name:'Tardío'}],warnings:[]}}});await drain();assert.equal(app.calls.length,1);assert.equal(app.finished(),0);assert.deepEqual(app.errors,[]);
  const strict=worker({name:'Lista.xlsx'});strict.restart();await drain();assert.equal(strict.finished(),1);assert.deepEqual(strict.errors,[]);assert.equal(strict.calls.filter(call=>call.path.endsWith('/rows')).length,1);strict.unmount();
});

test('una miniatura fallida no elimina el producto y deja una observación al terminar',async()=>{
  const app=worker();app.scan(async()=>({data:{scan:{items:[{name:'Panel',sku:'',description:'',unit:'Unidad',brand:'',origin:'',supplierPrice:3,salePrice:5,imageBox:{left:0,top:0,width:.5,height:.5}}],warnings:[]}}}));app.cropFailure();app.render();app.document(1);app.page(1);await drain();
  assert.equal(app.finished(),1);assert.deepEqual(app.errors,[]);assert.match(app.messages.at(-1)!,/foto.*Panel/);const row=app.calls.find(call=>call.path.endsWith('/rows'))?.options.body.rows[0];assert.equal(row.name,'Panel');assert.equal(row.photoBase64,undefined);app.unmount();
});

test('la revisión del chat muestra tres productos, expande la página y oculta alertas obsoletas tras guardar',()=>{
  let cursor=0,tree:any;const hooks:any[]=[],pages:number[]=[];
  const api=loadFile('AssistantImportReview.tsx',{
    react:{useState(initial:any){const index=cursor++;hooks[index]??={value:initial};return [hooks[index].value,(value:any)=>{hooks[index].value=typeof value==='function'?value(hooks[index].value):value;}];},useEffect(){}},
    'react/jsx-runtime':{jsx:(type:any,props:any)=>({type,props}),jsxs:(type:any,props:any)=>({type,props})},
    'react-native':{View:'View',Text:'Text',Image:'Image',ActivityIndicator:'ActivityIndicator',Pressable:'Pressable',StyleSheet:{create:(value:any)=>value,hairlineWidth:.5}},
    '@expo/vector-icons/Ionicons':{__esModule:true,default:'Icon'},
    '../../../api/src/contracts/assistantInventory':{assistantInventoryLabels:{articles:'Artículos',reception:'Recepción',supplier_catalog:'Mi catálogo'}},
    '../lib/api':{requestOnline(){throw Error('No photo reads expected');}},'../theme/ThemeContext':{useTheme:()=>({colors:{primary:'#5842f4',surface:'#fff',text:'#111',muted:'#888',border:'#ccc',error:'#f00'}})},
    '../components/PrimaryButton':{PrimaryButton:'Button'},
    './status':importStatus,
  });
  const props:any={review:{id:draftId,mode:'catalog',sourceName:'Lista.xlsx',total:40,rows:Array.from({length:20},(_,index)=>({id:String(index),position:index+1,name:'Producto '+(index+1),cost:1,salePrice:2,quantity:1,unit:'Unidad',candidates:[],issues:['Error de prueba']})),
    settings:{destination:'supplier_catalog',currency:'Bs.',supplierName:'Proveedor'},photos:0,duplicateCount:0,complete:true,issues:[],pending:20,page:1,pageSize:20,ready:false,saved:null},token:'test',busy:false,reading:false,progress:'',onPage:(page:number)=>pages.push(page),onConfirm(){},onRead(){},onPause(){},onPrompt(){}};
  const render=()=>{cursor=0;tree=api.AssistantImportReview(props);};
  const nodes=(node:any):any[]=>Array.isArray(node)?node.flatMap(nodes):node?.props?[node,...nodes(node.props.children)]:[];
  const text=(node:any):string=>Array.isArray(node)?node.map(text).join(''):node?.props?text(node.props.children):node==null?'':String(node);
  const products=()=>nodes(tree).filter(node=>node.type==='Text'&&/^\d+\. Producto \d+$/.test(text(node)));
  render();assert.equal(products().length,3);
  const expand=nodes(tree).find(node=>node.type==='Pressable'&&node.props.accessibilityState?.expanded===false)!;expand.props.onPress();render();assert.equal(products().length,20);
  const next=nodes(tree).find(node=>node.type==='Pressable'&&text(node)==='Siguiente')!;next.props.onPress();props.review.page=2;render();assert.equal(products().length,3);assert.deepEqual(pages,[2]);
  props.review.saved={created:20,updated:0,kept:0,lots:0,catalogId:'saved'};render();assert.ok(!nodes(tree).some(node=>node.type==='Text'&&text(node)==='Error de prueba'));
});
