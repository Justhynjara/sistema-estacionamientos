# Lector de patente con cámara (cajero) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** En "Emitir ticket", un botón abre la cámara trasera, lee la placa con OCR en el teléfono y rellena el campo de patente para que el cajero la confirme.

**Architecture:** Lógica pura de limpieza/corrección de formato en `utils/patenteOcr.js` (probada con Vitest). Componente `PatenteScanner.jsx` que maneja cámara + recuadro + tesseract.js cargado con import dinámico y con worker/núcleo/modelo servidos desde `public/tesseract/`. `ClientePanel.jsx` solo agrega el botón y recibe el resultado.

**Tech Stack:** React 18 + Vite 6, Vitest + Testing Library, tesseract.js 7.0.0, @tesseract.js-data/eng 1.0.0.

**Spec:** `docs/superpowers/specs/2026-11-23-patente-camara-design.md`

## Global Constraints

- Solo la pantalla "Emitir ticket" de `ClientePanel.jsx`; el backend no cambia.
- Nada se emite automáticamente: la lectura solo rellena el campo; emitir sigue siendo "Confirmar emisión".
- Formatos válidos: `BBBB12` (4 letras + 2 dígitos) o `AB1234` (2 letras + 4 dígitos). El campo se rellena sin guiones ni puntos.
- Se acepta una lectura cuando el mismo resultado sale **2 veces seguidas**.
- tesseract.js se importa dinámicamente (no entra al bundle principal) y **nunca** se descarga de un CDN: `workerPath`, `corePath` y `langPath` apuntan a `/tesseract/...` (respetando `import.meta.env.BASE_URL`).
- `public/tesseract/` se genera con un script en `postinstall`; no se commitean binarios (va al `.gitignore`).
- Textos en español, con los mismos mensajes de permiso de cámara que `QRScanner.jsx`.
- Commits: solo los archivos de cada tarea; nunca `backend/src/validation/parking.schema.js` ni los no rastreados ajenos. Firma `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. Placa vieja de 2 letras + 4 dígitos leída con confusión (`A8 1234` → `AB1234`, no `A81234`): el ajuste usa el patrón por posición. → test en Task 1.
2. OCR devuelve basura o texto parcial (`CL`, `CHILE`, 3 caracteres): no debe rellenar nada. → test en Task 1.
3. Texto con la palabra "CHILE" o separadores pegados a la patente (`BB·CD·12 CHILE`): se extrae la patente. → test en Task 1.
4. El cajero cierra el lector a mitad de una lectura: la cámara se apaga y el worker se termina, sin `setState` tras desmontar. → test en Task 2.
5. Navegador sin cámara o permiso denegado: mensaje claro y el campo sigue editable a mano. → test en Task 2.

---

### Task 1: Normalizar la lectura OCR al formato chileno

**Files:**
- Create: `frontend/src/utils/patenteOcr.js`
- Test: `frontend/src/utils/patenteOcr.test.js`

**Interfaces:**
- Produces: `extraerPatente(texto: string) => string | null` — devuelve `'BBCD12'` / `'AB1234'` o `null`.
- Produces: `class Estabilizador { constructor(repeticiones = 2); agregar(p: string|null): string|null; reiniciar(): void }` — `agregar` devuelve la patente cuando llegó igual `repeticiones` veces seguidas; un `null` o una distinta reinicia la cuenta.

- [ ] **Step 1: Write the failing tests**

```js
import { describe, it, expect } from 'vitest';
import { extraerPatente, Estabilizador } from './patenteOcr.js';

describe('extraerPatente', () => {
  it('acepta los dos formatos chilenos', () => {
    expect(extraerPatente('BBCD12')).toBe('BBCD12');
    expect(extraerPatente('AB1234')).toBe('AB1234');
  });
  it('quita separadores y la palabra CHILE', () => {
    expect(extraerPatente('BB·CD·12')).toBe('BBCD12');
    expect(extraerPatente('bb-cd 12\nCHILE')).toBe('BBCD12');
  });
  it('corrige confusiones según la posición', () => {
    expect(extraerPatente('BBCDI2')).toBe('BBCD12');   // I en zona de dígitos → 1
    expect(extraerPatente('8BCD12')).toBe('BBCD12');   // 8 en zona de letras → B
    expect(extraerPatente('A8 1234')).toBe('AB1234');  // formato antiguo
    expect(extraerPatente('ABI2O4')).toBe('AB1204');
  });
  it('rechaza lo que no es una patente', () => {
    for (const t of ['', 'CL', 'CHILE', 'ABC', '123456', 'ABCDEFGH']) expect(extraerPatente(t)).toBeNull();
  });
});

