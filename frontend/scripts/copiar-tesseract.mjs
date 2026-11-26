// Copia a public/tesseract/ los archivos que tesseract.js descarga al iniciar (worker, núcleo wasm y
// modelo de idioma). Así el lector de patentes los sirve desde nuestro propio sitio y nunca desde un
// CDN de terceros. Se ejecuta en postinstall; la carpeta está en .gitignore.
import { cpSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(raiz, 'package.json'));
const destino = join(raiz, 'public', 'tesseract');

let base;
try {
  base = {
    tesseract: dirname(require.resolve('tesseract.js/package.json')),
    core: dirname(require.resolve('tesseract.js-core/package.json')),
    eng: dirname(require.resolve('@tesseract.js-data/eng/package.json'))
  };
} catch {
  // Instalación sin estas dependencias (por ejemplo, solo de producción del backend): nada que copiar.
  console.warn('[copiar-tesseract] tesseract.js no está instalado; se omite.');
  process.exit(0);
}

rmSync(destino, { recursive: true, force: true });
mkdirSync(join(destino, 'core'), { recursive: true });
mkdirSync(join(destino, 'lang'), { recursive: true });

cpSync(join(base.tesseract, 'dist', 'worker.min.js'), join(destino, 'worker.min.js'));
// Solo las variantes LSTM con el wasm incluido (.wasm.js): el lector usa el motor LSTM (oem 1) y
// tesseract elige una de estas según el soporte SIMD del teléfono; las demás nunca se piden.
for (const f of readdirSync(base.core)) {
  if (/^tesseract-core-.*lstm\.wasm\.js$/.test(f)) cpSync(join(base.core, f), join(destino, 'core', f));
}
cpSync(join(base.eng, '4.0.0_best_int', 'eng.traineddata.gz'), join(destino, 'lang', 'eng.traineddata.gz'));
console.log('[copiar-tesseract] recursos copiados en public/tesseract');
