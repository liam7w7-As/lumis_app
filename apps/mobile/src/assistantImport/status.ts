import type { AssistantImportReview } from '../../../api/src/contracts/assistantImport';

export type ImportReadingProgress = {
  stage: 'opening' | 'reading' | 'uploading' | 'checking' | 'complete';
  page: number | null; pageCount: number | null; completedPages: number; total: number;
  unit?: 'pages' | 'batches';
};
export type ImportActivity = {
  id: string | null; fileName: string; stage: 'preparing' | 'reading' | 'checking' | 'saving';
  message: string; progress?: ImportReadingProgress;
};
export type ImportNotice = { kind: 'info' | 'warning' | 'error'; title: string; message: string; action?: 'refresh' | 'verify' };
export type ImportReadingFailure = { cause: unknown; progress: ImportReadingProgress };
type Problem = { code?: string; status?: number; message?: string };
export const importProblem = (value: unknown): Problem => value && typeof value === 'object' ? value as Problem : { message: typeof value === 'string' ? value : undefined };
const technical = /FileSystem|file handle|descriptor|readBytes|ENOENT|ECONN|TypeError|SyntaxError|stacktrace|SQL|SELECT\s|INSERT\s|Unexpected token|NativeModule/i;

export function importFailureNotice(value: unknown, stage: 'preparing' | 'reading' | 'checking' | 'saving', progress?: ImportReadingProgress, uncertain = false): ImportNotice {
  const { code, status, message = '' } = importProblem(value);
  const kept = progress?.total ? ` Los ${progress.total} productos que ya recibimos se conservan en la revisión.` : ' Puedes continuar desde el último avance confirmado.';
  const page = progress?.page ? ' en la página ' + progress.page : '';
  if (stage === 'saving' && uncertain) return { kind: 'warning', title: 'Falta confirmar el guardado', action: 'verify',
    message: 'No recibimos la confirmación del servidor. El registro puede haberse guardado. Pulsa «Verificar guardado» para comprobar el mismo envío sin duplicar productos ni lotes.' };
  if (status === 409 && code !== 'SCAN_PENDING') return { kind: 'warning', title: 'La revisión cambió', action: 'refresh',
    message: 'La revisión cambió desde que la abriste. Actualízala y revisa los datos antes de volver a confirmar.' };
  if (status === 403 && code !== 'PLAN_LIMIT_REACHED') return { kind: 'warning', title: /LICENSE|PLAN/.test(code ?? '') ? 'Tu plan necesita una revisión' : 'Tu acceso necesita una revisión',
    message: message && !technical.test(message) ? message : 'Esta cuenta no tiene permiso para completar esta acción. Consulta con el administrador de tu empresa.' };
  if (stage === 'checking' && status === 404) return { kind: 'warning', title: 'Esta lectura no está disponible',
    message: 'No pudimos encontrar la revisión con esta cuenta. Vuelve a abrir el chat o consulta con el administrador antes de iniciar otra importación.' };
  if (stage === 'checking' && (status === 400 || status === 422)) return { kind: 'warning', title: 'Revisa los datos de la lectura',
    message: message && !technical.test(message) ? message : 'No pudimos aplicar la instrucción. Revisa los datos indicados y corrígela en el chat.' };
  if (stage === 'checking') return { kind: 'warning', title: 'No se pudo actualizar la revisión', action: 'refresh',
    message: 'No pudimos recuperar el avance del servidor. Revisa la conexión y pulsa «Actualizar revisión». No necesitas elegir ni subir el archivo otra vez.' };
  if (code === 'PLAN_LIMIT_REACHED') return { kind: 'warning', title: 'Se alcanzó el cupo de escaneos',
    message: 'Tu empresa llegó al límite de lecturas de su plan.' + kept + ' Podrás continuar cuando haya escaneos disponibles.' };
  if (code === 'SCAN_PENDING' || code === 'SCAN_RATE_LIMITED' || status === 429) return { kind: 'info', title: 'La lectura necesita un momento más',
    message: (code === 'SCAN_PENDING' ? 'El servidor todavía está procesando esta página.' : 'Se realizaron varias lecturas seguidas.') + kept + ' Espera un momento y pulsa «Continuar lectura».' };
  if (code === 'CATALOG_SCAN_INCOMPLETE' || code === 'SCAN_UNREADABLE') return { kind: 'warning', title: 'No pudimos leer esta página completa',
    message: 'La lectura se detuvo' + page + '. Puede haber texto poco legible o demasiadas filas en esa página.' + kept + ' Puedes probar una copia más nítida o dividir esa página.' };
  if (stage === 'preparing') return { kind: 'warning', title: 'No se pudo preparar este archivo',
    message: message && !technical.test(message) ? message : 'No pudimos acceder a la copia del archivo. Comprueba que terminó de descargarse y selecciónalo otra vez.' };
  if (code === 'TIMEOUT' || code === 'NETWORK_ERROR' || status === 0) return { kind: 'warning', title: code === 'TIMEOUT' ? 'Esta página está tardando más de lo esperado' : 'La lectura se interrumpió',
    message: 'No recibimos respuesta' + page + '.' + kept + ' Comprueba la conexión y pulsa «Continuar lectura»; no se repetirán los productos ya confirmados.' };
  if (code === 'SCANNER_UNAVAILABLE') return { kind: 'warning', title: 'El lector aún no está disponible',
    message: 'La lectura de archivos no está habilitada en el servidor. Contacta con el administrador para revisar la configuración.' + kept };
  const useful = message && !technical.test(message) && /[áéíóúñ¿¡]|^(No |El |La |Este |Esta |Hay |Espera |Solo |Selecciona |Falta |Indica |Primero )/.test(message);
  return { kind: 'warning', title: stage === 'saving' ? 'El guardado necesita una revisión' : 'Se detuvo la lectura de este archivo',
    message: (useful ? message.slice(0, 350) : stage === 'saving' ? 'No se pudo preparar el registro. Los productos siguen en la revisión; vuelve a intentarlo.' : 'El lector no pudo completar esta parte. Inténtalo de nuevo en unos momentos.') + (stage === 'saving' ? '' : kept) };
}

export function importNextStep(review: AssistantImportReview): string | null {
  if (review.saved || !review.complete || !review.included) return null;
  if (!review.settings.destination) return null; // The destination question is displayed with its choices.
  if (review.settings.destination !== 'articles' && !review.settings.supplierName) return 'Indica el proveedor en el chat para preparar el guardado.';
  if (review.settings.destination === 'supplier_catalog' && !review.settings.catalogName) return 'Indica en el chat el nombre que tendrá esta lista.';
  const important = review.issues.find(issue => !/lectura todavía|No hay productos|Elige el destino/.test(issue));
  if (important) return important;
  if (review.pending) return `${review.pending} ${review.pending === 1 ? 'producto necesita' : 'productos necesitan'} un dato o una decisión. Puedes resolverlo en el chat.`;
  return null;
}
