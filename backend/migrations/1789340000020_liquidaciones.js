// Liquidación mensual de cada dueño: lo que cobró en el mes, la comisión de Estacionados y el saldo.
// Se guarda fija al cerrar el mes, para que lo pagado coincida siempre con lo que se mostró.
export const up = pgm => {
  pgm.sql(`
    CREATE TABLE liquidaciones (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      cliente_id UUID REFERENCES usuarios(id) ON DELETE SET NULL,
      periodo DATE NOT NULL CHECK (EXTRACT(DAY FROM periodo) = 1),
      desde TIMESTAMPTZ NOT NULL,
      hasta TIMESTAMPTZ NOT NULL,
      cobrado_tickets NUMERIC(14,0) NOT NULL DEFAULT 0,
      cantidad_tickets INT NOT NULL DEFAULT 0,
      cobrado_reservas NUMERIC(14,0) NOT NULL DEFAULT 0,
      cantidad_reservas INT NOT NULL DEFAULT 0,
      ingresos NUMERIC(14,0) NOT NULL DEFAULT 0,
      porcentaje NUMERIC(5,2) NOT NULL,
      comision NUMERIC(14,0) NOT NULL DEFAULT 0,
      saldo NUMERIC(14,0) NOT NULL DEFAULT 0,
      estado VARCHAR(20) NOT NULL CHECK (estado IN ('PENDIENTE','PAGADA','A_FAVOR_DUENO','TRANSFERIDA','SIN_MOVIMIENTO')),
      detalle JSONB NOT NULL DEFAULT '[]'::jsonb,
      pagada_en TIMESTAMPTZ,
      marcada_por UUID REFERENCES usuarios(id) ON DELETE SET NULL,
      correo_enviado BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (cliente_id, periodo)
    );
    CREATE INDEX idx_liquidaciones_periodo ON liquidaciones(periodo);

    ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_tipo_check;
    ALTER TABLE payments ADD CONSTRAINT payments_tipo_check CHECK (tipo IN ('COBRO','RESERVA','LIQUIDACION'));
    ALTER TABLE payments ADD COLUMN liquidacion_id UUID REFERENCES liquidaciones(id) ON DELETE SET NULL;
    CREATE INDEX idx_payments_liquidacion ON payments(liquidacion_id);
    -- Pago de Webpay que saldó la liquidación: distingue la vuelta repetida de ese pago de un segundo pago que hay que anular.
    ALTER TABLE liquidaciones ADD COLUMN pagada_con UUID REFERENCES payments(id) ON DELETE SET NULL;
  `);
};

export const down = pgm => {
  pgm.sql(`
    ALTER TABLE liquidaciones DROP COLUMN IF EXISTS pagada_con;
    ALTER TABLE payments DROP COLUMN IF EXISTS liquidacion_id;
    DELETE FROM payments WHERE tipo='LIQUIDACION';
    ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_tipo_check;
    ALTER TABLE payments ADD CONSTRAINT payments_tipo_check CHECK (tipo IN ('COBRO','RESERVA'));
    DROP TABLE IF EXISTS liquidaciones;
  `);
};
