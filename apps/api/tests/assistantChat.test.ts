import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assistantChatInput, readAssistantChat, validateAssistantReply } from '../src/lib/assistantChat';
import { inventoryChangesSchema, inventoryIntentSchema } from '../src/lib/assistantInventorySchema';

test('las importaciones del chat usan un borrador propio y solo una herramienta de lectura', async t => {
  const original = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = 'mock-file-import-key';
  t.after(() => { if (original === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = original; });
  const payloads: any[] = [], reads: any[] = [];
  const id = '81f43e16-70c6-42f8-8436-8a58797c6ad1';
  t.mock.method(globalThis, 'fetch', async (_url: string, options: RequestInit) => {
    const payload = JSON.parse(String(options.body)); payloads.push(payload);
    if (payloads.length === 1) return Response.json({ status: 'completed', output: [{ type: 'function_call', name: 'read_import', call_id: 'import_1',
      arguments: JSON.stringify({ query: '', page: 1 }) }] });
    return Response.json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({
      text: 'En Recepción registraremos también los lotes. ¿Cuál es el proveedor?', action: 'none', mode: null, percent: null, exportPdf: false,
      task: null, fileImport: { settings: { destination: 'reception' } },
    }) }] }] });
  });
  const input = assistantChatInput.parse({ turns: [{ role: 'user', text: 'En Recepción, son 10 unidades a 8 Bs' }], attachment: null,
    businessTools: true, fileImports: true, importId: id, memory: { importId: id } });
  const raw = await readAssistantChat(input, true, 'Ana Pérez', { searchArticles: async () => { throw Error('No consultar el inventario para leer el archivo.'); },
    readImport: async (page, query) => { reads.push({ page, query }); return { id, mode: 'purchase', total: 1, ready: false,
      settings: { destination: null }, rows: [{ id, position: 1, name: 'Lámpara', cost: 8, quantity: 10, description: '', candidates: [], expectedVersion: 'PRIVATE_VERSION_SENTINEL' }] } as any; } });
  const reply = validateAssistantReply(raw, true, true, false, false, false, false, true);
  assert.equal(reply.fileImport?.settings?.destination, 'reception');
  assert.deepEqual(reads, [{ page: 1, query: '' }]);
  assert.ok(payloads[0].tools.some((tool: any) => tool.name === 'read_import'));
  assert.ok(payloads[0].tools.every((tool: any) => !/save|update|create|delete/.test(tool.name)));
  assert.ok(payloads[0].text.format.schema.required.includes('fileImport'));
  assert.match(payloads[0].instructions, /proveedor DESPUÉS/);
  assert.match(payloads[0].instructions, /Confirmar guardado/);
  assert.doesNotMatch(JSON.stringify(payloads[1]), /PRIVATE_VERSION_SENTINEL/);
  assert.equal(validateAssistantReply(raw, true, true).fileImport, undefined, 'Las versiones anteriores no reciben una intención nueva.');
  assert.equal(validateAssistantReply(raw, false, true, false, false, false, false, true).fileImport, undefined, 'Un vendedor no puede activar la importación.');
});

test('el contrato del chat habilita tareas concretas y deja catálogos para administradores', () => {
  const envelope = { text: 'Preparando revisión.', action: 'none', mode: null, percent: null, exportPdf: false };
  const task = { kind: 'change_prices', lines: [{ query: null, id: 12, value: 30 }] };
  assert.deepEqual(validateAssistantReply({ ...envelope, task }, true, true).task, task);
  assert.equal(validateAssistantReply({ ...envelope, task }, true).task, undefined);
  assert.equal(validateAssistantReply({ ...envelope, task: { kind: 'compare_catalog' } }, false, true).task, undefined);
  assert.throws(() => validateAssistantReply({ ...envelope, task: { kind: 'add_payment', amount: -2 } }, true, true), /respuesta incompleta/);
  assert.throws(() => validateAssistantReply({ ...envelope, task: { kind: 'run_sql' } }, true, true), /respuesta incompleta/);
});

