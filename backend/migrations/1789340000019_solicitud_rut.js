// RUT de quien postula (y de su empresa, si postula por una), para completar el contrato del
// dueño sin que tenga que escribirlos otra vez al firmar. Opcionales: las postulaciones antiguas
// no los tienen.
export const up = pgm => {
  pgm.addColumns('solicitudes_cliente', {
    rut_solicitante: { type: 'varchar(12)' },
    razon_social: { type: 'varchar(150)' },
    rut_empresa: { type: 'varchar(12)' }
  });
};

export const down = pgm => {
  pgm.dropColumns('solicitudes_cliente', ['rut_solicitante', 'razon_social', 'rut_empresa']);
};
