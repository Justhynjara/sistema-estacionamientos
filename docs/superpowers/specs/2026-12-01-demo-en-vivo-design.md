# Demo en vivo para la presentación de tesis

## Intención
En la presentación de la tesis, mostrar el sistema funcionando "lleno": un panel con cuántas personas
lo usan en este momento, cuentas y estacionamientos poblados, autos entrando y saliendo con sus
patentes, y una prueba de carga con al menos 300 usuarios concurrentes, todo en tiempo real.

## Alcance
- **Sí:** pestaña "En vivo" en el panel de administración; ambiente de demo separado (Neon + Render);
  script que puebla datos de demo; script que genera la carga (visitantes y autos).
- **No:** cambios en producción más allá del código del contador (que también existe ahí, pero sin la
  puerta para los bots); pagos Webpay simulados.
- **Anti-objetivos:** que la demo toque datos o usuarios reales; que los bots puedan saltarse los
  límites de peticiones en producción; guardar datos personales de quienes se conectan.

## Decisiones del usuario
- Ambiente de demo **separado** (opción C), no producción ni el notebook.
- El panel **no muestra la palabra "simulado"** ni separa bots de personas: muestra el total de
  conectados y el desglose por sección.

## Enfoques considerados (ambiente)
- A. Producción con datos marcados: arriesga el sistema real frente al jurado.
- B. Notebook + túnel: depende del wifi y del túnel.
- **C. Ambiente demo en Render + rama de Neon — elegido:** sistema real por internet, aislado.

## Diseño

### Ambiente demo
- **Neon:** rama `demo` del proyecto `sistema-estacionamientos`, **solo esquema** (sin datos reales).
  Las migraciones corren al arrancar la API.
- **Render:** `estacionamientos-api-demo` (web service Node, plan gratis, mismos comandos que la API)
  y `estacionamientos-web-demo` (static site, mismo build). Variables propias: `DATABASE_URL` (rama
  demo), `JWT_SECRET` y `MFA_SECRET_KEY` nuevos, `CLIENT_URL`/`FRONTEND_URL` de la web demo.
  La creación de servicios y variables se confirma con el
  usuario antes de hacerla.

### 1. Contador en vivo
- La web abre en **todas** las páginas una conexión Socket.io liviana que informa solo la sección
  (`busqueda`, `ticket`, `duenio`, `admin`, `soporte`, `otra`) y la actualiza al navegar.
- El servidor mantiene en memoria: conectados por sección, una muestra cada 10 s (últimos 30 min) y
  el máximo con su hora. Sin IP, cookie ni identidad.
- `GET /api/admin/presencia` (solo ADMIN): `{ total, porSeccion, maximo: {valor, en}, historial }`;
  `POST /api/admin/presencia/reiniciar-maximo` (ADMIN, auditado).
- Pestaña "En vivo": número grande de conectados, máximo de la sesión (con hora y botón "Reiniciar
  máximo"), gráfico de los últimos 30 min y desglose "Dónde están" por sección; refresco cada 2 s.
  Aprobada según la maqueta del 2026-12-01, **sin** la tarjeta de "autos dentro" (el usuario la quitó).

### 2. Datos de demo (`backend/scripts/demo/poblar.mjs`)
- 1 admin, 1 soporte, 8 dueños (CLIENTE), ~12 estacionamientos en Curicó con horarios y tarifas
  variadas, y 14 días de tickets históricos (cobros con distintos medios de pago).
- Contraseñas aleatorias, escritas en un archivo local fuera del repositorio (gitignored); nunca en
  el código ni en logs. Idempotente y con opción `--borrar`.
- Se niega a correr si `DATABASE_URL` no apunta a la rama demo (salvaguarda contra producción).

### 3. Carga en vivo (`backend/scripts/demo/simular.mjs`)
- `--visitantes N`: cada bot abre el socket como visitante, consulta estacionamientos cercanos, mira
  uno y se va tras un tiempo aleatorio; nuevos bots reemplazan a los que salen.
- `--autos`: con las cuentas de dueños de demo, emite tickets con patentes chilenas válidas al azar
  (BBBB·12 y AB·1234) y los cobra minutos después; los cupos se mueven en el mapa y los paneles.
- ~~Clave de bots para saltar los límites~~ — **descartada al planificar**: las rutas que usan los
  bots (`/parking/nearby`, `/parking/:id`, socket, `/tickets`, `/tickets/close`) no tienen límite de
  peticiones, y el login (que sí lo tiene) lo hacen solo ~8 dueños de demo. Sin clave, no existe
  ninguna forma de saltarse los límites, tampoco en producción. Se quita `DEMO_BOT_KEY`.
- Al cerrarse (Ctrl+C) cierra sus conexiones y cobra los tickets abiertos que creó.

## Queda al implementador
Cadencia exacta de llegadas/salidas, diseño visual del gráfico, distribución de estacionamientos en
el mapa de Curicó.