test('listar todos los artículos admite filtros vacíos sin una respuesta incompleta', () => {
  const reply = validateAssistantReply({ text: 'Estos son tus artículos.', action: 'none', mode: null, percent: null, exportPdf: false,
    task: { kind: 'find_products', query: '  ', target: '', client: '' } }, true, true, true, true, true);
  assert.deepEqual(reply.task, { kind: 'find_products', query: null, target: null, client: null });
  const request = assistantChatInput.safeParse({ turns: [{ role: 'user', text: '220bs' }], attachment: null,
    memory: { lastTask: { kind: 'change_prices', query: 'café arábica', amount: 220 },
      lastResult: { kind: 'find_products', source: 'articles', query: 'café', status: 'found', message: 'Un artículo.',
        products: [{ id: 12, name: 'Café arábica', price: 180 }] } } });
  assert.equal(request.success, true);
});

test('las herramientas de inventario requieren la capacidad nueva y conservan el origen', () => {
  const envelope = { text: 'Revisa el cambio en Recepción.', action: 'none', mode: null, percent: null, exportPdf: false };
  const task = { kind: 'edit_inventory', inventory: { edits: [{ source: 'reception', id: '8ec91df1-d547-4f87-a36c-ac79f49f6579', patch: { salePrice: 220, name: null } }] } };
  assert.equal(validateAssistantReply({ ...envelope, task }, true, true, true, true, true).task, undefined);
  assert.deepEqual(validateAssistantReply({ ...envelope, task }, true, true, true, true, true, true).task, task);
  assert.equal(inventoryIntentSchema.safeParse({ source: 'all', query: '', edits: null }).success, true);
  assert.equal(inventoryIntentSchema.safeParse({ edits: [{ source: 'all', id: '12', patch: { salePrice: 1 } }] }).success, false);
  assert.equal(inventoryIntentSchema.safeParse({ edits: [{ source: 'articles', id: '12', patch: { execute: 'SQL' } }] }).success, false);
  assert.equal(inventoryChangesSchema.safeParse({ operationId: '8ec91df1-d547-4f87-a36c-ac79f49f6579', changes: [
    { source: 'reception', id: '8ec91df1-d547-4f87-a36c-ac79f49f6579', version: 'a'.repeat(64), patch: { coverIndex: 1, useAttachedCover: true } },
  ] }).success, false);
  assert.equal(validateAssistantReply({ ...envelope, task: { kind: 'change_prices', amount: 220 } }, true, true, true, true, true, true).task, undefined);
});

test('el modelo recibe coincidencias separadas por origen y solo consultas permitidas', async t => {
  const original = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = 'mock-inventory-key';
  t.after(() => { if (original === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = original; });
  const payloads: any[] = [], searches: any[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, options: RequestInit) => {
    const payload = JSON.parse(String(options.body)); payloads.push(payload);
    if (payloads.length === 1) return Response.json({ status: 'completed', output: [{ type: 'function_call', name: 'search_products', call_id: 'inventory_1',
      arguments: JSON.stringify({ source: 'all', query: 'café', catalog: '', ids: [], page: 1 }) }] });
    return Response.json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({
      text: 'Hay café en Artículos y Recepción. ¿De qué listado quieres los datos?', action: 'none', mode: null, percent: null, exportPdf: false, task: null,
    }) }] }] });
  });
  const raw = await readAssistantChat(assistantChatInput.parse({ attachment: null, businessTools: true, inventoryTools: true, documentTools: true,
    productSheets: true, selectedInventory: [{ source: 'reception', id: '8ec91df1-d547-4f87-a36c-ac79f49f6579', name: 'Café' }],
    turns: [{ role: 'user', text: 'Quiero buscar café.' }] }), true, 'Augusto', {
    searchArticles: async () => { throw Error('No debe fijar el origen a Artículos.'); },
    searchProducts: async input => {
      searches.push(input);
      const row = { name: 'Café', description: 'Características reales', unit: 'Bolsa', code: '', brand: '', origin: '', salePrice: 180,
        containerId: null, containerName: null, currency: 'Bs.', photoCount: 0, photoVersion: null, version: 'a'.repeat(64) };
      return { products: [{ ...row, source: 'articles', id: '12' }, { ...row, source: 'reception', id: '8ec91df1-d547-4f87-a36c-ac79f49f6579' }],
        groups: [{ source: 'articles', total: 1, available: true }, { source: 'reception', total: 1, available: true }], page: 1, pageSize: 10, more: false };
    },
  });
  assert.equal(payloads[0].tools[0].name, 'search_products');
  assert.equal(payloads[0].tools.length, 1);
  assert.equal(searches[0].source, 'all');
  const observed = JSON.parse(payloads[1].input.at(-1).output);
  assert.deepEqual(observed.products.map((row: any) => row.source), ['articles', 'reception']);
  assert.equal(observed.products[0].version, undefined);
  assert.equal(JSON.parse(payloads[0].input[0].content[1].text).selectedInventory[0].source, 'reception');
  assert.equal(payloads[0].text.format.schema.properties.task.anyOf[1].properties.kind.enum.includes('edit_inventory'), true);
  assert.equal(payloads[0].text.format.schema.properties.task.anyOf[1].properties.kind.enum.includes('change_prices'), false);
  assert.equal(validateAssistantReply(raw, true, true, true, true, false, true).task, undefined);
});

