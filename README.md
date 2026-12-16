# Sistema de Estacionamientos

Plataforma full-stack para administrar estacionamientos registrados, tickets con QR, reservas, pagos y cupos en tiempo real.

## 🌐 Demo en vivo
- Web: https://estacionamientos-web.onrender.com
- API: https://estacionamientos-api.onrender.com/health
- El acceso de dueños y administradores es con cuentas reales (no hay credenciales públicas). Los usuarios de ejemplo `cliente@demo.cl`, `admin@demo.cl` y `soporte@demo.cl` (clave `password`) existen **solo en entornos locales** con los datos de ejemplo (`docker compose up`); en producción deben estar desactivados o eliminados. Al arrancar, la API avisa en sus logs si detecta alguno con esa clave.

Desplegado en Render (backend + frontend) con base de datos Postgres en [Neon](https://neon.tech). El backend está en el plan gratuito de Render, por lo que puede tardar ~30-60s en despertar tras un período de inactividad.

## Stack
- React + Vite (web y empaquetado móvil Android vía Capacitor)
- Node.js + Express
- PostgreSQL (con migraciones versionadas vía `node-pg-migrate`)
- Socket.IO (disponibilidad en tiempo real)
- Docker Compose
- Webpay Plus (Transbank) para el micropago anti-fraude de reservas ($100 CLP). El cobro al cerrar un ticket lo hace el cajero directamente (efectivo o tarjeta en su propio POS), sin pasar por Webpay.
- Nodemailer para recuperación de contraseña

## Roles
- **USUARIO**: busca estacionamientos y disponibilidad sin necesidad de iniciar sesión, puede reservar un cupo con solo un código.
- **CLIENTE**: opera su(s) estacionamiento(s), emite y cobra tickets, valida reservas, y ve un dashboard de tickets/ingresos.
- **ADMIN**: registra establecimientos, usuarios y define el cupo máximo aprobado.

## Regla de cupos
El cliente no puede modificar `cupo_maximo`. La API valida permisos y las operaciones de entrada/salida usan transacciones PostgreSQL con bloqueo de fila.

## Configuración
1. Copia `.env.example` a `.env` en la raíz del proyecto y define contraseñas/secretos propios.
2. Copia `backend/.env.example` a `backend/.env` (usado para desarrollo local fuera de Docker).
3. (Opcional) Configura `SMTP_*` en `backend/.env` para enviar correos reales de recuperación de contraseña; si se omite, el enlace queda registrado en los logs del backend.
4. (Opcional) Configura `WEBPAY_COMMERCE_CODE`/`WEBPAY_API_KEY` con credenciales reales de Transbank; si se omiten, se usa el ambiente de integración/pruebas público que Transbank publica para desarrolladores.

## Ejecutar
```bash
docker compose up --build
```

Web: http://localhost:5173
API: http://localhost:3000/health

Las migraciones se aplican automáticamente al iniciar el backend.

## Tests
Los tests de backend requieren una base de datos accesible; se ejecutan dentro del contenedor para evitar conflictos con un PostgreSQL nativo que pueda estar escuchando en el puerto 5432 del host:
```bash
docker exec estacionamientos-backend npm test
```

### Pruebas de punta a punta (navegador real)
La carpeta `e2e/` usa [Playwright](https://playwright.dev) para recorrer en un navegador los flujos críticos: el dueño emite un ticket, el conductor ve su tiempo y monto al abrir el QR, el dueño cobra abriendo ese mismo enlace, y el admin elimina un usuario. Cada prueba crea sus propios datos y los borra al terminar. En GitHub corren solas (`.github/workflows/e2e.yml`) contra una base vacía.

Para correrlas en local hace falta la pila levantada (web + API + Postgres):
```bash
cd e2e && npm install
E2E_BASE_URL=http://localhost:5173 \
E2E_DATABASE_URL=postgres://USUARIO:CLAVE@127.0.0.1:5432/estacionamientos \
E2E_CHANNEL=msedge \
npx playwright test
```
`E2E_CHANNEL` usa un navegador ya instalado (`msedge` o `chrome`); sin él, Playwright usa su propio Chromium (`npx playwright install chromium`). Si tienes un PostgreSQL nativo en el puerto 5432, apunta `E2E_DATABASE_URL` a una base sin conflicto de puerto.

## Despliegue (producción)
- **Backend**: Render Web Service (Node), build `cd backend && npm install`, start `cd backend && npm start`. Las migraciones corren automáticamente al iniciar.
- **Frontend**: Render Static Site, build `cd frontend && npm install && npm run build`, publica `frontend/dist`.
- **Base de datos**: Postgres gratuito en Neon (no expira, a diferencia del plan gratuito de Postgres en Render que se borra a los 30 días).
- Variables de entorno configuradas en el dashboard de cada servicio de Render (no se suben al repo). Ver `backend/.env.example` para la lista completa.
- Cualquier push a `main` en GitHub redepliega automáticamente ambos servicios.

## Reportes y Jira
- **Quién reporta**: los dueños desde su sesión (botón «Reportar un problema», con «Mis reportes» y su estado) y los conductores, que usan la web sin cuenta, desde el mismo botón en la página pública (piden nombre y correo; también desde la vista del ticket, con el código prellenado).
- **Qué pasa**: el reporte se guarda primero en `reportes_soporte` y se crea un ticket en Jira Cloud con el resumen `[Conductor|Dueño] Categoría — asunto` y las etiquetas `estacionados`, `conductor`/`dueno` y la categoría. La persona recibe un correo con el número (por ejemplo `SOP-12`).
- **Si Jira falla o no está configurado**: el reporte queda pendiente y un proceso lo reintenta cada 10 minutos (con espera creciente); nunca se crean dos tickets para el mismo reporte. El mismo proceso actualiza el estado (Recibido / En curso / Resuelto) de los reportes de los últimos 30 días.
- **Límites**: 5 reportes por hora por cuenta; 3 por hora por conexión en el formulario público, que además lleva un campo trampa contra bots.
- **Configurar**: crear un sitio gratuito de Jira Cloud con el correo de la empresa y un proyecto (por ejemplo «Soporte Estacionados», clave `SOP`); crear un token de API en id.atlassian.com; definir en el servicio de la API en Render `JIRA_BASE_URL` (p. ej. `https://<sitio>.atlassian.net`), `JIRA_EMAIL`, `JIRA_API_TOKEN` y `JIRA_PROJECT_KEY` (opcional `JIRA_ISSUE_TYPE`, por defecto `Task`). El token solo vive en Render.

## Empaquetado móvil (Android)
Ver [`frontend/android`](frontend/android) — proyecto Capacitor ya generado. Para reconstruir el APK tras cambios:
```bash
cd frontend
npm run android:build
```
Requiere Android SDK y un JDK 17+ (`JAVA_HOME` apuntando a él).

> Los secretos incluidos en `.env.example` son solo placeholders para desarrollo/demo — nunca los uses en producción.
