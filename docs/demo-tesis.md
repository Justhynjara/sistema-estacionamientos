# Día de la tesis: demo en vivo

## Una vez (preparación)
1. GitHub → Settings → Secrets and variables → Actions → **New repository secret**:
   `DEMO_SEMILLA` = el valor de `DEMO_SEMILLA` en `backend/scripts/demo/.env.demo` (local, no está en git).
2. Crear `backend/scripts/demo/.env.flujo` (ignorado por git) con dos líneas:
   ```
   DATABASE_URL=<cadena de conexión de producción: Neon → proyecto sistema-estacionamientos → Connect>
   DEMO_SEMILLA=<el mismo valor del paso 1>
   ```

## Antes de presentar
1. Crear la cuenta del flujo de autos en producción:
   `cd backend && node scripts/demo/flujo.mjs crear`
   (crea "Estacionamientos Centro Curicó" con 5 estacionamientos)
2. Entrar al panel de administración → pestaña **En vivo** → **Reiniciar máximo**.

## Durante la presentación
GitHub → **Actions → "Prueba de carga en vivo" → Run workflow**:
- sitio: `produccion` · visitantes: `300` · minutos: los que dure la demo · autos: ✅

Se ven subir los conectados, el gráfico y "Dónde están"; en el mapa de Curicó los cupos de esos 5
estacionamientos bajan y suben con autos que entran y se cobran. Para cortar antes: **Cancel workflow**
(cobra los autos que queden dentro).

## Al terminar
`cd backend && node scripts/demo/flujo.mjs borrar` — elimina la cuenta, sus estacionamientos y todos
sus tickets. Producción queda como antes.

> Sugerencia para el jurado: presentarlo como "prueba de carga y simulación de flujo vehicular".