describe('Estabilizador', () => {
  it('confirma tras dos lecturas iguales seguidas', () => {
    const e = new Estabilizador();
    expect(e.agregar('BBCD12')).toBeNull();
    expect(e.agregar('BBCD12')).toBe('BBCD12');
  });
  it('una lectura distinta o vacía reinicia la cuenta', () => {
    const e = new Estabilizador();
    e.agregar('BBCD12'); expect(e.agregar('BBCD13')).toBeNull();
    expect(e.agregar(null)).toBeNull(); expect(e.agregar('BBCD13')).toBeNull();
    expect(e.agregar('BBCD13')).toBe('BBCD13');
  });
});
```

- [ ] **Step 2: Run to verify it fails** — `cd frontend && npx vitest run src/utils/patenteOcr.test.js` → FAIL (módulo no existe).

- [ ] **Step 3: Implement `extraerPatente` y `Estabilizador`**

Algoritmo: pasar a mayúsculas, quitar `CHILE`, dejar solo `[A-Z0-9]`. Recorrer cada ventana de 6 caracteres del resultado (de izquierda a derecha) y probar los patrones `LLLLDD` y `LLDDDD`: en posiciones de letra mapear `0→O 1→I 2→Z 4→A 5→S 6→G 7→T 8→B`, en posiciones de dígito mapear `O→0 Q→0 D→0 I→1 L→1 Z→2 A→4 S→5 G→6 T→7 B→8`; la ventana vale si tras mapear cumple el patrón, con estas reglas: en `LLLLDD` (patente nueva) ninguna letra puede ser vocal; como máximo 2 sustituciones por ventana; y el bloque de letras debe conservar al menos una letra original (así `123456` no se vuelve `IZ3456`). Si ambos patrones valen, gana el de menos sustituciones (empate → `LLLLDD`). Devolver la primera ventana válida o `null`.

- [ ] **Step 4: Run tests** — mismo comando → PASS.

- [ ] **Step 5: Commit** — `git add frontend/src/utils/patenteOcr.js frontend/src/utils/patenteOcr.test.js` y `git commit -m "feat: normaliza lecturas OCR al formato de patente chileno"`.

### Task 2: Componente `PatenteScanner` con tesseract.js autoalojado

**Files:**
- Modify: `frontend/package.json` (deps `tesseract.js@7.0.0`, `@tesseract.js-data/eng@1.0.0`; script `"postinstall": "node scripts/copiar-tesseract.mjs"`)
- Create: `frontend/scripts/copiar-tesseract.mjs`
- Modify: `.gitignore` (`frontend/public/tesseract/`)
- Create: `frontend/src/PatenteScanner.jsx`
- Test: `frontend/src/PatenteScanner.test.jsx`

**Interfaces:**
- Consumes: `extraerPatente`, `Estabilizador` (Task 1).
- Produces: `<PatenteScanner onResult={(patente: string) => void} onClose={() => void} />` — llama `onResult` una sola vez con la patente confirmada; al desmontar detiene la cámara y hace `worker.terminate()`.

- [ ] **Step 1: Instalar y copiar recursos** — `npm install tesseract.js@7.0.0 @tesseract.js-data/eng@1.0.0`. El script copia a `public/tesseract/`: `node_modules/tesseract.js/dist/worker.min.js`, todos los `tesseract-core*.wasm*` / `.js` de `node_modules/tesseract.js-core/`, y `eng.traineddata.gz` (variante `4.0.0_best_int`) de `@tesseract.js-data/eng` a `public/tesseract/lang/`. Verificar: `ls public/tesseract public/tesseract/lang` muestra los archivos.

- [ ] **Step 2: Write the failing tests** (mockear `tesseract.js` con `vi.mock` y `navigator.mediaDevices.getUserMedia`)

```js
it('muestra el mensaje de permiso denegado', async () => {
  getUserMedia.mockRejectedValue(Object.assign(new Error(), { name: 'NotAllowedError' }));
  render(<PatenteScanner onResult={vi.fn()} onClose={vi.fn()} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('No diste permiso para usar la cámara');
});
it('sin mediaDevices avisa que el navegador no permite la cámara', ...);
it('llama onResult una vez cuando la misma patente se lee dos veces', async () => {
  recognize.mockResolvedValue({ data: { text: 'BB·CD·12' } });
  // avanzar timers dos ciclos → onResult('BBCD12') llamado 1 vez
});
it('al desmontar detiene la cámara y termina el worker', async () => {
  // unmount → track.stop y worker.terminate llamados
});
it('el botón Cerrar llama onClose', ...);
```

- [ ] **Step 3: Run to verify they fail** — `npx vitest run src/PatenteScanner.test.jsx` → FAIL.

- [ ] **Step 4: Implement `PatenteScanner.jsx`**

Misma estructura y mensajes de error que `QRScanner.jsx` (card, título "Leer patente con cámara", botón Cerrar, `<video muted playsInline>`). Sobre el video, un recuadro horizontal (proporción ~ 3,4:1, 80 % del ancho, centrado) dibujado con CSS. Worker: `createWorker('eng', 1, { workerPath, corePath, langPath, gzip: true })` con rutas `${import.meta.env.BASE_URL}tesseract/...`, y `setParameters({ tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', tessedit_pageseg_mode: '7' })`. Bucle con `setTimeout` cada 700 ms (no `requestAnimationFrame`; sin solapar lecturas): recortar al canvas solo la zona del recuadro, escala de grises + umbral, `worker.recognize(canvas)`, pasar por `extraerPatente` y `Estabilizador`; al confirmar, llamar `onResult` y parar el bucle. Mientras carga el modelo mostrar "Preparando lector…". Ayuda: "Encuadra la placa dentro del recuadro, con buena luz."

- [ ] **Step 5: Run tests** → PASS. `npm run build` termina sin errores y tesseract queda en un chunk aparte (no en `index-*.js`).

- [ ] **Step 6: Commit** — package.json, package-lock.json, script, `.gitignore`, componente y test: `git commit -m "feat: lector de patente con cámara usando tesseract.js autoalojado"`.

### Task 3: Integrarlo en "Emitir ticket"

**Files:**
- Modify: `frontend/src/ClientePanel.jsx:465-485` (bloque `emitiendo`)
- Test: `frontend/src/ClientePanel.test.jsx`

**Interfaces:**
- Consumes: `<PatenteScanner onResult onClose />` (Task 2), cargado con `React.lazy` para no arrastrar el componente al bundle del panel.

- [ ] **Step 1: Write the failing tests** (mockear `./PatenteScanner.jsx` con un componente que expone un botón "simular lectura" que llama `onResult('BBCD12')`)

```js
it('el botón Leer con cámara abre el lector y rellena la patente', async () => {
  // abrir "Emitir ticket", click "Leer con cámara", click "simular lectura"
  expect(screen.getByLabelText('Patente del vehículo')).toHaveValue('BBCD12');
  expect(screen.getByText(/Leída con cámara — revisa antes de emitir/)).toBeInTheDocument();
  expect(api.post).not.toHaveBeenCalled(); // no emite solo
});
it('editar la patente a mano quita el aviso de lectura por cámara', ...);
```

- [ ] **Step 2: Run to verify they fail** — `npx vitest run src/ClientePanel.test.jsx` → FAIL.

- [ ] **Step 3: Implement** — en el estado `emitiendo` agregar `escaneando: boolean` y `leidaConCamara: boolean`. Botón secundario `<Icon name="camera" /> Leer con cámara` junto al input. Con `escaneando`, renderizar `<Suspense><PatenteScanner …/></Suspense>`; `onResult` hace `setEmitiendo(e => ({ ...e, patente, escaneando: false, leidaConCamara: true, error: '' }))`. Bajo el input, si `leidaConCamara`, `<p className="muted small" role="status">Leída con cámara — revisa antes de emitir</p>`; el `onChange` manual lo pone en `false`.

- [ ] **Step 4: Run all frontend tests** — `npx vitest run` → todo PASS.

- [ ] **Step 5: Verificar en el navegador** — con Docker arriba, iniciar sesión como `cliente@demo.cl` en localhost, abrir "Emitir ticket", pulsar "Leer con cámara": el panel del navegador no tiene cámara, así que debe aparecer el mensaje de error y el campo seguir editable. Cerrar el lector.

- [ ] **Step 6: Commit** — `git add frontend/src/ClientePanel.jsx frontend/src/ClientePanel.test.jsx` y `git commit -m "feat: botón para leer la patente con cámara al emitir un ticket"`.
