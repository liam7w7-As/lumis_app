import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createHash } from 'node:crypto';
import ts from 'typescript';

const jpeg = '/9j/2Q==';
function mediaHarness() {
  const files = new Map<string, Uint8Array>(), deleted: string[] = [], pickerOptions: any[] = [], imageOptions: any[] = [];
  const source = 'content://documents/catalog.pdf';
  files.set(source, Uint8Array.from(Buffer.from('%PDF-1.7\nA local PDF')));
  let serial = 0, cameraRequests = 0, cameraGranted = true, releaseCount = 0;
  let asset = { name: 'Proveedor.pdf', uri: source, mimeType: 'application/pdf', size: files.get(source)!.length };
  let images: any[] = [{ uri: 'content://photos/original.jpg', fileName: 'Lista proveedor.png', width: 6000, height: 9000, fileSize: 1000 }];
  let afterSave: (() => void) | null = null;
  const location = (segments: any[]) => segments.map((segment, index) => {
    const value = typeof segment === 'string' ? segment : segment.uri;
    return index === 0 ? value.replace(/\/$/, '') : value.replace(/^\/+|\/+$/g, '');
  }).join('/');
  class Directory {
    readonly uri: string;
    constructor(...parts: any[]) { this.uri = location(parts); }
    create() {}
  }
  class File {
    readonly uri: string;
    constructor(...parts: any[]) { this.uri = location(parts); }
    get exists() { return files.has(this.uri); }
    get size() { return files.get(this.uri)?.length ?? 0; }
    create() { if (files.has(this.uri)) throw Error('exists'); files.set(this.uri, new Uint8Array()); }
    delete() { deleted.push(this.uri); files.delete(this.uri); }
    write(value: string, options: any) { assert.equal(options.encoding, 'base64'); files.set(this.uri, Uint8Array.from(Buffer.from(value, 'base64'))); }
    async base64() { return Buffer.from(files.get(this.uri)!).toString('base64'); }
    get md5() { return createHash('md5').update(files.get(this.uri)!).digest('hex'); }
    async copy(destination: File) { files.set(destination.uri, new Uint8Array(files.get(this.uri)!)); }
    open(mode: string) {
      if (this.uri.startsWith('content://')) throw Error('Bad file descriptor');
      let position = 0;
      return { readBytes: (size: number) => { assert.equal(mode, 'r'); const bytes = files.get(this.uri)!.subarray(position, position + size); position += bytes.length; return bytes; },
        writeBytes: (bytes: Uint8Array) => { assert.equal(mode, 'w'); const previous = files.get(this.uri)!; const next = new Uint8Array(previous.length + bytes.length); next.set(previous); next.set(bytes, previous.length); files.set(this.uri, next); }, close() {} };
    }
  }
  const modules: Record<string, any> = {
    'react-native': { Platform: { OS: 'android' } },
    'expo-file-system': { File, Directory, FileMode: { ReadOnly: 'r', WriteOnly: 'w' }, Paths: { document: { uri: 'file:///private/document' }, cache: { uri: 'file:///private/cache' } } },
    'expo-document-picker': { getDocumentAsync: async (options: any) => { pickerOptions.push(options); return { canceled: false, assets: [asset] }; } },
    'expo-image-picker': {
      requestCameraPermissionsAsync: async () => { cameraRequests++; return { granted: cameraGranted }; },
      requestMediaLibraryPermissionsAsync: () => { throw Error('No broad permission'); },
      launchCameraAsync: async (options: any) => { imageOptions.push(options); return { canceled: false, assets: images }; },
      launchImageLibraryAsync: async (options: any) => { imageOptions.push(options); return { canceled: false, assets: images }; },
    },
    'expo-image-manipulator': { SaveFormat: { JPEG: 'jpeg' }, ImageManipulator: { manipulate() {
      let width = 0, height = 0;
      return { reset() { return this; }, resize(value: any) { width = value.width; height = value.height; return this; }, release() { releaseCount++; },
        async renderAsync() { return { release() { releaseCount++; }, async saveAsync(options: any) {
          assert.equal(options.format, 'jpeg'); assert.equal(options.base64, true);
          const uri = 'file:///private/cache/rendered-' + ++serial + '.jpg'; files.set(uri, Uint8Array.from(Buffer.from(jpeg, 'base64')));
          afterSave?.(); return { uri, base64: jpeg, width, height };
        } }; } };
    } } },
    'expo-crypto': { randomUUID: () => '00000000-0000-4000-8000-' + String(++serial).padStart(12, '0'), CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
      digestStringAsync: async (_algorithm: string, value: string) => createHash('sha256').update(value).digest('hex') },
  };
  const code = ts.transpileModule(readFileSync(new URL('../../apps/mobile/src/supplierCatalog/scan/media.ts', import.meta.url), 'utf8'),
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  const exports: any = {};
  runInNewContext(code, { exports, Error, setTimeout, require: (name: string) => { assert.ok(name in modules, name); return modules[name]; } });
  return { api: exports, files, deleted, source, pickerOptions, imageOptions, cameraRequests: () => cameraRequests, releases: () => releaseCount,
    asset(value: any) { asset = { ...asset, ...value }; }, images(value: any[]) { images = value; }, afterSave(fn: () => void) { afterSave = fn; }, camera(granted: boolean) { cameraGranted = granted; } };
}

test('PDF seleccionado por content URI se copia en privado, se acota y conserva el original', async () => {
  const test = mediaHarness(); const pdf = await test.api.selectCatalogPdf();
  assert.equal(test.pickerOptions[0].copyToCacheDirectory, true);
  assert.match(pdf.uri, /^file:\/\/\/private\/document\/supplier-catalog-media\/[\da-f-]+\.pdf$/);
  assert.deepEqual(test.files.get(pdf.uri), test.files.get(test.source));
  assert.equal(pdf.name, 'Proveedor.pdf'); assert.equal(pdf.fingerprint.length, 64);
  test.api.removeCatalogMedia(pdf.uri); assert.equal(test.files.has(pdf.uri), false); assert.equal(test.files.has(test.source), true);
});

test('PDF corrupto, tamaño excedido y cancelación no dejan copias parciales', async () => {
  const corrupt = mediaHarness(); corrupt.files.set(corrupt.source, Uint8Array.from(Buffer.from('not a pdf')));
  await assert.rejects(corrupt.api.selectCatalogPdf(), /PDF válido/);
  assert.equal([...corrupt.files.keys()].filter(uri => uri.includes('supplier-catalog-media')).length, 0);
  const large = mediaHarness(); large.asset({ size: 100_000_001 }); await assert.rejects(large.api.selectCatalogPdf(), /100 MB/);
  const aborted = mediaHarness(), controller = new AbortController(); controller.abort();
  await assert.rejects(aborted.api.selectCatalogPdf(controller.signal), { name: 'AbortError' });
  assert.equal(aborted.pickerOptions.length, 0);
});

test('solo se borran UUID propios; persistir páginas rechaza datos inválidos y conserva JPEG', async () => {
  const test = mediaHarness(); const uri = await test.api.persistCatalogPage(jpeg);
  assert.equal(test.api.validCatalogJpeg(jpeg), true); assert.equal(test.files.get(uri)?.length, 4);
  for (const other of [test.source, 'file:///private/document/otro.pdf', uri + '/..', uri.replace(/[^/]+$/, '../otro.pdf'), uri.replace(/[^/]+$/, '%2e%2e%2fotro.pdf')]) test.api.removeCatalogMedia(other);
  assert.deepEqual(test.deleted, []);
  await assert.rejects(test.api.persistCatalogPage('data:image/jpeg;base64,' + jpeg), /JPEG/);
  await assert.rejects(test.api.persistCatalogPage('/9j/' + 'A'.repeat(2_666_668)), /2 MB/);
  test.api.removeCatalogMedia(uri); assert.deepEqual(test.deleted, [uri]);
});

test('galería múltiple no solicita permisos amplios, optimiza y guarda nombres/fingerprints sin rutas internas', async () => {
  const test = mediaHarness(); const selected = await test.api.selectCatalogImages('library');
  assert.equal(test.cameraRequests(), 0); assert.equal(test.imageOptions[0].allowsMultipleSelection, true); assert.equal(test.imageOptions[0].selectionLimit, 50);
  assert.equal(selected.length, 1); assert.ok(selected[0].width <= 1800 && selected[0].height <= 2600);
  assert.equal(selected[0].name, 'Lista proveedor.jpg'); assert.equal(selected[0].fingerprint, createHash('sha256').update(jpeg).digest('hex'));
  assert.ok(test.releases() >= 2); assert.equal(test.files.has(selected[0].uri), true);
  const again = await test.api.selectCatalogImages('library'); assert.equal(again[0].fingerprint, selected[0].fingerprint);
});

test('cámara exige solo su permiso y abortar durante la optimización limpia su lote de imágenes', async () => {
  const denied = mediaHarness(); denied.camera(false); await assert.rejects(denied.api.selectCatalogImages('camera'), /cámara/);
  assert.equal(denied.cameraRequests(), 1); assert.equal(denied.imageOptions.length, 0);
  const test = mediaHarness(), controller = new AbortController();
  test.images([{ uri: 'content://one', width: 100, height: 100 }, { uri: 'content://two', width: 100, height: 100 }]);
  let saved = 0; test.afterSave(() => { if (++saved === 2) controller.abort(); });
  await assert.rejects(test.api.selectCatalogImages('library', controller.signal), { name: 'AbortError' });
  assert.equal([...test.files.keys()].filter(uri => uri.includes('supplier-catalog-media')).length, 0);
});
