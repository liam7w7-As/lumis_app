import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { sampleProductSheet } from './productSheetFixtures';
import { productSheetPath } from '../../apps/mobile/src/lib/assistantProductSheet';

test('la generación de ficha revalida acceso, conserva portada y no guarda ni comparte por su cuenta', async () => {
  class ApiError extends Error { constructor(readonly status: number, message: string, readonly code: string) { super(message); } }
  const calls: string[] = [];
  let prints = 0, checks = 0, stale = false, revoked = false;
  const photo = '/9j/4P/Z';
  const imports: Record<string, unknown> = {
    './api': { ApiError, mediaUrl: (url: unknown) => url, requestOnline: async (path: string, options: any) => {
      calls.push(path);
      assert.equal(options.method, undefined);
      assert.equal(options.body, undefined);
      if (path.includes('/product-sheet?')) {
        checks++;
        if (revoked && checks > 1) throw new ApiError(403, 'Beta desactivada.', 'ASSISTANT_DISABLED');
        return { data: { product: sampleProductSheet.product, version: stale ? 'b'.repeat(64) : sampleProductSheet.version } };
      }
      if (path === '/api/business') return { data: { business: { nombre: 'Demo', logo_url: null } } };
      return { data: { base64: path.includes('?index=1') ? '/9j/4f/Z' : photo, version: sampleProductSheet.product.photoVersion } };
    } },
    './assistantProductSheet': { productSheetPath },
    './docAssets': { loadDocFonts: async () => ({}), loadDocImages: async () => ({}) },
    './documentBusiness': { documentBusiness: (value: unknown) => value },
    './productSheetDocument': { productSheetFileName: () => 'Ficha-Demo.pdf', buildProductSheetHtml: (options: any) => JSON.stringify(options.photos) },
    './pdfFile': { generatePdfFile: async (html: string, fileName: string) => { prints++; return { uri: 'file:///local/ficha.pdf', fileName, base64: html }; } },
  };
  const { outputText } = ts.transpileModule(readFileSync(new URL('../../apps/mobile/src/lib/assistantProductSheetExecution.ts', import.meta.url), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const exports: any = {};
  runInNewContext(outputText, { exports, require: (name: string) => { assert.ok(name in imports, name); return imports[name]; } });
  const signal = new AbortController().signal;
  const result = await exports.createAssistantProductSheet(sampleProductSheet, 'token', signal);
  assert.equal(prints, 1);
  assert.equal(checks, 2);
  assert.deepEqual(JSON.parse(result.pdf.base64), ['data:image/jpeg;base64,' + photo, 'data:image/jpeg;base64,/9j/4f/Z']);
  assert.equal(calls.some(path => path.includes('payments') || path.includes('sync')), false);
  stale = true;
  await assert.rejects(exports.createAssistantProductSheet(sampleProductSheet, 'token', signal), /cambió desde la revisión/);
  assert.equal(prints, 1);
  stale = false; revoked = true; checks = 0;
  await assert.rejects(exports.createAssistantProductSheet(sampleProductSheet, 'token', signal), /Beta desactivada/);
  assert.equal(prints, 1);
  revoked = false;
  await assert.rejects(exports.createAssistantProductSheet({ ...sampleProductSheet, photo: 'attached' }, 'token', signal, 'PHN2Zz4='), /JPEG o PNG/);
  const attached = await exports.createAssistantProductSheet({ ...sampleProductSheet, photo: 'attached' }, 'token', signal, photo);
  assert.deepEqual(JSON.parse(attached.pdf.base64), ['data:image/jpeg;base64,' + photo]);
});