test('el chat consulta artículos reales y conserva la búsqueda dentro de la respuesta estructurada', async t => {
  const original = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = 'mock-assistant-key';
  t.after(() => { if (original === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = original; });
  const payloads: any[] = [], searches: any[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, options: RequestInit) => {
    const payload = JSON.parse(String(options.body));
    payloads.push(payload);
    if (payloads.length === 1) return Response.json({ status: 'completed', output: [{ type: 'function_call', call_id: 'call_articles',
      name: 'search_articles', arguments: JSON.stringify({ query: 'café', ids: [], page: 1 }) }] });
    return Response.json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text',
      text: JSON.stringify({ text: 'Revisa el precio de Café arábica.', action: 'none', mode: null, percent: null, exportPdf: false,
        task: { kind: 'change_prices', lines: [{ query: null, id: 12, value: 220 }] } }) }] }] });
  });
  const raw = await readAssistantChat(assistantChatInput.parse({ attachment: null, businessTools: true, documentTools: true,
    turns: [{ role: 'user', text: '220bs' }, { role: 'assistant', text: '¿El café de especialidad?' }, { role: 'user', text: 'Es café arábica' }] }), true, 'Augusto', {
    searchArticles: async input => {
      searches.push(input);
      return { source: 'articles', total: 1, page: 1, pageSize: 10, products: [{ id: 12, name: 'Café arábica', price: 180,
        unit: 'Bolsa', stock: 5, description: 'Artículo para cotizar', codigoInterno: null, marca: null, procedencia: null }] };
    },
  });
  assert.equal(payloads.length, 2);
  assert.deepEqual(searches, [{ query: 'café', ids: [], page: 1 }]);
  assert.deepEqual(payloads[0].tools.map((tool: any) => tool.name), ['search_articles']);
  assert.equal(payloads[0].parallel_tool_calls, false);
  assert.equal(payloads[0].tools[0].strict, true);
  assert.equal(payloads[1].store, false);
  const observed = JSON.parse(payloads[1].input.at(-1).output);
  assert.equal(payloads[1].input.at(-1).call_id, 'call_articles');
  assert.equal(observed.source, 'articles');
  assert.equal(observed.products[0].name, 'Café arábica');
  assert.equal(observed.products[0].price, 180);
  assert.equal(observed.products[0].stock, undefined);
  assert.deepEqual(validateAssistantReply(raw, true, true, true).task?.lines, [{ query: null, id: 12, value: 220 }]);
});

