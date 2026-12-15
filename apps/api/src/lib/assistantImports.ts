import { randomUUID } from 'node:crypto';
import type { PoolConnection, RowDataPacket, ResultSetHeader } from 'mysql2/promise';
import type { AssistantImportDraft, AssistantImportIntent, AssistantImportReview, AssistantImportReviewedRow, AssistantImportRow, ImportReplaceField } from '../contracts/assistantImport';
import { ASSISTANT_IMPORT_ROWS } from '../contracts/assistantImport';
import type { AssistantInventoryProduct } from '../contracts/assistantInventory';
import { calculateCatalogPrice, type CatalogPricingRule } from '../contracts/catalogPricing';
import { pool } from '../db/pool';
import { assertAssistantBeta } from './assistantBeta';
import { assertWritable } from './licenses';
import { ApiError, badRequest, conflict, notFound } from '../middlewares/errorHandler';
import { importAppendInput, importBeginInput, importCompleteInput, importSaveInput, importUpdateInput } from './assistantImportSchema';
import { inventoryProduct, inventoryStatement } from './assistantInventory';
import { authorizeReceptionCatalog, resolveReceptionMembership } from './receptionModule';
import { catalogSkuKey } from './supplierCatalogSchema';
import { decodeImage } from './imageUpload';
import { auditAssistantWrite } from './assistantAudit';

