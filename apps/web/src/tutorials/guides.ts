import { GUIDES, type GuideKey } from '../../../mobile/src/tutorials/catalog';

export type WebGuideKey = GuideKey | 'reception' | 'supplier-catalog';
export type Step = { id: string; selector: string; title: string; body: string; admin?: boolean };
export type Guide = { title: string; description: string; route: string; steps: Step[] };
function original(guide: GuideKey, id: string, selector: string, body?: string): Step {
  const step = GUIDES[guide].steps.find(item => item.id === id)!;
  return { id, selector, title: step.title, body: body || step.body, admin: step.when === 'admin' };
}
export const guides: Record<WebGuideKey, Guide> = {
  dashboard: { ...GUIDES.dashboard, steps: [
    original('dashboard', 'modules', '.action-grid', 'Desde estas cuatro tarjetas puedes preparar cotizaciones, registrar ventas, trabajar en Recepción y organizar Mi catálogo.'),
    original('dashboard', 'statistics', '.statistics'), original('dashboard', 'settings', '[aria-label="Configuración"]'),
    original('dashboard', 'quotes', '.action-card', 'Abre Cotizaciones para preparar el documento de tu cliente. Puedes repetir esta guía desde el botón de ayuda.'),
  ] },
  quotes: { ...GUIDES.quotes, steps: [
    original('quotes', 'search', '.search-field', 'Escribe el nombre del cliente, el número o el vendedor para encontrar una cotización.'),
    original('quotes', 'row', '.document-card', 'Abre la tarjeta para ver el documento. El botón de acciones y el gesto horizontal en pantallas táctiles muestran las opciones disponibles.'),
    original('quotes', 'create', '.commerce-fab'),
  ] },
  sales: { ...GUIDES.sales, steps: [original('sales', 'filters', '.filter-pills'), original('sales', 'search', '.search-field', 'Escribe el cliente, el número o el vendedor para buscar una venta.'), original('sales', 'row', '.document-card', 'Abre una tarjeta para consultar la venta. Puedes abrir sus acciones con el botón de la tarjeta o deslizando en una pantalla táctil.'), original('sales', 'create', '.commerce-fab')] },
  'quote-create': { ...GUIDES['quote-create'], steps: [original('quote-create', 'seller', '.seller-branch'), original('quote-create', 'client', '.add-client, .document-client'), original('quote-create', 'products', '.add-product', 'Selecciona un artículo o crea uno nuevo. Sus datos se editan en la lista y el total se calcula automáticamente.'), original('quote-create', 'scan', '.scan-entry'), original('quote-create', 'save', '.header-save', 'Guarda la cotización cuando esté lista, o elige Guardar y ver PDF. Si sales antes, el borrador se conserva en este navegador.')] },
  'sale-editor': { ...GUIDES['sale-editor'], steps: [original('sale-editor', 'date', '.date-field'), original('sale-editor', 'seller', '.seller-branch'), original('sale-editor', 'client', '.add-client, .document-client'), original('sale-editor', 'products', '.add-product'), original('sale-editor', 'payment', '.new-payment'), original('sale-editor', 'save', '.header-save', 'Revisa los datos y guarda la venta. El borrador se conserva en este navegador hasta que lo guardes o lo descartes.')] },
  'quote-detail': { ...GUIDES['quote-detail'], steps: [original('quote-detail', 'date', '.date-field'), original('quote-detail', 'client', '.document-client', 'Abre los datos del cliente para modificarlos solo en esta cotización.'), original('quote-detail', 'row', '.commerce-item', 'Abre un artículo para editar su nombre, cantidad, precio, marca y procedencia. Sus cambios se aplican al documento y respetan los permisos de tu plan.'), original('quote-detail', 'options', '.document-options'), original('quote-detail', 'preview', '[data-guide-target="preview"]', 'Abre el PDF para revisar, descargar, compartir o imprimir tu cotización.')] },
  'sale-detail': { ...GUIDES['sale-detail'], steps: [original('sale-detail', 'date', '.date-field'), original('sale-detail', 'document', '.document-tabs'), original('sale-detail', 'seller', '.seller-branch'), original('sale-detail', 'row', '.commerce-item', 'Abre el artículo para editar los datos del documento. También puedes duplicarlo o cambiarlo de posición desde sus acciones.'), original('sale-detail', 'payment', '.sale-payments'), original('sale-detail', 'preview', '[data-guide-target="preview"]', 'El botón de PDF abre el documento de la pestaña seleccionada, nota de venta o nota de entrega.')] },
  clients: { title: GUIDES.clients.title, description: GUIDES.clients.description, route: '/quotes/new', steps: [
    { id: 'fields', selector: '.picker-form .inline-field:first-child', title: 'Los datos de tu cliente', body: 'Escribe el nombre y sus datos de contacto. Las sugerencias buscan clientes que ya has guardado.' },
    { id: 'save', selector: '.modal-actions', title: 'Guarda o continúa después', body: 'Guardar cliente lo añade al documento. Si cierras el formulario antes, puedes retomarlo en este navegador desde tu misma cuenta.' },
  ] },
  products: { title: GUIDES.products.title, description: GUIDES.products.description, route: '/quotes/new', steps: [
    { id: 'catalog', selector: '.segmented', title: 'Artículo guardado o nuevo', body: 'Busca entre tus artículos o abre Nuevo artículo para registrar uno. Puedes añadir tus propias unidades de medida.' },
    { id: 'fields', selector: '.picker-form .inline-field:first-child, .product-results>button:first-child, .inline-field', title: 'Revisa los datos', body: 'Indica nombre, cantidad, unidad y precio. La marca y la procedencia son opcionales. Los campos sin terminar se conservan si cierras el formulario.' },
    { id: 'save', selector: '.modal-actions', title: 'Añade el artículo', body: 'El botón añade el artículo al documento. Puedes editarlo de nuevo al desplegar su tarjeta.' },
  ] },
  settings: { ...GUIDES.settings, steps: [original('settings', 'logo', '.settings-stack .settings-card'), original('settings', 'info', '.information-grid'), original('settings', 'brand', '.settings-tabs'), original('settings', 'users', '[data-guide-target="users"]'), original('settings', 'appearance', '.appearance'), original('settings', 'help', '[data-guide-target="help"]')] },
  pdf: { ...GUIDES.pdf, route: '/quotes', steps: [
    { id: 'preview', selector: 'iframe', title: 'El documento final', body: 'Esta vista muestra el mismo archivo que se descarga y se comparte. Puedes ampliar las páginas desde el visor.' },
    { id: 'share', selector: '.pdf-actions', title: 'Descarga, comparte o imprime', body: 'Elige la acción que necesitas. Compartir utiliza las opciones del navegador y ofrece la descarga si compartir archivos no está disponible.' },
  ] },
  reception: { title: 'Recepción', description: 'Productos, fichas, proveedores, lotes y costos.', route: '/recepcion', steps: [
    { id: 'register', selector: '.catalog-home-primary', title: 'Registra un producto', body: 'Escanea su ficha técnica o escribe sus características. Puedes añadir varias fotos, elegir la portada y seleccionar los colores de sus acabados.' },
    { id: 'products', selector: '.catalog-home, .catalog-list, .catalog-detail', title: 'Productos y lotes', body: 'En Productos puedes buscar, abrir una ficha, editar el proveedor y registrar los lotes recibidos. Los costos y el PPP se muestran según tus permisos.' },
    { id: 'production', selector: '.catalog-home button:last-child', title: 'Calcula tus costos', body: 'Suma materiales, mano de obra y otros gastos para conocer el costo total y el costo por unidad.', admin: true },
    { id: 'voice', selector: '[aria-label="Preferencias de Recepción"]', title: 'Escribe con tu voz', body: 'Activa el dictado desde estas preferencias. Luego elige un campo y usa el único micrófono de la pantalla. Revisa el texto antes de guardar.' },
  ] },
  'supplier-catalog': { title: 'Mi catálogo', description: 'Archivos de proveedores, precios y exportación.', route: '/mi-catalogo', steps: [
    { id: 'import', selector: '.catalog-tool-grid, .catalog-toolbar', title: 'Empieza por el archivo', body: 'Importa un Excel o lee un PDF o imágenes. Revisa los productos extraídos y completa el proveedor después de la lectura.' },
    { id: 'catalogs', selector: '.catalog-list, .catalog-table, .catalog-grid, .catalog-empty', title: 'Catálogos de proveedores', body: 'Estas listas pertenecen a Mi catálogo. Aquí puedes actualizar precios y márgenes y organizar la información de cada proveedor.' },
    { id: 'export', selector: '.catalog-tool-grid, .catalog-toolbar', title: 'Comparte tu catálogo', body: 'Revisa los precios de venta y exporta un PDF con el logo de tu empresa. Los artículos de tus cotizaciones y los productos de Recepción conservan sus propios listados.' },
  ] },
};
export function guideForPath(path: string): WebGuideKey | null {
  if (path.startsWith('/recepcion/')) return 'reception';
  if (path.endsWith('/preview')) return 'pdf';
  if (path === '/quotes/new') return 'quote-create';
  if (path === '/pos/new') return 'sale-editor';
  if (/^\/quotes\/\d+$/.test(path)) return 'quote-detail';
  if (/^\/pos\/\d+$/.test(path)) return 'sale-detail';
  return ({ '/dashboard': 'dashboard', '/quotes': 'quotes', '/pos': 'sales', '/settings': 'settings', '/recepcion': 'reception', '/mi-catalogo': 'supplier-catalog' } as Record<string, WebGuideKey>)[path] ?? null;
}
