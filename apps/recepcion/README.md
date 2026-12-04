# Lumis Recepción

Aplicación Expo del monorepo con identificador Android `com.lumis.recepcion`.
Usa la API Express de Lumis bajo `/api/recepcion`.

## Probar Recepción

1. Inicia MySQL y ejecuta `npm run dev:api` desde la raíz. La API aplica las migraciones
   `031_recepcion_users`, `032_recepcion_catalog`, `033_recepcion_product_registration_date`
   y `034_recepcion_sheet_scans` al arrancar.
   Las unidades y los cálculos de producción se agregan con
   `035_recepcion_units` y `036_recepcion_production_costs`.
2. Con el ID de una empresa de la base local, crea el primer administrador:

   ```sh
   npm run recepcion:admin --workspace=apps/api -- ID_EMPRESA usuario "Nombre"
   ```

   El comando pide la contraseña sin mostrarla. Las cuentas de Recepción están
   ligadas a esa empresa y tienen sus propias credenciales.
3. En una segunda terminal, define `EXPO_PUBLIC_RECEPCION_API_URL` con la dirección
   de la API local accesible desde el dispositivo. Con XAMPP en la misma computadora,
   puedes usar la IP de la computadora y el puerto 3000. Ejecuta `npm run dev:recepcion`.
   La versión de producción usa `https://lumis.novaledbolivia.com`.
4. Ingresa con el administrador y crea una cuenta de diseñador en **Usuarios de la empresa**.
   Ingresa con esa cuenta para comprobar el acceso correspondiente a su rol.
5. Con una sesión iniciada, desconecta el dispositivo, cambia el tamaño de texto
   en **Ajustes** y vuelve a abrir la app. Al reconectar, la preferencia se sincroniza con la API.

La sesión se guarda en SecureStore y se puede reabrir sin conexión hasta que
venza. El primer inicio de sesión, la creación de cuentas y la consulta del equipo
requieren conexión al servidor.

## Primer administrador en Hostinger

El backend de Lumis incluye las migraciones de Recepción y las aplica al arrancar.
En las variables de entorno de la aplicación Node.js de la API, configura
`RECEPCION_BOOTSTRAP_USERNAME`, `RECEPCION_BOOTSTRAP_PASSWORD` y, opcionalmente,
`RECEPCION_BOOTSTRAP_BUSINESS_NAME` y `RECEPCION_BOOTSTRAP_NAME`.
La contraseña debe tener al menos 8 caracteres y un máximo de 72 bytes.

Al desplegar se crea una empresa propia y su primer administrador, siempre que
todavía no exista ninguna cuenta de Recepción. La contraseña se almacena con bcrypt.
Después del primer inicio de sesión, retira estas variables de hPanel: reiniciar
no modifica las cuentas ni duplica la empresa. Para añadir usuarios posteriores,
usa **Usuarios de la empresa** dentro de Recepción. No hay credenciales de fábrica
y la APK no contiene la contraseña del administrador.

## Probar productos y lotes sin conexión

1. Ingresa como administrador, abre **Productos** y desconecta el dispositivo.
2. Registra un producto con categoría, foto, precio de venta y un primer lote de
   10 unidades a Bs. 30. Desde la ficha registra otro lote de 5 unidades a Bs. 36.
   La ficha debe mostrar Bs. 32,00 como costo promedio de compra (PPP).
3. Cierra y reabre la app sin conexión. Verifica que la ficha y los dos lotes
   sigan disponibles. Al reconectar, el contador de cambios pendientes debe bajar
   a cero. Actualiza el catálogo en otro equipo para comprobar el resultado.
4. Como diseñador de la misma empresa, verifica que se pueda consultar la ficha
   y la foto. Los proveedores, lotes y precios son exclusivos del administrador.

El PPP pondera el costo unitario de cada lote por su cantidad recibida. Las fotos
tomadas desde el dispositivo se guardan con sus cambios pendientes. Las fichas
sincronizadas y las fotos descargadas están disponibles sin conexión.

## Probar exportaciones y el flujo de diseño

1. Como administrador, abre **Productos**, aplica filtros y usa **Seleccionar**
   para marcar las fichas que quieras exportar. **Exportar PDF** permite usar la
   selección o la lista filtrada, con foto y con los precios que elijas. El costo
   de compra del PDF es el PPP de los lotes recibidos.
2. Usa **Ver** para abrir el PDF generado. **Descargar** abre un selector de carpeta
   en Android. En iOS puedes elegir **Guardar en Archivos** en el menú del sistema.
   El PDF se genera sin internet con las fichas y las fotos disponibles en el equipo.
