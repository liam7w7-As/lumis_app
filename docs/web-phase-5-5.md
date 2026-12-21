# Lumis web, fase 5.5

La web incorpora guías, conservación de formularios sin terminar y dictado en Recepción. Usa los mismos colores, fuentes, tarjetas y botones de Lumis, con distribución responsive.

## Guías

Cada pantalla ofrece su guía la primera vez que la cuenta entra. El botón ? permite retomarla o repetirla. Configuración incluye un Centro de ayuda con el estado de cada recorrido. Los pasos resaltan controles reales y se adaptan a los datos presentes y al rol del usuario. Las guías no ejecutan las operaciones que describen.

El progreso usa GET /api/tutorials y PUT /api/tutorials/:guide con la identidad autenticada de la API existente. Las once claves anteriores comparten el progreso con la aplicación móvil. La API admite también `reception` y `supplier-catalog`. La tabla existente permite estas claves, por lo que no se añade una migración. Para publicar los dos recorridos nuevos hay que desplegar también la actualización de la API.

## Borradores

Los formularios de cliente y artículo y las nuevas cotizaciones y ventas conservan sus datos en localStorage, separados por origen, empresa, usuario y pantalla. Se recuperan al cerrar un formulario, navegar, recargar o volver a abrir el navegador. Un punto de color indica el estado, sin un aviso permanente. El botón de papelera pide confirmar antes de descartar el borrador.

El borrador se elimina después de recibir la confirmación de guardado del servidor. Las claves de idempotencia se conservan con los datos para comprobar un envío cuyo resultado quedó incierto. Un error de almacenamiento mantiene los datos en pantalla y avisa de que no se han conservado. La edición de un cliente de un documento existente continúa aplicándose solo después de confirmar el modal.

Estos borradores no permiten operar sin conexión ni sustituyen las escrituras a la API. No se incorporan una cola de sincronización, service workers ni cachés de negocio offline.

## Dictado

Recepción incluye un único interruptor en Preferencias de Recepción. Al activarlo se muestra un aviso pequeño con el campo elegido y un micrófono por pantalla o modal. Los campos de texto, las descripciones, cantidades y precios usan el mismo control. Los selectores y las fechas mantienen sus controles propios.

La captura distingue apertura, grabación y transcripción, con indicador animado. La transcripción usa /api/voice/transcribe con source=reception y conserva la comprobación de permisos en el servidor. Los números en español se convierten con el mismo helper de la app. El usuario revisa el resultado antes de guardar.

El chat y Recepción comparten una sola captura de audio. Cambiar de campo, cerrar el formulario, navegar o esconder la pestaña cancela la captura. Una respuesta tardía no sustituye un campo distinto ni un valor que se haya editado durante la grabación. La grabación requiere un navegador compatible, un micrófono, permiso de audio e internet. Las claves de OpenAI permanecen en la API.

## Presentación

Se ajustan los encabezados para incluir ayuda junto a Guardar, los controles circulares de los adicionales, el movimiento de botones y modales y el desplazamiento interno de formularios. Se respeta la preferencia de movimiento reducido. Las comprobaciones visuales abarcan escritorio y 390 píxeles, temas claro y oscuro, administrador y vendedor.

Las listas de cotizaciones y ventas descubren sus acciones al arrastrar la tarjeta o pulsar «Acciones». El frente acompaña el gesto y vuelve a su posición al soltar. Solo se mantiene una tarjeta abierta; Escape y pulsar fuera cierran las acciones. El gesto horizontal conserva el desplazamiento vertical y el zoom táctil, y no abre el documento al terminar un arrastre. Las acciones cerradas quedan fuera de la navegación por teclado.

El login anima la línea y el icono del campo enfocado. Usa el último color de empresa visitada en ese navegador, guardando únicamente un color hexadecimal; la primera visita usa el lila de Lumis. Las pantallas, tarjetas, gráficos, modales, mensajes del chat y botones tienen entradas y respuestas al hover o pulsación. Los efectos de hover requieren un puntero preciso y todas las animaciones respetan el movimiento reducido.

## Verificación

Las pruebas web cubren recuperación y separación de borradores, envíos inciertos, progreso concurrente de guías y el ciclo de audio con un micrófono simulado. Una prueba de integración con MySQL local confirma las guías nuevas, la separación de cuentas y los permisos sin utilizar empresas de producción.

La prueba manual con el navegador local confirma recorridos, reanudación, ayuda, conservación de datos tras recargar, guardado y limpieza del borrador, separación entre administrador y vendedor y persistencia del interruptor de voz. El navegador automatizado informa de que no hay un micrófono conectado. Por eso la transcripción con un micrófono físico queda por validar.
