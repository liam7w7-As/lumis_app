# Lumis web: fase 2

La fase 3 ya incorpora cotizaciones, ventas y sus PDF; su alcance y validación se describen en `web-phase-3.md`.

La web mantiene la presentación de Lumis: acceso, logo, cuatro botones en dos columnas, plan plegable, estadísticas, pestañas de configuración, colores, botones y modales. Se adapta el ancho y las columnas de los formularios; no se introduce una barra lateral ni otro diseño de producto.

## Funciones disponibles

- Login y registro con la API actual, restauración al recargar, recordar sesión y cierre de sesión.
- Rutas privadas y retorno a la pantalla solicitada después del acceso.
- Configuración de empresa con guardado al salir del campo; logo y sello; preferencias del pie del PDF, marca y procedencia.
- Usuarios de empresa antes de agentes de venta; alta de vendedores con los cupos del plan, gestión de acceso a Recepción, agentes y sucursales.
- Apariencia personal del sistema, clara u oscura y color de empresa sujeto al plan.
- Plan, vencimiento, cupos y modo consulta. La licencia se consulta cada 30 segundos mientras la página está visible y al recuperar foco/conexión. Un cambio muestra un modal y aplica los permisos sin cerrar sesión.

Los permisos de administrador/vendedor, empresa, capacidad de usuarios y licencia siguen verificándose en la API. La web deshabilita los controles correspondientes y conserva los mensajes del servidor. La gestión de acceso a Recepción continúa disponible para el administrador en modo consulta, conforme a la API actual.

Los accesos a Cotizaciones, Ventas, Recepción y Mi catálogo ya están protegidos y conectados a la navegación. Sus operaciones completas se incorporan en fases posteriores: cotizaciones, ventas y PDF en la fase 3; Recepción y catálogo en la fase 4; asistente y voz en la fase 5; almacenamiento y sincronización offline en la fase 6. Las pantallas de entrada indican esta disponibilidad sin simular operaciones.

## Sesión y separación de cuentas

El proxy del mismo origen transforma el JWT de la API en una cookie HttpOnly, Secure y SameSite=Strict bajo HTTPS. El JWT y las contraseñas no se guardan en localStorage ni se devuelven al frontend. El navegador comunica el identificador de cuenta esperado; el proxy rechaza las lecturas y escrituras de una pestaña que aún corresponde a otra cuenta. Las respuestas anteriores al logout o al cambio de usuario se descartan. Un canal entre pestañas avisa de cambios de sesión sin transmitir credenciales.

Las rutas del panel administrativo y de Recepción independiente siguen bloqueadas. Las mutaciones requieren el origen configurado. No se incorporan claves de OpenAI, MySQL ni firma a la web. El cierre de sesión elimina la cookie del navegador; no cambia la duración o revocación de los tokens de la API existente.

## Ejecución y despliegue futuro

El workspace continúa siendo `apps/web`. Desde la raíz se ejecutan `npm run dev:web`, `npm run test:web`, `npm run build:web` y `npm run start:web`. La salida contiene `dist/public`, `dist/server.cjs`, `dist/server/*` y `dist/package.json`.

Para Hostinger se mantienen `LUMIS_API_URL=https://lumis.novaledbolivia.com`, `PUBLIC_ORIGIN=https://app-lumis.novaledbolivia.com` y `NODE_ENV=production`. La plataforma proporciona el puerto. El servidor llama a `listen()` al importarse. No se ha publicado el subdominio durante esta fase.

No se requieren migraciones ni cambios en la API. La APK de Lumis y Novaled App no se modifican por esta fase web.

## Validación

- 25 pruebas automáticas del transporte, proxy, sesión, separación de cuentas, permisos y guardado al salir del campo.
- Lint y comprobación de tipos en todo el monorepo; compilación web de producción.
- Pruebas contra la API actual en una base local aislada: acceso de administrador, ausencia de JWT en JSON, consulta de licencia, alta de vendedor y restricciones de empresa/usuarios/Recepción.
- Navegador en escritorio y 390 px: error de contraseña en modal, restauración al recargar, configuración, persistencia del guardado, sucursal, pie del PDF, color, modo oscuro y logout con redirección de rutas privadas.
- Vendedor sin administración, plan vencido con edición bloqueada y renovación en vivo con modal y recuperación de la edición sin reiniciar sesión.
