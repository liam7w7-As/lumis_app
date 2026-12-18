# Lumis web: fase 1

Estado histórico de la base inicial. La fase 2 ya incorpora acceso, sesión, configuración y permisos; consulta `web-phase-2.md` para el comportamiento vigente.

La base web vive en `apps/web`, dentro del monorepo existente. Usa Expo SDK 57, React 19, Expo Router y React Native Web; las rutas están en `src/app`. La presentación inicial usa React DOM para accesibilidad, teclado y distribución de escritorio. Los módulos de negocio se incorporarán en las fases siguientes.

## Direcciones y despliegue

| Aplicación | Dirección | Workspace |
| --- | --- | --- |
| Web de clientes | `https://app-lumis.novaledbolivia.com` | `apps/web` |
| API compartida | `https://lumis.novaledbolivia.com` | `apps/api` |
| Administración de la plataforma | `https://admin-lumis.novaledbolivia.com` | `apps/admin` |

No se crea otra base de datos de negocio ni otra API. Los usuarios, empresas, permisos, planes y reglas de licencia siguen perteneciendo al servicio actual. La base web no modifica la APK, Novaled App, el servidor PHP de Novaled ni las cuentas independientes de Recepción.

El navegador pide `/api/...` al mismo origen que sirve la web. El servidor Node reenvía a `LUMIS_API_URL`, conservando el contrato JSON y las cabeceras de idempotencia/versiones. Desde la fase 2 obtiene el Bearer de una cookie HttpOnly; JavaScript no recibe ni persiste el JWT. `/api/health` consulta `/health` de la API y verifica `service: lumis-api`; `/health` comprueba únicamente el proceso web.

El proxy solo permite las familias de rutas de clientes y Recepción integrada. No reenvía `/api/platform`, la sesión independiente `/api/recepcion`, cookies del panel ni redirecciones a otro servidor. Las mutaciones exigen `PUBLIC_ORIGIN`. Las respuestas de negocio no se cachean en HTTP; el futuro guardado offline será explícito y separado por cuenta y empresa.

En desarrollo, Metro usa el mismo proxy y `scripts/dev.cjs` define el origen localhost. No es necesario ampliar CORS en la API. Las variables `LUMIS_API_URL` y `PUBLIC_ORIGIN` son del servidor, no `EXPO_PUBLIC_*`. No se necesitan claves OpenAI, credenciales MySQL ni claves de firma en este workspace.

## Qué se reutiliza y qué debe adaptarse