test('las consultas del modelo están acotadas y no aceptan herramientas de escritura ni otra empresa', async t => {
  const original = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = 'mock-assistant-key';
  t.after(() => { if (original === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = original; });
  let calls = 0, round = 0, name = 'search_articles';
  let args: any = { query: '', ids: [], page: 1, businessId: 99 };
  const payloads: any[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, options: RequestInit) => {
    payloads.push(JSON.parse(String(options.body)));
    return Response.json({ status: 'completed', output: [{ type: 'function_call', name, call_id: 'call_' + ++round, arguments: JSON.stringify(args) }] });
  });
  const input = assistantChatInput.parse({ attachment: null, businessTools: true, turns: [{ role: 'user', text: 'Lista mis artículos' }] });
  const tools = { searchArticles: async () => { calls++; return { source: 'articles' as const, total: 0, page: 1, pageSize: 10, products: [] }; } };
  await assert.rejects(readAssistantChat(input, true, 'Ana', tools), /no pudo responder/);
  assert.equal(calls, 0);
  name = 'update_prices'; args = { query: '', ids: [], page: 1 };
  await assert.rejects(readAssistantChat(input, true, 'Ana', tools), /no pudo responder/);
  assert.equal(calls, 0);
  name = 'search_articles'; payloads.length = 0;
  await assert.rejects(readAssistantChat(input, true, 'Ana', tools), /no pudo responder/);
  assert.equal(calls, 2);
  assert.equal(payloads.length, 3);
  assert.equal(payloads.at(-1).tool_choice, 'none');
});

test('la memoria del chat está acotada y no admite acciones ni adjuntos guardados', () => {
  const base = { attachment: null, turns: [{ role: 'user', text: 'Cambia la cantidad a tres.' }] };
  assert.equal(assistantChatInput.safeParse({ ...base, memory: { summary: 'Cotización para UMSA',
    lastTask: { kind: 'draft_quote', client: 'UMSA', lines: [{ id: 12, query: null, value: 2 }] }, taskStatus: 'review' } }).success, true);
  for (const memory of [{ summary: 'x'.repeat(1801) }, { pendingBusiness: {} }, { photoBase64: 'foto' },
    { lastTask: { kind: 'run_sql' } }, { selectedProducts: Array(17).fill({ id: 1, name: 'Foco' }) }]) {
    assert.equal(assistantChatInput.safeParse({ ...base, memory }).success, false);
  }
});

test('crear y editar documentos requiere la capacidad nueva y permite cancelar la revisión', () => {
  const envelope = { text: 'Revisemos los cambios.', action: 'none', mode: null, percent: null, exportPdf: false };
  const task = { kind: 'edit_quote', reference: 21, document: { notes: '', includeSeal: false,
    items: [{ action: 'update', itemId: 60, name: 'Foco 12 W', quantity: 3, unitPrice: 0, brand: '', origin: 'Bolivia' }] } };
  const request = { turns: [{ role: 'user', text: 'Modifica la cotización 21.' }], attachment: null, businessTools: true, documentTools: true };
  assert.equal(assistantChatInput.safeParse({ ...request, memory: { lastTask: task, taskStatus: 'review' } }).success, true);
  assert.deepEqual(validateAssistantReply({ ...envelope, task }, true, true, true).task, task);
  assert.equal(validateAssistantReply({ ...envelope, task }, true, true).task, undefined);
  assert.equal(validateAssistantReply({ ...envelope, task: { kind: 'draft_quote', document: {} } }, true, true).task, undefined);
  const cancel = validateAssistantReply({ ...envelope, task, cancelTask: true }, true, true, true);
  assert.equal(cancel.cancelTask, true);
  assert.equal(cancel.task, undefined);
  assert.throws(() => validateAssistantReply({ ...envelope, task: { ...task, document: { items: [{ action: 'execute_sql' }] } } }, true, true, true));
});

test('las fichas comerciales están separadas del escaneo y requieren su capacidad', () => {
  const envelope = { text: 'Preparo tu ficha comercial.', action: 'none', mode: null, percent: null, exportPdf: false };
  const task = { kind: 'product_sheet', reference: 11, sheet: { source: 'products', price: 0, includePrice: true, photo: 'attached' } };
  assert.equal(validateAssistantReply({ ...envelope, task }, true, true, true).task, undefined);
  assert.deepEqual(validateAssistantReply({ ...envelope, task }, true, true, true, true).task, task);
  assert.throws(() => validateAssistantReply({ ...envelope, task: { ...task, sheet: { price: -1 } } }, true, true, true, true));
  assert.throws(() => validateAssistantReply({ ...envelope, task: { ...task, sheet: { photoUrl: 'https://externo.test/foto' } } }, true, true, true, true));
  assert.throws(() => validateAssistantReply({ ...envelope, task: { ...task, sheet: { price: 12.123 } } }, true, true, true, true));
});

