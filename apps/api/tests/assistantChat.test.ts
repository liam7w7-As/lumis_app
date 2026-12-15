import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assistantChatInput, readAssistantChat, validateAssistantReply } from '../src/lib/assistantChat';

test('el contrato del chat habilita tareas concretas y deja catálogos para administradores', () => {
  const envelope = { text: 'Preparando revisión.', action: 'none', mode: null, percent: null, exportPdf: false };
  const task = { kind: 'change_prices', lines: [{ query: null, id: 12, value: 30 }] };
  assert.deepEqual(validateAssistantReply({ ...envelope, task }, true, true).task, task);
  assert.equal(validateAssistantReply({ ...envelope, task }, true).task, undefined);
  assert.equal(validateAssistantReply({ ...envelope, task: { kind: 'compare_catalog' } }, false, true).task, undefined);
  assert.throws(() => validateAssistantReply({ ...envelope, task: { kind: 'add_payment', amount: -2 } }, true, true), /respuesta incompleta/);
  assert.throws(() => validateAssistantReply({ ...envelope, task: { kind: 'run_sql' } }, true, true), /respuesta incompleta/);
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
  const [metadata, image] = payloads[0].input[0].content;
  assert.deepEqual(JSON.parse(metadata.text), { firstName: 'Ana', turns, attachment: 'photo', photoIncluded: true });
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