| Área actual / archivo de referencia | Reutilización o adaptación prevista | Fase |
| --- | --- | --- |
| `mobile/assets/brand`, fuentes Poppins | El proceso de preparación copia los recursos originales; no se mantienen duplicados editables. | 1 |
| `mobile/src/lib/brandColors.ts` | Se importa la función de contraste sin dependencias nativas. | 1 |
| `api/src/contracts/*` y funciones puras de importación, fechas, precios | Reutilizables mediante imports explícitos. Evitar importar el arranque o los providers completos de mobile. | 2–5 |
| `mobile/src/context/AuthContext.tsx`, `recepcion/src/lib/sessionStorage.ts` | SecureStore es nativo. Crear una capa de sesión web propia; esta fase no persiste tokens ni implementa login. La persistencia segura se resolverá en la fase 2, sin trasladar automáticamente tokens a localStorage. | 2 |
| `mobile/src/context/LicenseContext.tsx`, API de permisos/licencias | Reutilizar las reglas del servidor y representar estados/permisos en la web. No reemplazarlos con decisiones solo del navegador. | 2 |
| `mobile/src/offline/*`, `recepcion/src/lib/sqlite.ts`, `catalogStore.ts`, historial | Mantener el protocolo de operaciones e idempotencia. Implementar un almacén IndexedDB con separación por servidor/empresa/usuario y recuperación de pendientes. SQLite web sigue en alpha y exige WASM/SharedArrayBuffer y cabeceras de aislamiento; no importarlo como sustitución automática. | 6 |
| `mobile/src/lib/commercialDocument.ts`, plantillas HTML y nombres de archivos | Compartir composición y reglas de los tres documentos. Adaptar generación, vista previa, descarga e impresión; la generación nativa depende de Print y FileSystem. | 3 |
| `mobile/src/components/PdfViewer*`, `pdfViewerAssets.ts` | PDF.js puede reutilizarse; WebView y las lecturas de archivos nativas requieren un visor y recursos web. | 3–4 |
| `mobile/src/lib/media.ts`, `assistantPhotos.ts`, `recepcion/src/lib/catalogPhoto.ts`, `catalogFiles.ts` | Adaptar a File/Blob, entrada múltiple, cámara opcional y archivos persistidos en el almacén web. No conservar URIs `file://` o `content://` de Android. | 4–5 |
| Catálogos, OCR, fichas, Excel y `api/src/contracts/assistant*` | Reutilizar las rutas y reglas actuales, precios, proveedor, revisión y confirmaciones. El OCR y el asistente siguen necesitando internet. | 4–5 |
| `recepcion/src/lib/useVoiceDictation.ts` y `voiceDictation.ts` | Reutilizar el controlador puro de ciclo de dictado. Adaptar captura/formatos del navegador y conservar el endpoint de transcripción, activación explícita, estados y cancelación. La detección de capacidad no solicita permiso. | 5 |
| Compartir y descargar | Web Share depende de navegador/HTTPS. Ofrecer descarga de PDF como salida estable; evaluar compartir archivos cuando se soporte. | 3–5 |
| Swipes, modales, navegación, fecha | Diseñar interacciones de ratón/teclado sin depender de gestos táctiles, mantener botones explícitos y adaptar los inputs de fecha. | 2–4 |
| Aplicación Windows | Empaquetar los recursos web con adaptadores de escritorio, después de validar la web. No cargar la APK en un emulador ni usar un wrapper remoto como reemplazo del modo offline. | 7–8 |

La detección inicial de compatibilidad comprueba archivos, IndexedDB, cámara y grabación. “Compatible” indica disponibilidad técnica, no permisos concedidos ni que los módulos de fases posteriores estén habilitados. No se registra un service worker y no se anuncia funcionamiento offline en esta fase.

## Desarrollo y comprobación

Desde la raíz:

```powershell
npm run dev:web
npm run test:web
npm run build:web
npm run start:web
```

El desarrollo utiliza `http://localhost:8091`, separado del Metro móvil en 8081. La compilación produce `apps/web/dist/public` y un runtime Node sin dependencias externas: `dist/server.cjs`, `dist/server/*` y `dist/package.json`.

El servidor escucha inmediatamente al importarse, sin `require.main === module`, conforme al comportamiento ya observado en Hostinger. Se configura con `PORT`, `LUMIS_API_URL` y `PUBLIC_ORIGIN`; la configuración de producción está en `.env.example`. Este archivo es una plantilla: no se carga automáticamente en producción y no se publica dentro del bundle.

Las pruebas del transporte y proxy cubren origen, bloqueo de rutas administrativas, cookies, rutas malformadas, tamaño de solicitudes, timeout, cancelación, contratos de errores y cabeceras de sincronización. La compilación web debe funcionar sin cargar SecureStore, SQLite, WebView ni FileSystem.

La fase 1 no publicó el subdominio ni incluyó acceso de usuarios. El acceso y la sesión ya están implementados en la fase 2, sin cambios en la API ni migraciones.

## Referencias verificadas para SDK 57

- [Expo web](https://docs.expo.dev/workflow/web/)
- [Expo y monorepos](https://docs.expo.dev/guides/monorepos/)
- [Expo Router y exportación web](https://docs.expo.dev/guides/publishing-websites/)
- [SecureStore: plataformas admitidas](https://docs.expo.dev/versions/v57.0.0/sdk/securestore/)
- [SQLite: configuración web](https://docs.expo.dev/versions/v57.0.0/sdk/sqlite/)
- [Print](https://docs.expo.dev/versions/v57.0.0/sdk/print/)
- [Sharing](https://docs.expo.dev/versions/v57.0.0/sdk/sharing/)