test('las tareas encadenadas son limitadas, declarativas y requieren capacidades actuales', () => {
  const envelope = { text: 'Primero revisamos la cotización.', action: 'none', mode: null, percent: null, exportPdf: false };
  const nextSteps = [{ from: 'quote', task: { kind: 'convert_quote', document: { paymentMethod: 'efectivo' } } }];
  const raw = { ...envelope, task: { kind: 'draft_quote', client: 'David' }, nextSteps };
  assert.deepEqual(validateAssistantReply(raw, true, true, true, true, true).nextSteps, nextSteps);
  assert.equal(validateAssistantReply(raw, true, true, true, true).task, undefined, 'Una app anterior no ejecuta solo la mitad de la solicitud.');
  assert.equal(validateAssistantReply({ ...raw, cancelTask: true }, true, true, true, true, true).nextSteps, undefined);
  for (const invalid of [Array(4).fill(nextSteps[0]), [{ from: 'quote', task: { kind: 'run_sql' } }],
    [{ from: 'quote', task: { kind: 'convert_quote' }, write: {} }], [{ from: 'quote', task: { kind: 'share_whatsapp' } }]])
    assert.throws(() => validateAssistantReply({ ...raw, nextSteps: invalid }, true, true, true, true, true));
  assert.throws(() => validateAssistantReply({ ...raw, action: 'catalog' }, true, true, true, true, true));
  assert.throws(() => validateAssistantReply({ ...raw, task: { kind: 'find_products' } }, true, true, true, true, true));
  const input = { turns: [{ role: 'user', text: 'Mejor que sean tres, lo demás igual.' }], attachment: null,
    workflows: true, workflowContext: { steps: nextSteps, total: 2, completed: 0, artifacts: {} } };
  assert.equal(assistantChatInput.safeParse(input).success, true);
  assert.equal(assistantChatInput.safeParse({ ...input, workflowContext: { ...input.workflowContext, completed: 2 } }).success, false);
  assert.equal(assistantChatInput.safeParse({ ...input, workflowContext: { ...input.workflowContext, write: {} } }).success, false);
});

