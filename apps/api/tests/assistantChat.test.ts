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
});
