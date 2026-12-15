import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import * as model from '../../apps/mobile/src/supplierCatalog/export/model';
import { buildSupplierCatalogExportHtml } from '../../apps/mobile/src/supplierCatalog/export/html';
import { documentBusiness } from '../../apps/mobile/src/lib/documentBusiness';
import { loadCatalogExportPhotos } from '../../apps/mobile/src/supplierCatalog/export/photos';

const settle = () => new Promise(resolve => setImmediate(resolve));
function exporter(automation?: { authorize(): Promise<void>; logo?: string }) {
  let state: any[] = [], cleanup: (() => void)[] = [], cursor = 0, tree: any, currentKey: string | null = null, closed = 0;
  const prints: any[] = [], imageRequests: any[] = [], shares: any[] = [], notices: any[] = [];
  const mediaRequests: { path: string; token: string }[] = [];
  const media = new Map<string, { base64: string; version: string }>();
  let mediaRead: ((path: string) => Promise<{ base64: string; version: string }>) | undefined;
  let printing: () => Promise<void> = async () => {};
  let availability: () => Promise<boolean> = async () => true;
  const auth = { token: 'token-one', user: { id: 1, businessId: 1, role: 'seller' } };
  const business: any = { id: 1, nombre: 'Mi empresa actual', color_primario: '#ffff00', moneda: 'Bs.', logo_url: '/logo.png', sello_url: '/seal.png',
    email: null, telefono: null, website: null, redes_sociales: null, direccion: null, ciudad: null, nit: null, terminos_default: null };
  const images = { logo: automation?.logo ?? null, sello: null, firma: null, facebook: null, instagram: null, tiktok: null, linkedin: null, web: null, map: null, warnings: [] };
  const fonts = { regular: null, medium: null, semibold: null, bold: null };
  const prepared = { uri: 'file:///cache/exact-pdf.pdf', fileName: 'same.pdf', base64: 'same-pdf-content' };
  const jsx = (type: any, props: any, key: string) => {
    if (typeof type === 'function') {
      if (type.name === 'ExportSession' && key !== currentKey) { cleanup.forEach(fn => fn()); cleanup = []; state = []; cursor = 0; currentKey = key; }
      return type(props);
    }
    return { type, props };
  };
  const modules: Record<string, any> = {
    react: { useState(initial: any) { const index = cursor++; if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial;
      return [state[index], (value: any) => { state[index] = typeof value === 'function' ? value(state[index]) : value; }]; },
      useRef(initial: any) { const index = cursor++; if (!(index in state)) state[index] = { current: initial }; return state[index]; },
      useLayoutEffect(effect: () => void, deps: unknown[]) { const index = cursor++, previous = state[index] as unknown[] | undefined;
        if (!previous || deps.some((value, at) => !Object.is(value, previous[at]))) { state[index] = deps; effect(); } },
      useCallback: (fn: unknown) => fn, useMemo: (fn: () => unknown) => fn(), useEffect(fn: () => void | (() => void)) { const index = cursor++; if (index in state) return; state[index] = true; const stop = fn(); if (stop) cleanup.push(stop); } },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { ActivityIndicator: 'ActivityIndicator', Pressable: 'Pressable', Switch: 'Switch', Text: 'Text', TextInput: 'TextInput', View: 'View', StyleSheet: { hairlineWidth: 1, create: (value: any) => value } },
    '@expo/vector-icons/Ionicons': { default: 'Icon', __esModule: true },
    'expo-sharing': { isAvailableAsync: () => availability(), shareAsync: async (uri: string, options: any) => { shares.push({ uri, options }); } },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) },
    '../../lib/api': { mediaUrl: (path: string) => 'https://current.example' + path,
      requestOnline: async (path: string, options: { token: string }) => {
        mediaRequests.push({ path, token: options.token });
        const result = mediaRead ? await mediaRead(path) : media.get(path);
        if (!result) throw Error('No se encontró la imagen del producto en esta empresa.');
        return { data: result };
      } },
    '../../context/BusinessContext': { useBusiness: () => ({ business, rememberedBrand: { name: 'FOREIGN_BRAND_SENTINEL', logoUri: 'FOREIGN_LOGO_SENTINEL' } }) },
    '../../context/AuthContext': { useAuth: () => auth }, '../../theme/ThemeContext': { useTheme: () => ({ colors: { primary: '#5b3df5' } }) },
    '../../components/FormModal': { FormModal: 'FormModal' }, '../../components/AppModal': { AppModal: 'AppModal' }, '../../components/PrimaryButton': { PrimaryButton: 'PrimaryButton' },
    '../../components/NoticeCard': { NoticeCard: 'NoticeCard' }, '../../components/PdfViewer': { PdfViewer: 'PdfViewer' },
    '../../lib/pdfFile': { assertPdfAvailable: (pdf: any) => assert.equal(pdf, prepared), generatePdfFile: async (html: string, name: string, size: any) => { prints.push({ html, name, size }); await printing(); return prepared; } },
    '../../lib/docAssets': { loadDocFonts: async () => fonts, loadDocImages: async (options: any) => { imageRequests.push(options); return images; } },
    '../../lib/documentBusiness': { documentBusiness }, '../../lib/feedback': { feedback: { error: (...args: any[]) => notices.push(args) } },
    './html': { buildSupplierCatalogExportHtml }, './model': model, './photos': { loadCatalogExportPhotos },
  };
  const code = ts.transpileModule(readFileSync(new URL('../../apps/mobile/src/supplierCatalog/export/SupplierCatalogExport.tsx', import.meta.url), 'utf8'),
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const exports: any = {};
  runInNewContext(code, { exports, Error, setTimeout, clearTimeout, require: (name: string) => { assert.ok(name in modules, name); return modules[name]; } });
  const item = { catalogId: 'cat', sku: '0001', name: 'Producto', unit: 'Unidad', description: '', brand: '', origin: '', supplierPrice: 91234567.89 };
  const props: any = { automatic: !!automation, authorize: automation?.authorize, visible: true, catalog: { id: 'cat', name: 'PRIVATE_SUPPLIER_SOURCE', sourceName: 'PRIVATE_FILE_SOURCE', currency: 'Bs.', version: 1 },
    items: [{ ...item, id: 'zero', salePrice: 0 }, { ...item, id: 'sale', salePrice: 10 }, { ...item, id: 'empty', salePrice: null }, { ...item, id: 'inactive', active: false, salePrice: 50 }], onClose: () => { closed++; } };
  const nodes = (node: any): any[] => Array.isArray(node) ? node.flatMap(nodes) : node?.props
    ? ['FormModal', 'AppModal'].includes(node.type) && !node.props.visible ? [] : [node, ...nodes(node.props.children), ...nodes(node.props.footer)] : [];
  const text = (node: any): string => typeof node === 'string' ? node : Array.isArray(node) ? node.map(text).join(' ') : node?.props ? text(node.props.children) : '';
  const render = () => { cursor = 0; tree = exports.SupplierCatalogExport(props); };
  const button = (title: string) => { const value = nodes(tree).find(node => node.type === 'PrimaryButton' ? node.props.title === title : node.type === 'Pressable' && text(node).trim() === title); assert.ok(value, title); return value.props; };
  render();
  return { props, auth, business, images, prints, imageRequests, mediaRequests, media, shares, notices, prepared, render, button, nodes: () => nodes(tree), closed: () => closed,
    press(title: string) { const result = button(title).onPress(); render(); return Promise.resolve(result).then(settle).then(() => { render(); }); },
    printing(fn: typeof printing) { printing = fn; }, mediaRead(fn: NonNullable<typeof mediaRead>) { mediaRead = fn; },
    availability(fn: typeof availability) { availability = fn; }, unmount() { cleanup.forEach(fn => fn()); } };
}

