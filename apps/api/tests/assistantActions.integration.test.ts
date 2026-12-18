import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';

test('alta conversacional y proveedores: confirmación idempotente, aislamiento, conflictos y PPP intacto', {
  skip:process.env.LUMIS_INTEGRATION_TEST !== '1',timeout:120000,
}, async t => {
  const database='lumis_assistant_actions_test_'+process.pid+'_'+Date.now();
  process.env.DB_HOST='127.0.0.1'; process.env.DB_PORT='3306';process.env.DB_USER='root';process.env.DB_PASSWORD='';process.env.DB_NAME=database;
  process.env.JWT_SECRET='isolated-test-'+randomUUID();process.env.OPENAI_API_KEY='mock-reader-only';
  const mysql=await import('mysql2/promise'), db=await mysql.createConnection({host:'127.0.0.1',user:'root',password:''});
  let server:import('node:http').Server | undefined, pool:import('mysql2/promise').Pool | undefined;
  t.after(async()=>{
    if(server) {server.closeAllConnections();await new Promise<void>(resolve=>server!.close(()=>resolve()));}
    await pool?.end();assert.match(database,/^lumis_assistant_actions_test_\d+_\d+$/);
    await db.query('DROP DATABASE IF EXISTS `'+database+'`');await db.end();
  });
  await (await import('../src/db/migrate')).runMigrations();await db.changeUser({database});
  ({pool}=await import('../src/db/pool'));
  const [business]=await db.execute<ResultSetHeader>("INSERT INTO business(nombre) VALUES ('Prueba aislada')");
  const businessId=business.insertId;
  const [account]=await db.execute<ResultSetHeader>("INSERT INTO users(business_id,name,username,password_hash,role,assistant_beta) VALUES (?,'Admin','local_admin','not-a-password','admin',1)",[businessId]);
  const userId=account.insertId;
  await db.execute("INSERT INTO business_licenses(business_id,plan,status,expires_at) VALUES (?,'plus','active','2099-01-01')",[businessId]);
  await (await import('../src/lib/receptionModule')).resolveReceptionMembership(userId,businessId);
  let calls=0;
  const {createApp}=await import('../src/app');
  server=createApp({receptionSheetReader:async image=>{
    calls++;assert.equal(image.additionalImages?.length,1);
    return {name:'Makawa MK-0070',subtitle:null,description:'600 A',category:null,unit:'Unidad',measurements:[],finishes:[],sizes:[],tones:[],unitCost:30,salePrice:90,quantity:null,supplier:null};
  }}).listen(0,'127.0.0.1');
  await new Promise<void>(resolve=>server!.once('listening',resolve));
  const base='http://127.0.0.1:'+(server.address() as import('node:net').AddressInfo).port;
  const token=(await import('../src/lib/jwt')).signToken(userId);
  const request=async(path:string,body?:unknown,headers:Record<string,string>={})=>{
    const result=await fetch(base+path,{method:body===undefined?'GET':'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});
    return {status:result.status,body:await result.json() as any};
  };
  const scanId=randomUUID(), photo='/9j/2Q==';
  assert.equal((await request('/api/assistant/product-sheet',{scanId,base64:photo,additionalPhotos:[photo]})).status,200);
  assert.equal((await request('/api/assistant/product-sheet',{scanId,base64:photo,additionalPhotos:[photo]})).status,200);assert.equal(calls,1);
  assert.equal((await request('/api/assistant/product-sheet',{scanId,base64:photo,additionalPhotos:[]})).status,409);
  const operationId=randomUUID(), product={operationId,scanId,name:'Portaelectrodo MK-0070',price:95,purchasePrice:30,supplierName:'Limber',code:'MK-0070',brand:'Makawa',photoBase64:photo};
  const preview=await request('/api/assistant/products',{...product,preview:true});assert.equal(preview.body.state,'review');
  assert.equal(Number((await db.query<RowDataPacket[]>('SELECT COUNT(*) AS n FROM products'))[0][0].n),0);
  const saved=await request('/api/assistant/products',product);assert.equal(saved.status,201);assert.equal(saved.body.state,'saved');
  const replay=await request('/api/assistant/products',product);assert.equal(replay.body.product.id,saved.body.product.id);
  assert.equal((await request('/api/assistant/products',{...product,price:100})).status,409);
  assert.equal(Number((await db.query<RowDataPacket[]>('SELECT COUNT(*) AS n FROM products'))[0][0].n),1);
  assert.equal((await request('/api/product-media/articles/'+saved.body.product.id)).status,200);
  assert.equal(saved.body.product.price,95);assert.equal(saved.body.product.stock,0);assert.match(saved.body.product.description,/Costo de compra \(referencia\): 30/);
  const manual={operationId:randomUUID(),name:'Producto escrito en chat',price:0,unit:'kg'};
  const manualResult=await request('/api/assistant/products',manual);
  assert.equal(manualResult.body.state,'saved');assert.equal(manualResult.body.product.price,0);assert.equal(manualResult.body.product.unit,'kg');
  assert.equal((await request('/api/assistant/products',manual)).body.product.id,manualResult.body.product.id);
  const supplierId=randomUUID(),lotId=randomUUID(),productId=randomUUID(),categoryId=randomUUID();
  await db.execute('INSERT INTO recepcion_categories(business_id,id,name) VALUES (?,?,?)',[businessId,categoryId,'Herramientas']);
  await db.execute("INSERT INTO recepcion_products(business_id,id,category_id,name,subtitle,description,finishes,sizes,tones,sale_price,photo,photo_version) VALUES (?,?,?,'Makawa','','','[]','[]','[]',90,?,?)",[businessId,productId,categoryId,Buffer.alloc(0),randomUUID()]);
  const expected={id:supplierId,name:'Original',phone:'70000000',nit:'',address:'',contact:''};
  await db.execute('INSERT INTO recepcion_suppliers(business_id,id,name,phone,nit,address,contact) VALUES (?,?,?,?,?,?,?)',[businessId,...Object.values(expected)]);
  await db.execute('INSERT INTO recepcion_lots(business_id,id,product_id,supplier_id,received_on,quantity,unit_cost) VALUES (?,?,?,?,?,?,?)',[businessId,lotId,productId,supplierId,'2026-12-18',10,30]);
  const readLot=async()=> (await db.query<RowDataPacket[]>('SELECT quantity,unit_cost,product_id,received_on FROM recepcion_lots WHERE business_id=? AND id=?',[businessId,lotId]))[0][0];
  const before=await readLot(), edit={id:randomUUID(),kind:'edit-supplier',expected,supplier:{...expected,name:'Corregido',phone:'70000002'}};
  assert.equal((await request('/api/assistant/tasks/reception-suppliers?query=Makawa%202026-12-18')).body.lots[0].id,lotId);
  const headers={'X-Lumis-Assistant-Task':'edit_supplier','X-Lumis-Operation-Id':edit.id};
  assert.equal((await request('/api/modules/recepcion/catalog/sync',edit,headers)).status,200);
  assert.equal((await request('/api/modules/recepcion/catalog/sync',edit,headers)).status,200);
  assert.equal((await request('/api/modules/recepcion/catalog/sync',{...edit,id:randomUUID()})).status,409);
  const newSupplier={...expected,id:randomUUID(),name:'Nuevo proveedor'};
  const change={id:randomUUID(),kind:'change-lot-supplier',lotId,previousSupplierId:supplierId,supplierId:newSupplier.id,supplier:newSupplier};
  assert.equal((await request('/api/modules/recepcion/catalog/sync',change)).status,200);
  assert.equal((await request('/api/modules/recepcion/catalog/sync',change)).status,200);
  assert.equal((await request('/api/modules/recepcion/catalog/sync',{...change,id:randomUUID()})).status,409);
  assert.deepEqual(await readLot(),before);
  assert.equal((await request('/api/modules/recepcion/catalog/sync',{...edit,id:randomUUID(),expected:{...expected,id:randomUUID()},supplier:{...expected,id:randomUUID()}})).status,400);
  assert.equal((await request('/api/assistant/tasks/reception-suppliers?query=Nuevo')).body.suppliers[0].id,newSupplier.id);
  const [other]=await db.execute<ResultSetHeader>("INSERT INTO business(nombre) VALUES ('Otra empresa')");
  const foreign={...expected,id:randomUUID(),name:'Privado de otra empresa'};
  await db.execute('INSERT INTO recepcion_suppliers(business_id,id,name,phone,nit,address,contact) VALUES (?,?,?,?,?,?,?)',[other.insertId,...Object.values(foreign)]);
  assert.equal((await request('/api/modules/recepcion/catalog/sync',{id:randomUUID(),kind:'edit-supplier',expected:foreign,supplier:{...foreign,name:'Intento ajeno'}})).status,404);
  const [seller]=await db.execute<ResultSetHeader>("INSERT INTO users(business_id,name,username,password_hash,role,assistant_beta) VALUES (?,'Seller','local_seller','not-a-password','seller',1)",[businessId]);
  const sellerToken=(await import('../src/lib/jwt')).signToken(seller.insertId);
  assert.equal((await request('/api/assistant/products',{operationId:randomUUID(),name:'No autorizado',price:2},{Authorization:'Bearer '+sellerToken})).status,403);
  await db.execute('UPDATE users SET assistant_beta=0 WHERE id=?',[userId]);
  assert.equal((await request('/api/modules/recepcion/catalog/sync',{...edit,id:randomUUID()}, {...headers,'X-Lumis-Operation-Id':randomUUID()})).status,403);
});
