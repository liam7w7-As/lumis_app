import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeVoice, transcribeVoice, voiceInput, VOICE_MAX_BYTES, type VoiceInput } from '../src/lib/voiceTranscription';

function note(format: 'm4a' | 'webm' = 'm4a'): VoiceInput {
  const bytes = Buffer.alloc(64);
  if (format === 'm4a') { bytes.writeUInt32BE(24, 0); bytes.write('ftyp', 4); bytes.write('M4A ', 8); }
  else bytes.set([0x1a, 0x45, 0xdf, 0xa3]);
  return { source: 'assistant', format, base64: bytes.toString('base64') };
}
test('el dictado acepta solo grabaciones acotadas con formato y base64 válidos', () => {
  assert.equal(decodeVoice(note()).length, 64);
  assert.equal(decodeVoice(note('webm')).length, 64);
  assert.equal(voiceInput.safeParse({ ...note(), source: 'another-tenant', businessId: 99 }).success, false);
  assert.throws(() => decodeVoice({ ...note(), base64: Buffer.alloc(VOICE_MAX_BYTES + 1).toString('base64') }), /supera 1 MB/);
  assert.throws(() => decodeVoice({ ...note(), base64: 'a'.repeat(64) }), /M4A o WebM/);
  assert.throws(() => decodeVoice({ ...note(), base64: note().base64 + '\n' }), /leer la grabación/);
  assert.throws(() => decodeVoice({ ...note('webm'), format: 'm4a' }), /M4A o WebM/);
});

test('el audio se envía por multipart al transcriptor actual y solo devuelve texto para revisar', async t => {
  const oldKey = process.env.OPENAI_API_KEY, oldModel = process.env.OPENAI_TRANSCRIBE_MODEL;
  process.env.OPENAI_API_KEY = 'test-only-voice-key'; delete process.env.OPENAI_TRANSCRIBE_MODEL;
  t.after(() => { if (oldKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = oldKey;
    if (oldModel === undefined) delete process.env.OPENAI_TRANSCRIBE_MODEL; else process.env.OPENAI_TRANSCRIBE_MODEL = oldModel; });
  let count = 0;
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    count++; assert.equal(url, 'https://api.openai.com/v1/audio/transcriptions');
    assert.equal(options.method, 'POST');
    const body = options.body as FormData;
    assert.equal(body.get('model'), 'gpt-transcribe');
    assert.equal(body.get('languages[]'), 'es'); assert.equal(body.has('language'), false);
    const file = body.get('file') as File;
    assert.equal(file.name, 'voz.m4a'); assert.equal(file.type, 'audio/mp4'); assert.equal(file.size, 64);
    assert.equal((options.headers as Record<string,string>)['Content-Type'], undefined);
    return Response.json({ text: '  Busca todos los focos.  ' });
  });
  assert.equal(await transcribeVoice(note()), 'Busca todos los focos.'); assert.equal(count, 1);
});

test('errores del proveedor, silencio y cancelación no inventan una instrucción ni filtran la respuesta interna', async t => {
  const previous = process.env.OPENAI_API_KEY; process.env.OPENAI_API_KEY = 'test-only-voice-key';
  t.after(() => { if (previous === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = previous; });
  let response: Response | null = Response.json({ error: { message: 'private provider detail' } }, { status: 401 });
  t.mock.method(globalThis, 'fetch', async () => { if (!response) throw Error('private network detail'); return response; });
  await assert.rejects(transcribeVoice(note()), error => error instanceof Error && !/private/.test(error.message) && /transcribir/.test(error.message));
  response = Response.json({ text: ' ' });
  await assert.rejects(transcribeVoice(note()), /No se reconoció una frase/);
  response = Response.json({ text: 'x'.repeat(2001) });
  await assert.rejects(transcribeVoice(note()), /demasiado largo/);
  response = null;
  await assert.rejects(transcribeVoice(note()), /Revisa la conexión/);
});