3. Como diseñador, entra al detalle, copia o descarga la ficha técnica y guarda
   la imagen. Marca el arte como hecho sin conexión y vuelve a abrir la app.
   Al reconectar, el cambio se sincroniza para la empresa. El administrador puede
   devolverlo a pendiente desde el detalle del producto.

## Fase 4 — fichas y voz

El administrador puede iniciar un registro escribiendo, fotografiando una ficha
técnica o eligiendo una imagen de la galería. La lectura real usa
`POST /api/recepcion/scan`, con la misma `OPENAI_API_KEY` y el mismo
`OPENAI_SCAN_MODEL` del escaneo de Lumis. La clave permanece en Express.
El modelo de respaldo también es compartido con el lector de Lumis.

La lectura necesita conexión. El resultado se revisa en los cuatro pasos del
formulario, con marcas junto a los datos detectados. Los datos que no aparecen
se dejan vacíos y los precios no se calculan desde otros precios. El proveedor
nuevo se puede revisar antes de guardar. La foto se conserva si falla la lectura
o se elige continuar escribiendo. El escaneo no crea productos ni lotes hasta
que el administrador pulsa **Guardar producto**.

Los reintentos de una misma lectura utilizan un identificador estable. El
servidor conserva su resultado por empresa y usuario para no repetir una
solicitud ya completada. La migración 034 guarda el resultado y el hash de la
imagen; no almacena la imagen original en la tabla de lecturas.

En **Ajustes → Voz** se activan los botones para leer las pantallas y dictar
campos. La preferencia se conserva en SQLite por servidor, empresa y usuario
en ese dispositivo. Se prioriza el español de Bolivia entre los idiomas
disponibles, con otras variantes de español como alternativa. Los importes
dictados se convierten a números y se pueden corregir escribiendo. Salir de
la pantalla, cambiar de campo o enviar la app al fondo cancela la voz.

**Expo Go** permite probar la lectura en voz alta si el dispositivo tiene una
voz española instalada. El dictado usa `expo-speech-recognition`, que requiere
una compilación nativa o de desarrollo de Recepción. En Expo Go se ocultan los
micrófonos y se puede seguir usando el resto de la app. Los permisos de
micrófono se solicitan al pulsar **Dictar**, sin grabar audio en archivos.
La disponibilidad del dictado sin conexión depende de los modelos instalados
y del servicio de reconocimiento del dispositivo.

## Unidades, fechas y costos de producción

Los productos permiten elegir su unidad de inventario y añadir unidades propias
de la empresa, incluso sin conexión. Cada lote conserva la unidad del producto;
el PPP no mezcla unidades distintas. Las características aceptan medidas con
nombre, valor y unidad personalizados. Las fichas anteriores conservan sus datos,
y el escaneo también puede rellenar estas medidas cuando son explícitas.

Las fechas de recepción y los filtros se eligen desde el calendario.
**Costos de producción**, disponible para administradores, suma materiales,
mano de obra y otros gastos, y calcula el costo total y por unidad producida.
Los materiales pueden tomar el PPP del catálogo o ingresarse manualmente.
Los cálculos guardados y las unidades nuevas se conservan en SQLite y se envían
por la misma cola de sincronización cuando vuelve la conexión. Un cálculo es un
presupuesto: no registra ni consume lotes de inventario.

## Fase 5 — estilo visual de Lumis

Recepción usa el lila predeterminado de Lumis, su logo y las fuentes Poppins
incluidas en la app. Los botones redondeados, campos con foco visible, tarjetas,
selectores, avisos y ventanas comparten colores y medidas en `src/ui/designTokens.ts`.
El inicio presenta los accesos de cada rol y los contadores del catálogo local.

Se reutilizan el proveedor de movimiento, la respuesta al pulsar y el ajuste
del teclado de Lumis. Las transiciones respetan **Reducir movimiento**. Los
cuatro pasos del registro conservan sus controles inferiores fijos; los campos
activos se desplazan sobre el teclado en páginas y modales. Las descripciones
largas se editan dentro de un campo de altura limitada.

Con texto grande, los accesos, acciones del catálogo y filtros se acomodan en
filas completas. Los modales tienen icono, cierre visible y contenido desplazable.
La revisión local incluye administrador y diseñador, teclado abierto y texto
enorme con un ancho de contenido de 320 puntos, equivalente al interior de un
teléfono de 360 puntos. Los anchos de producción se restauran después de la prueba.
