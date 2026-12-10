# Conector de impresión NexoPOS para Windows

Usa las impresoras térmicas ESC/POS instaladas en Windows, incluidas las genéricas USB, de red y Bluetooth que tengan un controlador y una cola de impresión. No filtra por marca y no depende de Web Serial. El equipo conectado a la impresora debe ejecutar este conector; instalarlo en otro equipo no permite imprimir por USB.

Requiere Windows 10/11 de 64 bits. El instalador incluye una copia privada y verificada de Node.js; el cliente no necesita instalar Node.js ni configurar PATH. No instala controladores, no cambia el puerto de la impresora y no emite documentos tributarios. La versión 1.1 mantiene un proceso de Windows preparado para reutilizarlo entre impresiones. La integración nativa se compila al iniciar el conector y la impresión consulta directamente la cola seleccionada, sin enumerar todas las impresoras ni abrir PowerShell por cada venta. Los bytes del comprobante o de la boleta con su TED original se entregan a la cola de Windows como RAW. El controlador debe corresponder a una impresora que acepte ESC/POS; no se presupone que todas las impresoras interpreten ese lenguaje.

## Impresión con cualquier marca y modelo

En el POS, abrir la configuración de impresión y elegir **Sistema**. Usa el controlador de la impresora instalado en Windows, sin filtro de marca, sin conector y sin acceso a la red local. Elegir 58 mm, 80 mm o A4 y pulsar **Imprimir prueba sin venta**. La ventana del sistema permite elegir la impresora. Este modo también está disponible si la conexión directa falla y se conserva al recargar o volver al POS.

La opción **Directa** envía bytes ESC/POS y requiere una térmica compatible con ese lenguaje. No es una opción universal para impresoras láser, de inyección u otros lenguajes; para ellas se utiliza Sistema y su controlador.

## Instalación

Para una térmica ESC/POS: desde el punto de venta, abrir el icono de impresora, elegir Directa y pulsar **Descargar e instalar impresora**. Abrir `nexopos-print-installer.exe`, completar el asistente y volver a la misma pestaña del POS. Pulsar **Ya lo instalé: Detectar impresora**, autorizar el acceso local si se solicita y seleccionar la impresora instalada, elegir 58 u 80 mm y pulsar **Imprimir prueba sin venta**.

El navegador descarga el archivo; el usuario debe abrirlo y aceptar los permisos iniciales. El conector no instala controladores de impresora. El asistente no solicita carpetas ni herramientas adicionales y no imprime hasta que el usuario pide una prueba o confirma una venta.

Para diagnostico tecnico, el paquete completo tambien permite ejecutar `install-windows.ps1 -CheckOnly`. El runtime privado debe estar presente en la subcarpeta `runtime`. La distribucion ZIP queda como alternativa de soporte, no como descarga principal del POS.

La instalación copia el conector a `%LOCALAPPDATA%\NexoPOS\Print`, configura su inicio sin ventanas de consola para el usuario actual y crea un certificado HTTPS de `localhost` en los almacenes del usuario actual. Ese certificado solo se utiliza para el servicio local. Su clave y la credencial de vinculación se guardan con permisos limitados al usuario y a SYSTEM. No se instala una autoridad de certificación compartida ni se envían las claves al servidor de NexoPOS.

La detección se inicia con el botón del POS, para que el navegador pueda solicitar el permiso de acceso local. La configuración distingue entre conector inaccesible e impresoras no disponibles en Windows. Las solicitudes usan `https://127.0.0.1:18443` para coincidir con la interfaz del conector. Una vez vinculada la impresora, se recupera la conexión en modo Directa; nunca se cambia automáticamente la elección de Sistema o de formato de papel. El diagnóstico y la vinculación manual siguen disponibles en `https://localhost:18443/`.

## Límites y protección

El servicio escucha exclusivamente en `127.0.0.1:18443`. Los trabajos requieren una credencial local y un origen permitido; no se admite CORS abierto. Las solicitudes tienen límites de tamaño y tiempo, se procesan en cola y sus identificadores evitan reenviar el mismo trabajo ante una respuesta incierta. Una reimpresión manual es una nueva acción explícita. El acuse de Windows confirma la recepción en la cola, no la salida física del papel.

El conector usa HTTPS local y la cola de Windows, por lo que Firefox no necesita Web Serial. Se valida el flujo web con Firefox y Chromium usando una cola simulada. La salida física depende de la impresora y del controlador instalados. Este instalador es únicamente para Windows.

## Desinstalación

Ejecutar `uninstall-windows.ps1` desde la carpeta instalada. El script detiene únicamente el proceso de este conector y elimina su inicio automático, su certificado y su directorio verificado. No elimina impresoras ni ventas.

Para actualizar un conector existente, cerrar la operación de caja y ejecutar el instalador de la nueva versión con el mismo usuario. Se conservan la credencial de vinculación y el certificado vigente, de modo que la actualización habitual no exige volver a autorizar ni vincular el navegador.

## Construccion del instalador

`node build-installer.cjs` descarga el runtime oficial definido en `runtime-lock.json`, comprueba su SHA-256 y compila el ejecutable con NSIS (makensis). El runtime y su licencia quedan incluidos en el instalador, sin credenciales locales. La imagen de produccion web lo genera en una etapa Debian independiente y copia el archivo a `/downloads/nexopos-print-installer.exe` antes de construir el frontend. El cliente no necesita conexion a Node.js para instalar.

Para desarrollo sin descargas, `NEXOPOS_NODE_EXE` permite proporcionar el mismo binario oficial verificado y `MAKENSIS` permite indicar la ruta del compilador. Los artefactos de `.build` no se versionan. Las actualizaciones conservan la vinculacion y renuevan el certificado local cuando esta por vencer.

El instalador compilado no incluye una firma de publicador NexoPOS. La firma de distribucion requiere un certificado de firma de codigo y debe incorporarse al proceso de publicacion cuando este disponible; no se desactivan protecciones de Windows ni del navegador.