test('consulta/vendedor exporta con empresa actual y A4; vista, compartir y guardar usan el mismo PDF público', async () => {
  const screen = exporter(); await screen.press('Generar PDF · 2'); await settle(); screen.render();
  assert.equal(screen.prints.length, 1); assert.equal(screen.prints[0].size.width, 595); assert.equal(screen.prints[0].size.height, 842);
  assert.equal(screen.imageRequests[0].token, 'token-one'); assert.equal(screen.imageRequests[0].logoUrl, 'https://current.example/logo.png'); assert.equal(screen.imageRequests[0].includeSeal, false);
  for (const sentinel of ['91234567.89', 'PRIVATE_SUPPLIER_SOURCE', 'PRIVATE_FILE_SOURCE', 'FOREIGN_BRAND_SENTINEL', 'FOREIGN_LOGO_SENTINEL']) assert.equal(screen.prints[0].html.includes(sentinel), false, sentinel);
  assert.equal(screen.nodes().find(node => node.type === 'PdfViewer').props.pdf, screen.prepared);
  await screen.press('Compartir'); await screen.press('Guardar');
  assert.deepEqual(screen.shares.map(value => value.uri), [screen.prepared.uri, screen.prepared.uri]); assert.equal(screen.prints.length, 1);
});

test('sin precio requiere elección expresa; fallo deja reintento y evita generación doble', async () => {
  const screen = exporter(); const option = screen.nodes().find(node => node.type === 'Switch'); option.props.onValueChange(true); screen.render();
  let finish!: () => void; screen.printing(() => new Promise(resolve => { finish = resolve; }));
  const pending = screen.press('Generar PDF · 3'); screen.press('Generar PDF · 3'); await settle();
  assert.equal(screen.prints.length, 1); finish(); await pending; screen.render(); assert.ok(screen.prints[0].html.includes('Consultar precio'));
  const failed = exporter(); failed.printing(async () => { throw Error('Sin espacio'); }); await failed.press('Generar PDF · 2'); failed.render();
  assert.equal(failed.notices.length, 1); assert.equal(failed.nodes().filter(node => node.type === 'PdfViewer').length, 0);
  failed.printing(async () => {}); await failed.press('Generar PDF · 2'); failed.render(); assert.equal(failed.prints.length, 2); assert.equal(failed.nodes().filter(node => node.type === 'PdfViewer').length, 1);
});

