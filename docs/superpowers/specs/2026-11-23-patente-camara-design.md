# Leer la patente con la cámara (cajero)

## Intención
Al emitir un ticket, el cajero hoy escribe la patente a mano. Queremos que apunte la cámara del
teléfono a la placa y el campo se rellene solo, para atender más rápido y con menos errores de tipeo.

## Alcance
- **Sí:** pantalla "Emitir ticket" del panel del dueño/cajero (`frontend/src/ClientePanel.jsx`).
- **No:** reserva del conductor, filtro por patente, backend (la validación del servidor no cambia).
- **Anti-objetivo:** emitir un ticket con una patente leída mal sin que el cajero la vea. La lectura
  solo rellena el campo; la emisión sigue siendo el botón "Confirmar emisión".

## Enfoques considerados
- **A. OCR en el teléfono con tesseract.js — elegido.** Gratis, sin terceros, la foto no sale del
  dispositivo (no cambia la política de privacidad). Precisión media; se compensa con recuadro,
  lista de caracteres permitidos y validación del formato chileno.
- B. Servicio externo de patentes (p. ej. Plate Recognizer): más preciso, pero envía fotos a un
  tercero (Ley 19.628 / acuerdo de tratamiento), cobra por lectura y depende de internet.
- C. OCR en nuestro backend: misma precisión que A con más demora y fotos pasando por el servidor.

## Diseño
1. Junto al campo de patente, un botón **"Leer con cámara"** abre un lector (componente nuevo
   `PatenteScanner.jsx`, misma estructura y mensajes de permiso que `QRScanner.jsx`).
2. Vista de cámara trasera con un **recuadro horizontal** donde encuadrar la placa.
3. Cada ~0,7 s se recorta solo el recuadro, se pasa a escala de grises/alto contraste y se lee con
   tesseract (solo `A-Z0-9`, una línea).
4. El texto se limpia y se **ajusta al formato chileno**: `BBBB·12` (4 letras + 2 dígitos) o
   `AB·1234` (2 letras + 4 dígitos), corrigiendo confusiones típicas según la posición
   (0↔O, 1↔I, 8↔B, 5↔S, 2↔Z…). Las patentes nuevas no usan vocales; se tiene en cuenta al corregir.
5. Se acepta una lectura cuando **sale igual dos veces seguidas** (evita lecturas al vuelo). Se
   cierra el lector, se rellena el campo y se muestra "Leída con cámara — revisa antes de emitir".
6. El cajero puede corregir a mano, volver a escanear o cerrar el lector y escribir como siempre.

## Decisiones técnicas (mías)
- tesseract.js se carga **solo al abrir el lector** (import dinámico): no pesa para el resto de usuarios.
- Worker, núcleo wasm y modelo de idioma se sirven **desde nuestro propio sitio** (`public/`), no desde
  un CDN: funciona sin depender de terceros y no avisa a nadie qué se está leyendo.
- La lógica de limpieza/corrección de formato va en `utils/patenteOcr.js`, con pruebas unitarias.
- Recordatorio: la cámara del teléfono solo abre en HTTPS (o `localhost` del mismo equipo).

## Queda al implementador
Tamaño exacto del recuadro, ritmo de lectura y preprocesado de la imagen, ajustándolos con pruebas reales.