test('el chat envía la imagen real y solo el primer nombre de la cuenta al lector', async t => {
  const originalKey = process.env.OPENAI_API_KEY;
  const originalAssistantModel = process.env.OPENAI_ASSISTANT_MODEL;
  const originalScanModel = process.env.OPENAI_SCAN_MODEL;
  process.env.OPENAI_API_KEY = 'mock-assistant-key';
  delete process.env.OPENAI_ASSISTANT_MODEL;
  process.env.OPENAI_SCAN_MODEL = 'gpt-4o-mini';
  t.after(() => {
    if (originalKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = originalKey;
    if (originalAssistantModel === undefined) delete process.env.OPENAI_ASSISTANT_MODEL;
    else process.env.OPENAI_ASSISTANT_MODEL = originalAssistantModel;
    if (originalScanModel === undefined) delete process.env.OPENAI_SCAN_MODEL;
    else process.env.OPENAI_SCAN_MODEL = originalScanModel;
  });
  const photoBase64 = Buffer.from([255, 216, 255, 217]).toString('base64');
  const turns = [{ role: 'user', text: 'Agrega el producto de la foto.' }];
  const input = assistantChatInput.parse({ turns, attachment: 'photo', photoBase64 });
  const payloads: any[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    assert.equal(url, 'https://api.openai.com/v1/responses');
    payloads.push(JSON.parse(String(options.body)));
    return Response.json({ status: 'completed', output: [{ content: [{ type: 'output_text',
      text: JSON.stringify({ text: 'Veo la foto, Ana.', action: 'product', exportPdf: false, mode: null, percent: null }),
    }] }] });
  });

  await readAssistantChat(input, true, 'Ana Pérez');
  const [metadata, label, image] = payloads[0].input[0].content;
  assert.equal(label.text, 'Foto 1');
  assert.deepEqual(JSON.parse(metadata.text), { firstName: 'Ana', turns, attachment: 'photo', photoIncluded: true, photoCount: 1 });
  assert.deepEqual(image, { type: 'input_image', image_url: 'data:image/jpeg;base64,' + photoBase64, detail: 'high' });
  assert.equal(payloads[0].store, false);
  assert.equal(payloads[0].model, 'gpt-6-luna');
  assert.deepEqual(payloads[0].reasoning, { effort: 'none' });

  const link = assistantChatInput.parse({ turns: [{ role: 'user', text: 'https://ejemplo.test/foto.jpg' }], attachment: null });
  process.env.OPENAI_ASSISTANT_MODEL = 'gpt-4o-mini';
  await readAssistantChat(link, true, 'Ana Pérez');
  assert.equal(payloads[1].model, 'gpt-4o-mini');
  assert.equal(payloads[1].input[0].content.length, 1, 'Un enlace pegado nunca se descarga ni se envía como imagen.');
  assert.equal(JSON.parse(payloads[1].input[0].content[0].text).photoIncluded, false);
  assert.throws(() => assistantChatInput.parse({ turns, attachment: 'photo', photoBase64: 'dGV4dG8=' }), /Selecciona una imagen/);
  assert.equal(assistantChatInput.safeParse({ turns, attachment: 'pdf', photoBase64 }).success, false);
  assert.equal(assistantChatInput.safeParse({ turns, attachment: 'photo', photoBase64: 'A'.repeat(666669) }).success, false);
  const memory = { summary: 'El cliente es UMSA.', lastTask: { kind: 'draft_quote' as const, client: 'UMSA' }, taskStatus: 'review' as const };
  await readAssistantChat(assistantChatInput.parse({ turns: [{ role: 'user', text: 'Agrega 3 cajas.' }], attachment: null, memory }), true, 'Ana Pérez');
  assert.deepEqual(JSON.parse(payloads[2].input[0].content[0].text).memory, memory);
  assert.equal(payloads[2].store, false);
  assert.match(payloads[2].instructions, /tarea pasada/);
  await readAssistantChat(assistantChatInput.parse({ turns: [{ role: 'user', text: 'Crea una venta.' }], attachment: null,
    businessTools: true, documentTools: true }), true, 'Ana Pérez');
  assert.equal(payloads[3].max_output_tokens, 3200);
  assert.ok(payloads[3].text.format.schema.required.includes('cancelTask'));
  assert.match(payloads[3].instructions, /change_prices solo cambia el catálogo/);
  assert.match(JSON.parse(payloads[3].input[0].content[0].text).today, /^\d{4}-\d{2}-\d{2}$/);
  await readAssistantChat(assistantChatInput.parse({ turns: [{ role: 'user', text: 'Hagamos su ficha comercial.' }], attachment: null,
    businessTools: true, documentTools: true, productSheets: true, availableSheetPhoto: { source: 'products', id: '11' } }), true, 'Ana Pérez');
  assert.deepEqual(JSON.parse(payloads[4].input[0].content[0].text).availableSheetPhoto, { source: 'products', id: '11' });
  assert.equal(payloads[4].input[0].content.length, 1, 'La foto ya conocida no se reenvía a la IA al pedir una ficha.');
  assert.match(payloads[4].instructions, /product_sheet/);
  await readAssistantChat(assistantChatInput.parse({ turns: [{ role: 'user', text: 'Registra la foto y haz su ficha.' }], attachment: 'photo', photoBase64,
    businessTools: true, documentTools: true, productSheets: true, workflows: true }), true, 'Ana Pérez');
  assert.equal(payloads[5].max_output_tokens, 6500);
  assert.ok(payloads[5].text.format.schema.required.includes('nextSteps'));
  assert.equal(payloads[5].text.format.schema.properties.nextSteps.maxItems, 3);
  assert.match(payloads[5].instructions, /cada uno se prepara con datos actuales/);
});