export type ImportActor = { businessId: number; userId: number };
const key = (value: string) => value.trim().normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/\s+/g,' ');
const json = <T>(value: T | string): T => typeof value === 'string' ? JSON.parse(value) as T : value;
const today = () => new Intl.DateTimeFormat('en-CA',{timeZone:'America/La_Paz'}).format(new Date());
const rowKey = (row: AssistantImportRow) => row.sku ? 'sku:'+key(row.sku) : 'name:'+key(row.name)+'|'+key(row.brand)+'|'+key(row.unit);
const defaultFields: ImportReplaceField[] = ['cost','salePrice'];
type MatchedProduct = AssistantInventoryProduct & { archived?: boolean };
const priceFor = (cost:number,rule:CatalogPricingRule) => {
  try{return calculateCatalogPrice(cost,rule);}catch(error){throw badRequest(error instanceof Error?error.message:'Revisa la regla de precios.');}
};
const currencyKey = (currency: string) => {
  const normalized = key(currency).replace(/[.\s]/g, '');
  return ['bs','bob','boliviano','bolivianos'].includes(normalized) ? 'BOB'
    : ['usd','us$','dolar','dolares'].includes(normalized) ? 'USD' : normalized.toUpperCase();
};
async function targetCurrency(connection: PoolConnection, actor: ImportActor, draft: AssistantImportDraft) {
  if (draft.settings.destination === 'supplier_catalog') {
    if (!draft.settings.catalogId) return draft.settings.currency;
    const [[catalog]] = await connection.query<RowDataPacket[]>('SELECT currency FROM supplier_catalogs WHERE business_id=? AND id=?', [actor.businessId, draft.settings.catalogId]);
    if (!catalog) throw notFound('La lista ya no está disponible en tu empresa.');
    return String(catalog.currency);
  }
  const [[business]] = await connection.query<RowDataPacket[]>('SELECT moneda FROM business WHERE id=?', [actor.businessId]);
  if (!business) throw notFound('La empresa ya no está disponible.');
  return String(business.moneda);
}
async function receptionForDraft(actor: ImportActor, id: string) {
  // Resolve the legacy membership before the main transaction locks the Lumis
  // account, and only for a draft that actually targets that module.
  const [[row]] = await pool.query<RowDataPacket[]>('SELECT data FROM assistant_import_drafts WHERE business_id=? AND user_id=? AND id=?', [actor.businessId, actor.userId, id]);
  if (!row || json<AssistantImportDraft>(row.data).settings.destination !== 'reception') return undefined;
  return resolveReceptionMembership(actor.userId, actor.businessId);
}
async function account(connection: PoolConnection, actor: ImportActor, write = false) {
  const user = await assertAssistantBeta(actor.userId,actor.businessId,connection,true);
  if(user.role!=='admin') throw new ApiError(403,'Solo el administrador puede importar productos.');
  if(write) await assertWritable(actor.businessId,actor.userId,connection,true);
}
async function draftFor(connection: PoolConnection, actor: ImportActor, id: string): Promise<AssistantImportDraft> {
  const [[row]]=await connection.query<RowDataPacket[]>('SELECT data,revision FROM assistant_import_drafts WHERE business_id=? AND user_id=? AND id=? FOR UPDATE',[actor.businessId,actor.userId,id]);
  if(!row)throw notFound('Esta lectura no está disponible para tu cuenta.');
  return {...json<AssistantImportDraft>(row.data),revision:Number(row.revision)};
}
async function store(connection: PoolConnection, actor: ImportActor, draft: AssistantImportDraft) {
  draft.revision++;
  await connection.execute('UPDATE assistant_import_drafts SET data=?,revision=? WHERE business_id=? AND user_id=? AND id=?',
    [JSON.stringify(draft),draft.revision,actor.businessId,actor.userId,draft.id]);
}
async function transaction<T>(actor: ImportActor, write: boolean, work:(connection:PoolConnection)=>Promise<T>) {
  const connection=await pool.getConnection();
  try{await connection.beginTransaction();await account(connection,actor,write);const result=await work(connection);await connection.commit();return result;}
  catch(error){await connection.rollback().catch(()=>{});throw error;}finally{connection.release();}
}
function mutable(draft:AssistantImportDraft){if(draft.saved)throw conflict('Esta importación ya se guardó. Abre otra lectura para hacer nuevos cambios.');}
export async function beginAssistantImport(actor:ImportActor,raw:unknown){
  const input=importBeginInput.parse(raw);
  return transaction(actor,true,async connection=>{
    const [[existing]]=await connection.query<RowDataPacket[]>('SELECT data,revision FROM assistant_import_drafts WHERE business_id=? AND user_id=? AND id=? FOR UPDATE',[actor.businessId,actor.userId,input.id]);
    if(existing){const old=json<AssistantImportDraft>(existing.data);if(old.sourceName!==input.sourceName||old.mode!==input.mode)throw conflict('Esta lectura corresponde a otro archivo.');return old;}
    const draft:AssistantImportDraft={...input,revision:1,rows:[],complete:false,partial:false,nextPage:1,saved:null,settings:{destination:input.mode==='catalog'?'supplier_catalog':null,
      supplierName:'',catalogName:input.sourceName.replace(/\.[^.]+$/,'').slice(0,150),catalogId:null,categoryName:'Importados',receivedOn:today(),currency:input.currency,pricing:null,mergeRepeated:false}};
    await connection.execute('INSERT INTO assistant_import_drafts(business_id,user_id,id,data) VALUES (?,?,?,?)',[actor.businessId,actor.userId,draft.id,JSON.stringify(draft)]);
    return draft;
  });
}
export async function appendAssistantImport(actor:ImportActor,id:string,raw:unknown){
  const input=importAppendInput.parse(raw);
  return transaction(actor,true,async connection=>{
    const draft=await draftFor(connection,actor,id);mutable(draft);
    const byId=new Map(draft.rows.map(row=>[row.id,row]));
    if(draft.rows.length+new Set(input.rows.filter(row=>!byId.has(row.id)).map(row=>row.id)).size>ASSISTANT_IMPORT_ROWS)throw badRequest('La lectura admite hasta 2000 productos. Conserva lo leído y usa otro archivo para el resto.');
    for(const {photoBase64,...row} of input.rows){
      if(byId.has(row.id))continue; // Replayed page/chunk never overwrites conversational edits.
      if(photoBase64){const image=decodeImage(photoBase64);if(image.ext!=='jpeg'||image.buffer.length>150000)throw badRequest('La miniatura debe ser JPEG y pesar hasta 150 KB.');
        await connection.execute('INSERT INTO assistant_import_photos(business_id,user_id,import_id,row_id,photo) VALUES (?,?,?,?,?)',[actor.businessId,actor.userId,id,row.id,image.buffer]);}
      const added:AssistantImportRow={...row,position:draft.rows.length+1,...(draft.settings.pricing&&row.cost!==null&&row.salePrice===null?{salePrice:priceFor(row.cost,draft.settings.pricing)}:{}),hasPhoto:!!photoBase64,excluded:false,decision:'ask',replaceFields:defaultFields,matchId:null,expectedVersion:null};
      draft.rows.push(added);byId.set(row.id,added);
    }
    draft.rows.sort((a,b)=>a.position-b.position);
    if(!draft.settings.supplierName&&input.supplierName)draft.settings.supplierName=input.supplierName;
    if(input.currency&&draft.rows.length===input.rows.length)draft.settings.currency=input.currency;
    if(input.receivedOn&&draft.rows.length===input.rows.length)draft.settings.receivedOn=input.receivedOn;
    await store(connection,actor,draft);return {id:draft.id,revision:draft.revision,total:draft.rows.length};
  });
}
export async function completeAssistantImport(actor:ImportActor,id:string,raw:unknown){
  const input=importCompleteInput.parse(raw);
  return transaction(actor,true,async connection=>{const draft=await draftFor(connection,actor,id);mutable(draft);
    draft.nextPage=Math.max(draft.nextPage,input.nextPage);draft.complete=input.complete;draft.partial=input.partial;
    await store(connection,actor,draft);return {id:draft.id,revision:draft.revision,total:draft.rows.length};});
}

