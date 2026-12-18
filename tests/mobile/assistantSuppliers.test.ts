import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareAssistantSupplier } from '../../apps/mobile/src/lib/assistantSuppliers';
import type { AssistantRead } from '../../apps/mobile/src/lib/assistantBusiness';

const supplier={id:'supplier-a',name:'Original',phone:'70000001',nit:'123',address:'Calle local',contact:'Ana'};
const lot={id:'lot-a',productId:'product-a',supplierId:supplier.id,receivedOn:'2026-12-18',quantity:10,unitCost:12,productName:'Foco',supplierName:supplier.name};
test('el proveedor compartido se revisa con todos sus datos originales y solo cambia lo solicitado', async()=>{
  const read:AssistantRead=async()=>({data:{suppliers:[supplier],lots:[lot],more:false} as never});
  const result=await prepareAssistantSupplier({target:'details',supplierQuery:'Original',phone:'',contact:'Joel'},read,()=> 'operation-a');
  assert.equal(result.write?.kind,'edit_supplier');
  if(result.write?.kind!=='edit_supplier'||result.write.operation.kind!=='edit-supplier')throw Error('Falta revisión');
  assert.deepEqual(result.write.operation.expected,supplier);
  assert.deepEqual(result.write.operation.supplier,{...supplier,phone:'',contact:'Joel'});
  assert.match(result.message,/todos sus lotes/);
});
test('proveedores o lotes ambiguos preguntan antes de proponer una modificación',async()=>{
  const read:AssistantRead=async()=>({data:{suppliers:[supplier,{...supplier,id:'supplier-b',name:'Original 2'}],lots:[lot,{...lot,id:'lot-b'}],more:false} as never});
  assert.equal((await prepareAssistantSupplier({target:'details',supplierQuery:'Orig',phone:'9'},read,()=> 'op')).write,undefined);
  const result=await prepareAssistantSupplier({target:'lot',productQuery:'Foco',newSupplierName:'Nuevo'},read,()=> 'op');
  assert.equal(result.write,undefined);assert.match(result.message,/Indica el lote/);
});
test('reasignar un lote preserva sus datos financieros y prepara explícitamente un proveedor nuevo',async()=>{
  let n=0;
  const read:AssistantRead=async path=>({data:(path.includes('Nuevo')?{suppliers:[],more:false}:{suppliers:[supplier],lots:[lot],more:false}) as never});
  const result=await prepareAssistantSupplier({target:'lot',lotId:lot.id,newSupplierName:'Nuevo'},read,()=> 'id-'+(++n));
  assert.equal(result.write?.kind,'edit_supplier');
  if(result.write?.kind!=='edit_supplier'||result.write.operation.kind!=='change-lot-supplier')throw Error('Falta revisión');
  const operation=result.write.operation;
  assert.equal(operation.lotId,lot.id);assert.equal(operation.previousSupplierId,supplier.id);
  assert.equal(operation.supplier?.name,'Nuevo');assert.equal(operation.supplierId,operation.supplier?.id);
  assert.equal('quantity' in operation,false);assert.equal('unitCost' in operation,false);
});
