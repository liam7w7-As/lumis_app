import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import type { RowDataPacket, ResultSetHeader } from 'mysql2/promise';

test('las importaciones privadas revisan duplicados y guardan cada destino de forma atómica', {
  skip:process.env.LUMIS_INTEGRATION_TEST!=='1',timeout:120000,
},async t=>{
  await import('dotenv/config');
  const host=process.env.DB_HOST||'localhost';
  assert.ok(['localhost','127.0.0.1','::1'].includes(host),'Solo se permite una base de pruebas local.');
  const database='lumis_assistant_import_test_'+process.pid+'_'+Date.now();
  process.env.DB_NAME=database;process.env.JWT_SECRET='import-test-only-'+database;
  const {config}=await import('../src/config');
  const mysql=await import('mysql2/promise');
  const db=await mysql.createConnection({host,port:config.db.port,user:config.db.user,password:config.db.password,multipleStatements:true});
  const {pool}=await import('../src/db/pool');
  t.after(async()=>{
    await pool.end();assert.match(database,/^lumis_assistant_import_test_\d+_\d+$/);
    await db.query('DROP DATABASE IF EXISTS '+database);await db.end();
  });
  const {runMigrations}=await import('../src/db/migrate');await runMigrations();await db.changeUser({database});
  const api=await import('../src/lib/assistantImports');
  const {hashPassword}=await import('../src/lib/password');
  const {ApiError}=await import('../src/middlewares/errorHandler');
  const hash=await hashPassword('test-only-no-production-secret');
  const makeBusiness=async(name:string)=>{const [result]=await db.execute<ResultSetHeader>('INSERT INTO business(nombre) VALUES (?)',[name]);
    await db.execute("INSERT INTO business_licenses(business_id,plan,status) VALUES (?,'free','active')",[result.insertId]);return result.insertId;};
  const businessId=await makeBusiness('Importación A'),otherBusinessId=await makeBusiness('Importación B');
  const account=async(company:number,name:string,role='admin',beta=1)=>{const [result]=await db.execute<ResultSetHeader>('INSERT INTO users(business_id,name,username,email,password_hash,role,assistant_beta) VALUES (?,?,?,NULL,?,?,?)',[company,name,name,hash,role,beta]);return {businessId:company,userId:result.insertId};};
  const owner=await account(businessId,'import_owner'),other=await account(otherBusinessId,'import_other'),seller=await account(businessId,'import_seller','seller'),disabled=await account(businessId,'import_disabled','admin',0);
  const row=(name:string,extra:Record<string,unknown>={})=>({id:randomUUID(),position:1,name,sku:'',description:'',unit:'Unidad',brand:'',origin:'',cost:null,salePrice:0,quantity:null,...extra});
  const begin=async(mode:'catalog'|'purchase'='purchase')=>{const id=randomUUID();await api.beginAssistantImport(owner,{id,mode,sourceName:'Precios.xlsx',currency:'Bs.'});return id;};
  const patch=async(id:string,intent:unknown)=>{const draft=await api.readAssistantImport(owner,id);return api.updateAssistantImport(owner,id,{revision:draft.revision,intent});};
  const complete=(id:string)=>api.completeAssistantImport(owner,id,{nextPage:2,complete:true});
  const save=async(id:string,operationId=randomUUID())=>{const draft=await api.readAssistantImport(owner,id);return api.saveAssistantImport(owner,id,{revision:draft.revision,operationId});};
  const status=(expected:number)=>(error:unknown)=>error instanceof ApiError&&error.status===expected;
  const count=async(table:string,company=businessId)=>{assert.match(table,/^[a-z_]+$/);const [[result]]=await db.query<RowDataPacket[]>('SELECT COUNT(*) AS total FROM '+table+' WHERE business_id=?',[company]);return Number(result.total);};

  await t.test('el borrador es por usuario y empresa; un vendedor o usuario sin beta no puede importar',async()=>{
    const id=await begin();
    await assert.rejects(()=>api.readAssistantImport(other,id),status(404));
    await assert.rejects(()=>api.beginAssistantImport(seller,{id:randomUUID(),mode:'purchase',sourceName:'lista.csv',currency:'Bs.'}),status(403));
    await assert.rejects(()=>api.readAssistantImport(disabled,id),status(403));
    assert.equal(await count('products'),0);
  });

  await t.test('repetir bloques no duplica filas ni pisa una edición; el orden lo asigna el servidor',async()=>{
    const id=await begin(),first=row('Foco importado'),second=row('Cable importado');
    await api.appendAssistantImport(owner,id,{rows:[first]});
    await patch(id,{selector:{ids:[first.id]},row:{salePrice:27}});
    await api.appendAssistantImport(owner,id,{rows:[first,second,second]});
    const draft=await api.readAssistantImport(owner,id);
    assert.equal(draft.total,2);assert.deepEqual(draft.rows.map(item=>item.position),[1,2]);assert.equal(draft.rows[0].salePrice,27);
    await complete(id);await patch(id,{settings:{destination:'articles'}});
    const operationId=randomUUID(),revision=(await api.readAssistantImport(owner,id)).revision;
    const saved=await api.saveAssistantImport(owner,id,{revision,operationId});
    assert.equal(saved.created,2);
    assert.deepEqual(await api.saveAssistantImport(owner,id,{revision,operationId}),saved);
    assert.equal(await count('products'),2);assert.equal(await count('assistant_business_audit'),1);
    assert.equal(await count('recepcion_users'),0,'Importar Artículos no crea una identidad de Recepción.');
    await assert.rejects(()=>save(id),status(409));
  });

  await t.test('un duplicado requiere decidir campos; los vacíos no borran datos existentes y cero sí es un precio',async()=>{
    const id=await begin(),incoming=row('Foco importado',{salePrice:0});
    const [[before]]=await db.query<RowDataPacket[]>('SELECT id FROM products WHERE business_id=? AND name=?',[businessId,'Foco importado']);
    await db.execute("UPDATE products SET description='Descripción conservada',marca='Marca original',procedencia='Bolivia' WHERE id=?",[before.id]);
    await api.appendAssistantImport(owner,id,{rows:[incoming]});await complete(id);await patch(id,{settings:{destination:'articles'}});
    const review=await api.readAssistantImport(owner,id);assert.equal(review.duplicateCount,1);assert.equal(review.ready,false);
    await assert.rejects(()=>save(id),status(400));
    await patch(id,{selector:{ids:[incoming.id]},decision:'update',replaceFields:['salePrice','description','brand','origin']});
    assert.equal((await api.readAssistantImport(owner,id)).ready,true);const saved=await save(id);assert.equal(saved.updated,1);
    const [[after]]=await db.query<RowDataPacket[]>('SELECT price,description,marca,procedencia FROM products WHERE business_id=? AND id=?',[businessId,before.id]);
    assert.equal(Number(after.price),0);assert.equal(after.description,'Descripción conservada');assert.equal(after.marca,'Marca original');assert.equal(after.procedencia,'Bolivia');
  });

  await t.test('un producto cambiado o borrado desde la revisión nunca se convierte silenciosamente en un alta',async()=>{
    const id=await begin(),incoming=row('Cable importado',{salePrice:8});
    await api.appendAssistantImport(owner,id,{rows:[incoming]});await complete(id);await patch(id,{settings:{destination:'articles'}});
    await patch(id,{selector:{all:true},decision:'update',replaceFields:['salePrice']});
    const [[old]]=await db.query<RowDataPacket[]>('SELECT id FROM products WHERE business_id=? AND name=?',[businessId,incoming.name]);
    await db.execute('UPDATE products SET price=91 WHERE id=?',[old.id]);
    const current=await api.readAssistantImport(owner,id);assert.equal(current.ready,false);assert.match(current.rows[0].issues.join(' '),/cambió/);
    await assert.rejects(()=>save(id),status(400));
    await patch(id,{selector:{all:true},decision:'update',replaceFields:['salePrice']});
    await db.execute('DELETE FROM products WHERE id=?',[old.id]);
    assert.equal((await api.readAssistantImport(owner,id)).ready,false);
    await assert.rejects(()=>save(id),status(400));assert.equal(await count('products'),1);
  });

  await t.test('los costos de una moneda diferente quedan bloqueados; las reglas no sobrescriben un precio individual',async()=>{
    const id=await begin('catalog'),incoming=row('Lista con moneda',{cost:10,salePrice:null});
    await api.appendAssistantImport(owner,id,{rows:[incoming],currency:'USD'});await complete(id);
    await patch(id,{settings:{supplierName:'Proveedor USD',pricing:{mode:'markup',percent:20,rounding:'cent'}}});
    assert.equal((await api.readAssistantImport(owner,id)).rows[0].salePrice,12);
    await patch(id,{selector:{ids:[incoming.id]},row:{salePrice:19}});
    await patch(id,{settings:{catalogName:'Lista dólar'}});
    assert.equal((await api.readAssistantImport(owner,id)).rows[0].salePrice,19);
    await save(id);
    const second=await begin();await api.appendAssistantImport(owner,second,{rows:[row('Artículo en USD')],currency:'USD'});await complete(second);
    const review=await patch(second,{settings:{destination:'articles'}});assert.equal(review.ready,false);assert.equal(review.targetCurrency,'Bs.');assert.match(review.issues.join(' '),/conversión/);
    await assert.rejects(()=>save(second),status(400));await patch(second,{settings:{currency:'BOB'}});assert.equal((await api.readAssistantImport(owner,second)).ready,true);
  });

  await t.test('Recepción crea un producto y dos lotes recibidos; el PPP usa los dos costos sin reemplazar la portada inicial',async()=>{
    const id=await begin(),jpeg=Buffer.from([255,216,255,224,1]).toString('base64'),otherJpeg=Buffer.from([255,216,255,224,2]).toString('base64');
    const first=row('Lote de plafones',{sku:'LOT-1',quantity:2,cost:10,salePrice:20,photoBase64:jpeg});
    const second=row('Lote de plafones',{sku:'LOT-1',quantity:3,cost:20,salePrice:99,photoBase64:otherJpeg});
    await api.appendAssistantImport(owner,id,{rows:[first,second]});await complete(id);
    let review=await patch(id,{settings:{destination:'reception',supplierName:'Proveedor de lotes',receivedOn:'2026-12-15'}});
    assert.equal(review.ready,false);assert.ok(review.rows[1].issues.some(issue=>issue.includes('repetida')));
    review=await patch(id,{settings:{mergeRepeated:true}});assert.equal(review.ready,true);
    const saved=await save(id);assert.equal(saved.created,1);assert.equal(saved.lots,2);
    const [[product]]=await db.query<RowDataPacket[]>('SELECT id,sale_price,photo,sku FROM recepcion_products WHERE business_id=? AND name=?',[businessId,'Lote de plafones']);
    assert.equal(Number(product.sale_price),20);assert.equal(product.photo.toString('base64'),jpeg);assert.equal(product.sku,'LOT-1');
    const [[totals]]=await db.query<RowDataPacket[]>('SELECT SUM(quantity) AS quantity,SUM(quantity*unit_cost)/SUM(quantity) AS ppp FROM recepcion_lots WHERE business_id=? AND product_id=?',[businessId,product.id]);
    assert.equal(Number(totals.quantity),5);assert.equal(Number(totals.ppp),16);
    const missing=await begin();await api.appendAssistantImport(owner,missing,{rows:[row('Producto sin lote',{quantity:null,cost:null})]});await complete(missing);
    const before=await count('recepcion_products');await patch(missing,{settings:{destination:'reception',supplierName:'Proveedor de lotes'}});
    await assert.rejects(()=>save(missing),status(400));assert.equal(await count('recepcion_products'),before);
  });

  await t.test('las listas y los códigos son independientes de Artículos y de otras empresas',async()=>{
    const id=await begin('catalog');await api.appendAssistantImport(owner,id,{rows:[row('Foco importado',{sku:'LOT-1',cost:4,salePrice:8})]});await complete(id);
    const review=await patch(id,{settings:{supplierName:'Proveedor separado',catalogName:'Lista independiente'}});assert.equal(review.duplicateCount,0);
    const saved=await save(id);assert.equal(saved.created,1);assert.ok(saved.catalogId);
    const secondDraft=await begin('catalog');await api.appendAssistantImport(owner,secondDraft,{rows:[row('Foco importado',{sku:'LOT-1',cost:5,salePrice:10})]});await complete(secondDraft);
    const duplicate=await patch(secondDraft,{settings:{supplierName:'Proveedor separado',catalogName:'Lista independiente'}});assert.equal(duplicate.duplicateCount,1);assert.equal(duplicate.ready,false);
    const foreign=randomUUID();await api.beginAssistantImport(other,{id:foreign,mode:'catalog',sourceName:'Otro.xlsx',currency:'Bs.'});
    await assert.rejects(()=>api.updateAssistantImport(other,foreign,{revision:1,intent:{settings:{catalogId:saved.catalogId}}}),status(404));
  });
});