async function matches(connection:PoolConnection,actor:ImportActor,draft:AssistantImportDraft,lock=false){
  const source=draft.settings.destination;
  if(!source||!draft.rows.length)return [] as MatchedProduct[];
  if(source==='supplier_catalog'&&!draft.settings.catalogId)return [];
  const codes=[...new Set(draft.rows.filter(row=>row.sku).map(row=>row.sku))];
  const names=[...new Set(draft.rows.filter(row=>row.name).map(row=>row.name))];
  const spec=inventoryStatement(source),params:unknown[]=[actor.businessId];
  const fields=source==='articles'?'i.codigo_interno':source==='reception'?'i.sku':'i.sku';
  const comparisons:string[]=[];
  if(codes.length){comparisons.push(fields+' COLLATE utf8mb4_unicode_ci IN ('+codes.map(()=>'?').join(',')+')');params.push(...codes);}
  if(names.length){comparisons.push('TRIM(i.name) COLLATE utf8mb4_unicode_ci IN ('+names.map(()=>'?').join(',')+')');params.push(...names);}
  if(!comparisons.length)return [];
  let where='i.business_id=? AND ('+comparisons.join(' OR ')+')';
  if(source==='supplier_catalog'){where+=' AND i.catalog_id=?';params.push(draft.settings.catalogId);
    const keys=codes.map(catalogSkuKey).filter((value):value is string=>value!==null);
    where+=keys.length?' AND (i.active=1 OR i.sku_key IN ('+keys.map(()=>'?').join(',')+'))':' AND i.active=1';params.push(...keys);
    if(lock)await connection.query('SELECT id FROM supplier_catalogs WHERE business_id=? AND id=? FOR UPDATE',[actor.businessId,draft.settings.catalogId]);}
  const [rows]=await connection.query<RowDataPacket[]>('SELECT '+spec.fields+(source==='supplier_catalog'?',i.active AS importActive':'')+' FROM '+spec.from+' WHERE '+where+' ORDER BY i.id'+(lock?' FOR UPDATE':''),params);
  const currency = await targetCurrency(connection, actor, draft);
  return rows.map(row=>({...inventoryProduct(source,row,true,currency),...(source==='supplier_catalog'&&!row.importActive?{archived:true}:{})}));
}
function rowCandidates(row:AssistantImportRow,existing:MatchedProduct[]){
  const code=row.sku?existing.filter(item=>item.code&&key(item.code)===key(row.sku)):[];
  if(code.length)return code;
  return existing.filter(item=>key(item.name)===key(row.name)&&(!row.brand||!item.brand||key(row.brand)===key(item.brand))&&(!row.unit||key(row.unit)===key(item.unit)));
}
async function resolveCatalog(connection:PoolConnection,actor:ImportActor,draft:AssistantImportDraft){
  if(draft.settings.destination!=='supplier_catalog')return;
  const params:unknown[]=[actor.businessId];
  let where='c.business_id=?';
  if(draft.settings.catalogId){where+=' AND c.id=?';params.push(draft.settings.catalogId);}
  else {where+=' AND c.name=? AND s.name=?';params.push(draft.settings.catalogName,draft.settings.supplierName);}
  const [rows]=await connection.query<RowDataPacket[]>('SELECT c.id,c.name,s.name AS supplierName FROM supplier_catalogs c JOIN supplier_catalog_suppliers s ON s.business_id=c.business_id AND s.id=c.supplier_id WHERE '+where,params);
  if(draft.settings.catalogId&&!rows.length)throw notFound('La lista no está disponible en tu empresa.');
  if(rows.length===1){draft.settings.catalogId=rows[0].id;draft.settings.catalogName=rows[0].name;draft.settings.supplierName=rows[0].supplierName;}
  if(rows.length>1)throw badRequest('Hay varias listas con ese nombre. Indica el identificador de la lista que quieres actualizar.');
}
function reviewRows(draft:AssistantImportDraft,existing:MatchedProduct[]){
  const seen=new Map<string,string>();
  return draft.rows.map((row):AssistantImportReviewedRow=>{
    const candidates=rowCandidates(row,existing),repeatedWith=seen.get(rowKey(row))??null,issues:string[]=[];
    if(!row.excluded){
      if(!row.name)issues.push('Falta el nombre.');
      if(draft.settings.destination==='articles'&&row.name.length>150)issues.push('El nombre supera 150 caracteres.');
      if(draft.settings.destination==='reception'&&row.name.length>120)issues.push('El nombre de Recepción supera 120 caracteres.');
      if(draft.settings.destination==='articles'&&row.sku.length>50)issues.push('El código de Artículos admite hasta 50 caracteres.');
      if(draft.settings.destination==='articles'&&row.salePrice===null&&!(candidates.length&&row.decision!=='new'))issues.push('Falta el precio de venta o una regla de precios.');
      if(draft.settings.destination==='reception'){
        if(row.quantity===null||row.quantity<=0)issues.push('Falta una cantidad mayor que cero para el lote.');
        if(row.cost===null)issues.push('Falta el costo unitario del lote.');
      }
      if(candidates.length&&row.decision==='ask')issues.push('Producto repetido: elige conservar, actualizar campos o crear una variante.');
      if(candidates.length>1&&!row.matchId&&row.decision!=='new')issues.push('Elige cuál producto existente corresponde a esta fila.');
      if(row.decision==='new'&&row.sku&&candidates.some(item=>key(item.code)===key(row.sku)))issues.push('Para una variante nueva usa otro código/SKU.');
      if(candidates.some(item=>item.archived)&&row.decision!=='keep')issues.push('Este código pertenece a un producto archivado de esta lista. Puedes conservarlo archivado, reactivarlo desde Mi catálogo o usar otro código para una variante.');
      if(row.decision==='update'&&candidates.length&&!row.expectedVersion)issues.push('Vuelve a revisar los datos actuales antes de actualizar.');
      if(row.matchId && !candidates.some(item=>item.id===row.matchId))issues.push('El producto elegido ya no coincide o dejó de existir. Revisa esta fila y decide nuevamente.');
      if(row.expectedVersion && row.matchId && candidates.some(item=>item.id===row.matchId&&item.version!==row.expectedVersion))issues.push('El producto elegido cambió desde la revisión. Revisa sus datos y confirma nuevamente qué conservar.');
      if(repeatedWith&&!draft.settings.mergeRepeated)issues.push('Esta fila está repetida dentro del archivo. Decide cuál conservar o pide unir los repetidos.');
      if(!seen.has(rowKey(row)))seen.set(rowKey(row),row.id);
    }
    return {...row,candidates,repeatedWith,issues};
  });
}
function review(draft:AssistantImportDraft,rows:AssistantImportReviewedRow[],page=1,query='',currency=draft.settings.currency):AssistantImportReview{
  const issues:string[]=[];
  if(!draft.complete)issues.push('La lectura todavía no ha terminado. Puedes continuar o terminar expresamente con lo leído.');
  if(!draft.settings.destination)issues.push('Elige el destino: Mi catálogo, Artículos o Recepción.');
  if((draft.settings.destination==='supplier_catalog'||draft.settings.destination==='reception')&&!draft.settings.supplierName)issues.push('Falta el proveedor.');
  if(draft.settings.destination==='supplier_catalog'&&!draft.settings.catalogName)issues.push('Falta el nombre de la lista.');
  if(draft.settings.destination==='reception'&&!draft.settings.categoryName)issues.push('Falta la categoría para los productos de Recepción.');
  if(draft.settings.destination && currencyKey(currency)!==currencyKey(draft.settings.currency))issues.push('El archivo está en '+draft.settings.currency+' y el destino usa '+currency+'. Ajusta los importes y confirma la moneda antes de guardar; no se aplica conversión automática.');
  const included=rows.filter(row=>!row.excluded),pending=included.filter(row=>row.issues.length).length;
  if(!included.length)issues.push('No hay productos seleccionados para guardar.');
  const filtered=query?rows.filter(row=>key(row.name+' '+row.sku).includes(key(query))):rows;
  const {rows:_rows,...data}=draft;
  return {...data,rows:filtered.slice((page-1)*20,page*20),total:rows.length,included:included.length,duplicateCount:included.filter(row=>row.candidates.length||row.repeatedWith).length,
    photos:included.filter(row=>row.hasPhoto).length,pending,issues,ready:!issues.length&&!pending,page,pageSize:20,targetCurrency:currency};
}
export async function readAssistantImport(actor:ImportActor,id:string,page=1,query=''){
  const membership=await receptionForDraft(actor,id);
  return transaction(actor,false,async connection=>{const draft=await draftFor(connection,actor,id);
    if(draft.settings.destination==='reception'){
      if(!membership)throw new ApiError(403,'No tienes acceso a Recepción.');
      await authorizeReceptionCatalog(connection,actor.userId,actor.businessId,membership.member.id);
    }
    await resolveCatalog(connection,actor,draft);return review(draft,reviewRows(draft,await matches(connection,actor,draft)),page,query,await targetCurrency(connection,actor,draft));});
}
export async function updateAssistantImport(actor:ImportActor,id:string,raw:unknown){
  const input=importUpdateInput.parse(raw);
  return transaction(actor,true,async connection=>{const draft=await draftFor(connection,actor,id);mutable(draft);
    if(draft.revision!==input.revision)throw conflict('La lectura cambió. Vuelve a consultar antes de aplicar esta instrucción.');
    const intent=input.intent;
    if(intent.settings){
      const changedTarget=!!intent.settings.destination&&intent.settings.destination!==draft.settings.destination
        || !!intent.settings.catalogId&&intent.settings.catalogId!==draft.settings.catalogId
        || !!intent.settings.catalogName&&intent.settings.catalogName!==draft.settings.catalogName
        || !!intent.settings.supplierName&&intent.settings.supplierName!==draft.settings.supplierName;
      if(changedTarget)for(const row of draft.rows){row.matchId=null;row.expectedVersion=null;row.decision='ask';}
      if(changedTarget&&!intent.settings.catalogId)draft.settings.catalogId=null;
      for(const [field,value] of Object.entries(intent.settings))if(value!==null&&value!==undefined)(draft.settings as unknown as Record<string,unknown>)[field]=value;
    }
    await resolveCatalog(connection,actor,draft);
    const selector=intent.selector;
    const selecting=!!selector?.all||!!selector?.ids?.length||!!selector?.query;
    const changesRows=!!intent.row&&Object.values(intent.row).some(value=>value!==null&&value!==undefined)||!!intent.decision||!!intent.replaceFields?.length||!!intent.matchId;
    if(changesRows&&!selecting)throw badRequest('Indica qué filas quieres cambiar, o pide expresamente aplicarlo a todas.');
    const selectedRows=draft.rows.filter(row=>selector?.all||selector?.ids?.includes(row.id)||!!selector?.query&&key(row.name+' '+row.sku).includes(key(selector.query)));
    if(changesRows&&!selectedRows.length)throw badRequest('No se encontraron filas para esa instrucción. Revisa el nombre o el número del producto.');
    for(const row of selectedRows)if(intent.row)for(const [field,value] of Object.entries(intent.row))if(value!==null&&value!==undefined)(row as unknown as Record<string,unknown>)[field]=value;
    const existing=await matches(connection,actor,draft);
    for(const row of selectedRows){
      if(intent.decision){
        const candidates=rowCandidates(row,existing),chosen=intent.matchId?candidates.find(item=>item.id===intent.matchId):candidates.length===1?candidates[0]:undefined;
        if(intent.matchId&&!chosen)throw badRequest('El producto elegido no corresponde a esta fila ni a este destino.');
        row.decision=intent.decision;row.replaceFields=intent.replaceFields??defaultFields;
        row.matchId=intent.decision==='new'||intent.decision==='ask'?null:chosen?.id??null;
        row.expectedVersion=row.matchId?chosen?.version??null:null;
      }
      else if(intent.replaceFields)row.replaceFields=intent.replaceFields;
    }
    if(draft.settings.pricing)for(const row of draft.rows){
      const applyRule=!!intent.settings?.pricing||selectedRows.includes(row)&&intent.row?.cost!=null&&intent.row?.salePrice==null;
      if(applyRule&&row.cost!==null)row.salePrice=priceFor(row.cost,draft.settings.pricing);
    }
    if(intent.finishPartial){draft.complete=true;draft.partial=true;}
    await store(connection,actor,draft);return review(draft,reviewRows(draft,existing),1,'',await targetCurrency(connection,actor,draft));
  });
}

