// Cobranza de liquidaciones: vencimiento (emisión + 10 días, cláusula séptima), registro de cada aviso
// enviado (uno por dueño, mes y tipo) y la marca de los estacionamientos suspendidos por no pago, para
// reactivar al pagar solo esos y no los que el administrador desactivó a mano.
export const up = pgm => {
  pgm.sql(`
    ALTER TABLE estacionamientos ADD COLUMN suspendido_por_deuda BOOLEAN NOT NULL DEFAULT FALSE;

    ALTER TABLE liquidaciones ADD COLUMN vence_en DATE;
    UPDATE liquidaciones SET vence_en = (created_at AT TIME ZONE 'America/Santiago')::date + 10;

    CREATE TABLE avisos_cobro (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      cliente_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
      periodo DATE NOT NULL CHECK (EXTRACT(DAY FROM periodo) = 1),
      tipo VARCHAR(20) NOT NULL CHECK (tipo IN ('PREAVISO','VENCE_PRONTO','VENCIMIENTO','AVISO_SUSPENSION','SUSPENDIDO')),
      creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (cliente_id, periodo, tipo)
    );
  `);
};

export const down = false;
