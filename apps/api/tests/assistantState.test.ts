import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { assistantChatInput, continueAssistantProduct, readAssistantChat, validateAssistantReply } from '../src/lib/assistantChat';
import { mergeAssistantProductFields } from '../src/contracts/assistantState';
import { catalogOperation } from '../src/lib/recepcionCatalogSchema';

test('las continuaciones preparan la creación real sin perder correcciones ni afirmar un guardado', () => {
  const pending = { id:randomUUID(),fields:{name:'Portaelectrodo Makawa',price:90,purchasePrice:30},receiptRead:true,status:'failed' as const };
  const input = assistantChatInput.parse({stateful:true,attachment:null,turns:[{role:'user',text:'Crea el producto'}],memory:{productDraft:pending,
    lastExecution:{action:'create_product',status:'failed',message:'La conexión se interrumpió.'}}});
  const prose = {text:'Solo puedo editar productos.',action:'none' as const,exportPdf:false,pricing:null};
  assert.equal(continueAssistantProduct(prose,input).action,'product');
  assert.equal(continueAssistantProduct({...prose,cancelTask:true},input).action,'none');
  assert.equal(continueAssistantProduct(prose,{...input,memory:{productDraft:{...pending,status:'saved'}}}).action,'none');
  assert.deepEqual(mergeAssistantProductFields(pending.fields,{name:'Makawa MK-0070',price:0,brand:null}),{...pending.fields,name:'Makawa MK-0070',price:0});
  const photos=assistantChatInput.parse({stateful:true,fileImports:true,attachment:'photo',photos:['/9j/2Q==','/9j/2Q=='],turns:[{role:'user',text:'En Mi catálogo. Lee las dos hojas y prepara la revisión.'}]});
  assert.equal(continueAssistantProduct(prose,photos).action,'catalog');
  assert.equal(continueAssistantProduct(prose,{...photos,turns:[{role:'user',text:'¿Cómo puedo importar Mi catálogo?'}]}).action,'none');
  assert.equal(continueAssistantProduct(prose,{...photos,turns:[{role:'user',text:'No leas las hojas todavía.'}]}).action,'none');
});

test('todas las fotos llegan a la IA numeradas y se acotan por cantidad y tamaño', async t => {
  const old=process.env.OPENAI_API_KEY; process.env.OPENAI_API_KEY='test-only';
  t.after(()=>{if(old===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=old;});
  let payload:any;
  t.mock.method(globalThis,'fetch',async (_url,init)=>{payload=JSON.parse(String(init?.body));return Response.json({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify({text:'Revisa el producto.',action:'product',exportPdf:false,mode:null,percent:null,product:{name:'Makawa',price:90},photoIndex:2})}]}]});});
  const photo='/9j/2Q==';
  const input=assistantChatInput.parse({stateful:true,attachment:'photo',photos:[photo,photo],turns:[{role:'user',text:'Estas son dos vistas del mismo producto.'}]});
  const reply=validateAssistantReply(await readAssistantChat(input,true,'Joel'),true);
  assert.equal(payload.input[0].content.filter((p:any)=>p.type==='input_image').length,2);
  assert.equal(payload.input[0].content.filter((p:any)=>p.type==='input_text').at(-1).text,'Foto 2');
  assert.equal(reply.photoIndex,2);assert.equal(reply.product?.price,90);
  assert.match(payload.instructions,/NO está limitado a editar/);
  assert.equal(assistantChatInput.safeParse({attachment:'photo',photos:Array(7).fill(photo),turns:input.turns}).success,false);
  assert.equal(assistantChatInput.safeParse({attachment:'photo',photos:[photo],photoBase64:photo,turns:input.turns}).success,false);
  assert.equal(assistantChatInput.safeParse({attachment:'pdf',photos:[photo],turns:input.turns}).success,false);
});

test('editar proveedores admite únicamente datos identificados y reasignar un lote nunca modifica sus costos', () => {
  const expected={id:randomUUID(),name:'Proveedor A',phone:'',nit:'',address:'',contact:''};
  assert.equal(catalogOperation.safeParse({id:randomUUID(),kind:'edit-supplier',expected,supplier:{...expected,name:'Proveedor B'}}).success,true);
  assert.equal(catalogOperation.safeParse({id:randomUUID(),kind:'edit-supplier',expected,supplier:{...expected,id:randomUUID()}}).success,false);
  const lot={id:randomUUID(),kind:'change-lot-supplier',lotId:randomUUID(),previousSupplierId:expected.id,supplierId:randomUUID()};
  assert.equal(catalogOperation.safeParse(lot).success,true);
  assert.equal(catalogOperation.safeParse({...lot,unitCost:100}).success,false);
});