async function supplier(connection:PoolConnection,actor:ImportActor,name:string,receipt:boolean){
  const table=receipt?'recepcion_suppliers':'supplier_catalog_suppliers';
  const [rows]=await connection.query<RowDataPacket[]>('SELECT id FROM '+table+' WHERE business_id=? AND name=? FOR UPDATE',[actor.businessId,name]);
  if(rows.length>1)throw badRequest('Hay proveedores repetidos con ese nombre. Distingue el proveedor antes de guardar.');
  if(rows.length)return String(rows[0].id);
  const id=randomUUID();
  if(receipt)await connection.execute("INSERT INTO recepcion_suppliers(business_id,id,name,phone,nit,address,contact) VALUES (?,?,?,'','','','')",[actor.businessId,id,name]);
  else await connection.execute("INSERT INTO supplier_catalog_suppliers(business_id,id,name,contact,phone,email,notes) VALUES (?,?,?,'','','','')",[actor.businessId,id,name]);
  return id;
}
async function photo(connection:PoolConnection,actor:ImportActor,importId:string,rowId:string){
  const [[row]]=await connection.query<RowDataPacket[]>('SELECT photo FROM assistant_import_photos WHERE business_id=? AND user_id=? AND import_id=? AND row_id=?',[actor.businessId,actor.userId,importId,rowId]);
  return row?.photo as Buffer|undefined;
}
export async function saveAssistantImport(actor:ImportActor,id:string,raw:unknown){
  const input=importSaveInput.parse(raw),membership=await receptionForDraft(actor,id);
  return transaction(actor,true,async connection=>{const draft=await draftFor(connection,actor,id);
    if(draft.saved){if(draft.saved.operationId!==input.operationId)throw conflict('La lectura ya fue guardada con otra confirmación.');return draft.saved;}
    if(draft.revision!==input.revision)throw conflict('El archivo o sus decisiones cambiaron. Revisa nuevamente antes de confirmar.');
    if(draft.settings.destination==='reception'){if(!membership)throw conflict('El destino cambió. Revisa nuevamente antes de guardar.');const access=await authorizeReceptionCatalog(connection,actor.userId,actor.businessId,membership.member.id);if(access.role!=='admin')throw new ApiError(403,'Tu acceso no permite registrar lotes.');}
    const [[receipt]]=await connection.query<RowDataPacket[]>('SELECT operation_id FROM assistant_business_audit WHERE business_id=? AND user_id=? AND operation_id=? FOR UPDATE',[actor.businessId,actor.userId,input.operationId]);
    if(receipt)throw conflict('Esta confirmación ya corresponde a otra tarea. Revisa la importación antes de guardar.');
    await resolveCatalog(connection,actor,draft);
    const existing=await matches(connection,actor,draft,true),rows=reviewRows(draft,existing),checked=review(draft,rows,1,'',await targetCurrency(connection,actor,draft));
    if(!checked.ready)throw badRequest([...checked.issues,...rows.flatMap(row=>row.issues).slice(0,4)].join(' '));
    const target=draft.settings.destination!;let supplierId:string|null=null,categoryId:string|null=null,catalogId=draft.settings.catalogId;
    if(target==='supplier_catalog'){
      supplierId=await supplier(connection,actor,draft.settings.supplierName,false);
      if(!catalogId){catalogId=randomUUID();await connection.execute("INSERT INTO supplier_catalogs(business_id,id,supplier_id,name,currency,source,source_name) VALUES (?,?,?,?,?,'manual',?)",[actor.businessId,catalogId,supplierId,draft.settings.catalogName,draft.settings.currency,draft.sourceName]);}
    }
    if(target==='reception'){
      supplierId=await supplier(connection,actor,draft.settings.supplierName,true);
      const [[category]]=await connection.query<RowDataPacket[]>('SELECT id FROM recepcion_categories WHERE business_id=? AND name=? ORDER BY id LIMIT 1 FOR UPDATE',[actor.businessId,draft.settings.categoryName]);
      categoryId=category?.id??randomUUID();if(!category)await connection.execute('INSERT INTO recepcion_categories(business_id,id,name) VALUES (?,?,?)',[actor.businessId,categoryId,draft.settings.categoryName]);
    }
    const result={operationId:input.operationId,created:0,updated:0,kept:0,lots:0,catalogId:target==='supplier_catalog'?catalogId:null};
    const mapped=new Map<string,string>();
    for(const row of rows.filter(item=>!item.excluded)){
      const previous=row.matchId?row.candidates.find(item=>item.id===row.matchId):row.candidates.length===1?row.candidates[0]:undefined;
      let productId=mapped.get(rowKey(row));
      const reused=!!productId&&draft.settings.mergeRepeated;
      if(reused){result.kept++;if(target!=='reception')continue;}
      else if(previous&&row.decision!=='new'){
        productId=previous.id;
        if(row.decision==='update'){
          if(row.expectedVersion!==previous.version)throw conflict('«'+row.name+'» cambió desde la revisión. Consulta otra vez sus datos.');
          const sets:string[]=[],values:unknown[]=[];
          const columns:Record<string,string>={name:'name',sku:target==='articles'?'codigo_interno':'sku',description:'description',unit:'unit',brand:target==='articles'?'marca':'brand',origin:target==='articles'?'procedencia':'origin',cost:'supplier_price',salePrice:target==='articles'?'price':'sale_price'};
          for(const field of row.replaceFields){const value=row[field as keyof AssistantImportRow];if(field==='photo'||field==='cost'&&target!=='supplier_catalog'||value===null||value===undefined||value==='')continue;
            sets.push(columns[field]+'=?');values.push(value);if(target==='supplier_catalog'&&field==='sku'){sets.push('sku_key=?');values.push(catalogSkuKey(row.sku));}}
          if(target==='supplier_catalog'&&row.replaceFields.includes('salePrice')&&row.salePrice!==null)sets.push('pricing_rule=NULL');
          if(sets.length)await connection.query('UPDATE '+(target==='articles'?'products':target==='reception'?'recepcion_products':'supplier_catalog_items')+' SET '+sets.join(',')+' WHERE business_id=? AND id=?',[...values,actor.businessId,productId]);
          result.updated++;
        }else result.kept++;
      }else{
        if(target==='articles'){
          const [inserted]=await connection.execute<ResultSetHeader>('INSERT INTO products(business_id,user_id,name,description,price,stock,unit,codigo_interno,marca,procedencia) VALUES (?,?,?,?,?,0,?,?,?,?)',
            [actor.businessId,actor.userId,row.name,row.description||null,row.salePrice!,row.unit||'Unidad',row.sku||null,row.brand||null,row.origin||null]);productId=String(inserted.insertId);
        }else if(target==='supplier_catalog'){
          productId=randomUUID();await connection.execute('INSERT INTO supplier_catalog_items(business_id,id,catalog_id,sku,sku_key,name,description,unit,brand,origin,supplier_price,sale_price,pricing_rule) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
            [actor.businessId,productId,catalogId,row.sku,catalogSkuKey(row.sku),row.name,row.description,row.unit||'Unidad',row.brand,row.origin,row.cost,row.salePrice,draft.settings.pricing&&row.cost!==null&&row.salePrice===priceFor(row.cost,draft.settings.pricing)?JSON.stringify(draft.settings.pricing):null]);
        }else{
          productId=randomUUID();await connection.execute("INSERT INTO recepcion_products(business_id,id,category_id,name,subtitle,description,unit,measurements,finishes,sizes,tones,sale_price,photo,photo_version,additional_photos,sku,brand,origin) VALUES (?,?,?,?,'',?,?,'[]','[]','[]','[]',?,?,?,'[]',?,?,?)",
            [actor.businessId,productId,categoryId,row.name,row.description,row.unit||'Unidad',row.salePrice??0,Buffer.alloc(0),input.operationId,row.sku,row.brand,row.origin]);
        }
        result.created++;
      }
      if(!productId)throw conflict('No se pudo resolver el producto de esta fila. Revisa nuevamente la importación.');
      mapped.set(rowKey(row),productId);
      if(!reused&&row.hasPhoto&&(!previous||row.decision==='new'||row.decision==='update'&&row.replaceFields.includes('photo'))){
        const image=await photo(connection,actor,id,row.id);if(!image)throw badRequest('No se encontró la imagen extraída. Revisa esa fila antes de guardar.');
        if(target==='reception')await connection.execute('UPDATE recepcion_products SET photo=?,photo_version=? WHERE business_id=? AND id=?',[image,input.operationId,actor.businessId,productId]);
        else await connection.execute('INSERT INTO product_media(business_id,source,product_id,version,photo) VALUES (?,?,?,?,?) ON DUPLICATE KEY UPDATE version=VALUES(version),photo=VALUES(photo)',[actor.businessId,target,productId,input.operationId,image]);
      }
      if(target==='reception'){
        await connection.execute('INSERT INTO recepcion_lots(business_id,id,product_id,supplier_id,received_on,quantity,unit_cost,unit) VALUES (?,?,?,?,?,?,?,?)',
          [actor.businessId,randomUUID(),productId,supplierId,draft.settings.receivedOn,row.quantity,row.cost,row.unit||'Unidad']);result.lots++;
      }
    }
    if(target==='supplier_catalog')await connection.execute('UPDATE supplier_catalogs SET version=version+1 WHERE business_id=? AND id=?',[actor.businessId,catalogId]);
    draft.saved=result;await store(connection,actor,draft);
    await auditAssistantWrite(connection,actor,input.operationId,'import_products',{importId:id,...result});return result;
  });
}
export async function importPhoto(actor:ImportActor,id:string,rowId:string){return transaction(actor,false,async connection=>{await draftFor(connection,actor,id);const image=await photo(connection,actor,id,rowId);if(!image)throw notFound('Esta fila no tiene imagen extraída.');return image;});}
