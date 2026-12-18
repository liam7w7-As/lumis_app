# Lumis web: fase 3

Cotizaciones y ventas están disponibles en `apps/web`, usando la API actual. Se mantienen los colores, las tarjetas, los cuatro accesos, los formularios y los artículos plegables de Lumis. La distribución se adapta al ancho; no se añade otra navegación de producto.

## Funciones

- Listas con búsqueda por cliente, número o vendedor, filtros de estado y acciones para duplicar, eliminar o anular según las reglas del servidor.
- Nuevas cotizaciones y ventas: fecha, sucursal, vendedor de venta, sugerencias de clientes guardados, registro de clientes, artículos existentes o nuevos y unidades de medida personalizadas.
- Artículos plegables iguales en creación y detalle: nombre, cantidad y precio en columnas, unidad, marca y procedencia. Las modificaciones pertenecen al documento. Se pueden duplicar y ordenar; en pantallas táctiles, un gesto horizontal abre las acciones sin interceptar el scroll vertical.
- Cliente editable mediante un modal, conservando sus datos solo en el documento. El catálogo original de clientes no se modifica.
- Estado de cotización y conversión con navegación directa al detalle de la venta creada.
- Métodos de pago, abonos, historial y comprobante de pago. Elegir el método conserva el comportamiento de la app; Guardar registra el pago completo cuando corresponde.
- Nota de entrega con nombre del asesor, otro nombre o sin nombre. Al volver de la vista previa se conserva la pestaña de entrega.
- Escaneo mágico de cotizaciones mediante fotos múltiples o páginas de PDF. La lectura se realiza por página, muestra progreso y revisión editable y conserva las reglas de coincidencia del catálogo. La API conserva el cobro de cupos, el modelo de lectura y la idempotencia. Los campos no detectados pueden quedar vacíos y el precio es 0.

## PDF

El navegador usa un adaptador vectorial del documento Letter con `pdf-lib`, Poppins y Prompt originales. No depende de Expo Print, WebView, Chromium en Hostinger ni servicios externos de generación. Se reutilizan las funciones puras de cliente del documento, columnas opcionales, contraste, redes sociales, montos en letras, abonos y nombres de archivo de la app.

La vista previa PDF.js recibe exactamente los bytes generados que se descargan o comparten. Los archivos se nombran mediante el helper de Lumis: `Cotizacion-David-58.pdf`, `NV-DAVID-58.pdf` y `NE-DAVID-58.pdf`. Compartir usa la capacidad de archivos del navegador; cuando no está disponible descarga el PDF para que el usuario pueda adjuntarlo. La impresión se abre desde el visor con las páginas renderizadas del mismo PDF.

Se mantienen título y metadatos en la columna derecha del 42,4 %, con el subtotal y el cuadro de total alineados al mismo borde. Las columnas de marca y procedencia de la cotización desaparecen si no tienen datos o la empresa las desactiva. La entrega tiene unidad, precio unitario, subtotal y total, sin estado de pago ni saldo; sus firmas de conformidad siempre aparecen. Los abonos de la venta son opcionales y usan la regla compartida de la app. Las notas cortas se ubican al pie y las tablas largas repiten cabeceras.

El logo y sello se leen a través del proxy autenticado, se incrustan y no se solicitan a orígenes arbitrarios. Los controles del pie del PDF se aplican a todos los documentos, con iconos y texto alineados. Las preferencias temporales de firma y abonos se separan por empresa y usuario en sessionStorage, sobreviven a recargar la pestaña y se eliminan al salir de la cuenta. No contienen credenciales ni reemplazan el almacén offline de la fase 6.

## Integridad y despliegue

El servidor sigue imponiendo empresa, rol, estado de documento y licencia. La web muestra el candado Pro al editar documentos guardados y conserva consulta/exportación. Las escrituras del detalle envían la versión leída; una versión antigua se rechaza y no se reintenta automáticamente. Las creaciones conservan la clave de operación cuando el resultado de red es incierto.

No se modificaron la API, las migraciones, la APK ni el PHP de Novaled. La salida Node de `npm run build:web` sigue usando únicamente módulos incorporados del servidor; los adaptadores PDF se ejecutan en el navegador y se cargan cuando se necesitan. El subdominio de producción no se publica durante esta fase.

La siguiente fase es Recepción y Mi catálogo en la web. El asistente/voz y el funcionamiento offline completo permanecen en sus fases posteriores.

## Validación

- 35 pruebas automáticas: proxy y sesión, aislamiento de cuentas, operaciones y fechas, preferencias de exportación, gestos, PDF binario y alineación del subtotal, columnas, firmas, abonos y 100 artículos con notas largas.
- Lint y tipos del monorepo; compilación web de producción.
- Navegador y API real con una base local aislada: crear cliente, cotización y venta; sugerencias; edición de nombre/precio/marca/procedencia; fecha; conversión directa; abono; entrega y otro nombre; comprobante; duplicación y orden; filtro de estado; descarga de los tres documentos.
- PDF real de dos páginas leído por la API existente, revisión de dos productos y guardado/PDF con cantidad y unidad vacías y precio 0.
- Comprobación de que los catálogos originales no cambian; rechazo de escrituras antiguas, reintentos sin duplicar y acceso denegado a documentos/imágenes de otra empresa.
- Plan Gratis con edición Pro bloqueada y exportación disponible; renovación sin reiniciar sesión; enlace de entrega conservado al iniciar sesión; firma y pestaña conservadas después de recargar.
- Revisión responsive a 390 px y revisión visual de PDFs descargados, renderizados a imagen.