test('cambiar token/rol cancela la publicación tardía; cambiar empresa impide compartir un PDF anterior', async () => {
  const screen = exporter(); let finish!: () => void; screen.printing(() => new Promise(resolve => { finish = resolve; }));
  const pending = screen.press('Generar PDF · 2'); await settle(); screen.auth.token = 'token-two'; screen.auth.user.role = 'admin'; screen.render();
  finish(); await pending; screen.render(); assert.equal(screen.nodes().filter(node => node.type === 'PdfViewer').length, 0); assert.equal(screen.notices.length, 0);
  screen.printing(async () => {}); await screen.press('Generar PDF · 2'); screen.render();
  let available!: (value: boolean) => void; screen.availability(() => new Promise(resolve => { available = resolve; }));
  const sharing = screen.press('Compartir'); screen.business.nombre = 'Empresa actualizada'; screen.render(); available(true); await sharing;
  assert.equal(screen.shares.length, 0);
});

test('página o búsqueda reinicia el scroll de artículos; seleccionar y cambiar título conserva la posición', async () => {
  const screen = exporter(), first = screen.props.items[0];
  screen.props.items = Array.from({ length: 2000 }, (_, index) => ({ ...first, id: `product-${index}`, name: `Producto ${index}`, salePrice: index })); screen.render();
  assert.equal(screen.nodes().filter(node => node.props.accessibilityRole === 'checkbox').length, 20);
  const scrolls: any[] = []; screen.nodes().find(node => node.type === 'FormModal').props.scrollRef.current = { scrollTo: (value: unknown) => scrolls.push(value) };
  screen.nodes().find(node => node.type === 'Text' && node.props.onLayout).props.onLayout({ nativeEvent: { layout: { y: 320 } } });
  await screen.press('Siguiente'); assert.equal(scrolls.length, 1); assert.equal(scrolls[0].y, 320);
  screen.nodes().find(node => node.props.accessibilityLabel === 'Exportar Producto 20').props.onPress(); screen.render();
  screen.nodes().find(node => node.props.accessibilityLabel === 'Título del catálogo').props.onChangeText('Título nuevo'); screen.render();
  assert.equal(scrolls.length, 1);
  screen.nodes().find(node => node.props.accessibilityLabel === 'Buscar artículos del catálogo').props.onChangeText('Producto 1'); screen.render(); assert.equal(scrolls.length, 2);
});

