// Arriendos mensuales: el dueño arrienda un espacio por mes a un cliente (una o dos patentes). Con el
// arriendo vigente el auto entra y sale sin cobro y sin ocupar otro cupo, porque su cupo ya está
// asegurado. Cada pago mensual extiende `pagado_hasta` un mes y suma a la liquidación del dueño.
export const up = pgm => {
  pgm.sql(`
    CREATE TABLE arriendos_mensuales (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      estacionamiento_id UUID NOT NULL REFERENCES estacionamientos(id) ON DELETE CASCADE,
      cliente_nombre VARCHAR(120) NOT NULL,
      cliente_email VARCHAR(180),
      patente VARCHAR(12) NOT NULL,
      patente2 VARCHAR(12),
      valor_mensual NUMERIC(12,0) NOT NULL CHECK (valor_mensual > 0),
      inicio DATE NOT NULL,
      pagado_hasta DATE,
      estado VARCHAR(10) NOT NULL DEFAULT 'ACTIVO' CHECK (estado IN ('ACTIVO','TERMINADO')),
      terminado_en TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CHECK (patente2 IS NULL OR patente2 <> patente)
    );
    CREATE INDEX idx_arriendos_recinto ON arriendos_mensuales(estacionamiento_id, estado);
    CREATE UNIQUE INDEX uq_arriendo_patente_activa ON arriendos_mensuales(estacionamiento_id, patente) WHERE estado = 'ACTIVO';
    CREATE UNIQUE INDEX uq_arriendo_patente2_activa ON arriendos_mensuales(estacionamiento_id, patente2) WHERE estado = 'ACTIVO' AND patente2 IS NOT NULL;

    CREATE TABLE arriendo_pagos (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      arriendo_id UUID NOT NULL REFERENCES arriendos_mensuales(id) ON DELETE CASCADE,
      monto NUMERIC(12,0) NOT NULL CHECK (monto > 0),
      metodo_pago VARCHAR(20) NOT NULL CHECK (metodo_pago IN ('EFECTIVO','DEBITO','CREDITO','TRANSFERENCIA')),
      cubre_desde DATE NOT NULL,
      cubre_hasta DATE NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX idx_arriendo_pagos ON arriendo_pagos(arriendo_id, created_at);

    ALTER TABLE tickets ADD COLUMN arriendo_id UUID REFERENCES arriendos_mensuales(id) ON DELETE SET NULL;
    ALTER TABLE tickets DROP CONSTRAINT IF EXISTS tickets_metodo_pago_check;
    ALTER TABLE tickets ADD CONSTRAINT tickets_metodo_pago_check CHECK (metodo_pago IN ('EFECTIVO','DEBITO','CREDITO','MENSUAL'));

    ALTER TABLE liquidaciones ADD COLUMN cobrado_arriendos NUMERIC(14,0) NOT NULL DEFAULT 0;
    ALTER TABLE liquidaciones ADD COLUMN cantidad_arriendos INTEGER NOT NULL DEFAULT 0;
  `);
};

export const down = false;
