// Aviso de cobro arriba del panel del dueño: liquidación por vencer, vencida, aviso de suspensión o
// estacionamientos suspendidos. Lo urgente se anuncia como alerta; lo demás, como estado.
const ESTILO = {
  SUSPENDIDO: { cls: 'off', urgente: true },
  AVISO_SUSPENSION: { cls: 'off', urgente: true },
  VENCIMIENTO: { cls: 'warn', urgente: true },
  VENCE_PRONTO: { cls: 'warn', urgente: false },
  PENDIENTE: { cls: 'info', urgente: false },
  PREAVISO: { cls: 'info', urgente: false }
};

export default function AvisoCobro({ aviso, onIrAPagar }) {
  if (!aviso) return null;
  const e = ESTILO[aviso.tipo] || ESTILO.PENDIENTE;
  return (
    <div className={`aviso-cobro badge ${e.cls}`} role={e.urgente ? 'alert' : 'status'}>
      <span>{aviso.texto}</span>
      {aviso.tipo !== 'PREAVISO' && <button type="button" className="small" onClick={onIrAPagar}>Ir a pagar</button>}
    </div>
  );
}
