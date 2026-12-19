// 'YYYY-MM-DD' (fecha sin hora, como la guarda el servidor) → 'DD-MM-YYYY', sin pasar por Date
// para que la zona horaria del navegador no la corra un día.
export function fmtFechaCorta(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  return m ? `${m[3]}-${m[2]}-${m[1]}` : '—';
}