test('el asistente genera un PDF público por sí solo y permite reintentar la carga del logo', async () => {
  let checks = 0;
  const screen = exporter({ authorize: async () => { checks++; } });
  await new Promise(resolve => setTimeout(resolve, 15));
  screen.render();
  assert.equal(screen.prints.length, 0);
  assert.equal(screen.notices.length, 1);
  const retry = screen.nodes().find(node => node.type === 'NoticeCard');
  assert.equal(retry.props.action, 'Reintentar PDF');
  screen.images.logo = 'data:image/png;base64,iVBORw0KGgo=';
  retry.props.onPress();
  await settle();
  screen.render();
  assert.equal(screen.prints.length, 1);
  assert.match(screen.prints[0].html, /Consultar precio/);
  assert.match(screen.prints[0].html, /class="logo"/);
  for (const privateValue of ['PRIVATE_SUPPLIER_SOURCE', 'PRIVATE_FILE_SOURCE', '91234567.89']) {
    assert.equal(screen.prints[0].html.includes(privateValue), false);
  }
  assert.equal(screen.nodes().find(node => node.type === 'PdfViewer').props.pdf, screen.prepared);
  screen.props.catalog = { ...screen.props.catalog, version: 2 };
  screen.render();
  assert.equal(screen.nodes().find(node => node.type === 'PdfViewer').props.pdf, screen.prepared);
  await screen.press('Compartir');
  assert.equal(screen.shares[0].uri, screen.prepared.uri);
  assert.equal(checks, 3);
  screen.unmount();
});

test('las fotos importadas seleccionadas se cargan autenticadas y llegan al PDF con precios públicos', async () => {
  const screen=exporter();
  screen.props.items=screen.props.items.map((item:any)=>({...item,photoVersion:'version-'+item.id}));
  screen.media.set('/api/product-media/supplier_catalog/zero',{base64:'/9j/emVybw==',version:'version-zero'});
  screen.media.set('/api/product-media/supplier_catalog/sale',{base64:'/9j/c2FsZQ==',version:'version-sale'});
  screen.render();
  await screen.press('Generar PDF · 2');
  assert.equal(screen.prints.length,1);
  assert.equal(screen.mediaRequests.length,2);
  assert.ok(screen.mediaRequests.every(request=>request.token==='token-one'));
  assert.deepEqual(screen.mediaRequests.map(request=>request.path).sort(),['/api/product-media/supplier_catalog/sale','/api/product-media/supplier_catalog/zero']);
  assert.match(screen.prints[0].html,/<th>Foto<\/th>/);
  assert.match(screen.prints[0].html,/data:image\/jpeg;base64,\/9j\/emVybw==/);
  assert.match(screen.prints[0].html,/data:image\/jpeg;base64,\/9j\/c2FsZQ==/);
  assert.equal(screen.prints[0].html.includes('91234567.89'),false);
  await screen.press('Compartir');
  assert.equal(screen.shares[0].uri,screen.prepared.uri);
  screen.unmount();
});

test('una foto cambiada o ausente bloquea el PDF y permite reintentar con la versión revisada', async () => {
  const screen=exporter();
  screen.props.items=screen.props.items.map((item:any)=>item.id==='sale'?{...item,photoVersion:'reviewed'}:item);
  screen.media.set('/api/product-media/supplier_catalog/sale',{base64:'/9j/c2FsZQ==',version:'other'});
  screen.render();await screen.press('Generar PDF · 2');
  assert.equal(screen.prints.length,0);assert.match(screen.notices[0][1],/cambió/);
  screen.media.clear();await screen.press('Generar PDF · 2');
  assert.equal(screen.prints.length,0);assert.match(screen.notices[1][1],/imagen del producto/);
  screen.media.set('/api/product-media/supplier_catalog/sale',{base64:'/9j/c2FsZQ==',version:'reviewed'});
  await screen.press('Generar PDF · 2');assert.equal(screen.prints.length,1);
  screen.unmount();
});

test('salir de la cuenta mientras carga fotos no publica un PDF ni un error de la cuenta anterior', async () => {
  const screen=exporter();
  screen.props.items=screen.props.items.map((item:any)=>item.id==='sale'?{...item,photoVersion:'reviewed'}:item);
  let release!:(photo:{base64:string;version:string})=>void;
  screen.mediaRead(()=>new Promise(resolve=>{release=resolve;}));
  screen.render();const pending=screen.press('Generar PDF · 2');await settle();
  screen.auth.token='token-two';screen.render();
  release({base64:'/9j/c2FsZQ==',version:'reviewed'});await pending;
  assert.equal(screen.prints.length,0);assert.equal(screen.notices.length,0);
  screen.unmount();
});
