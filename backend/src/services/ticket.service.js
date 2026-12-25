import { ErrorNegocio } from '../utils/errores.js';
import { pool } from '../config/database.js';
import { generateQR } from '../utils/generateQR.js';
import { getIO } from '../sockets/io.js';
import { calcularTarifa } from '../utils/tarifa.js';
import { firmarCotizacion, verificarCotizacion } from '../utils/cotizacion.js';
import { motivoNoReservable } from '../utils/horario.js';
import { arriendoDePatente } from './arriendo.service.js';

const RESERVATION_TTL_MIN_DEFAULT = 10;

export async function getReservationTtlMin(){
  const r=await pool.query(`SELECT valor FROM parametros_sistema WHERE clave='reserva_ttl_min'`);
  const min=Number(r.rows[0]?.valor);
  return Number.isFinite(min) && min>0 ? min : RESERVATION_TTL_MIN_DEFAULT;
}

// db: la conexión de la transacción en curso, si la hay. Pedir otra al pool desde dentro de una
// transacción agotaba el pool con cobros simultáneos y colgaba la API (ver tickets.test.js).
export async function calcularMonto(ticketId, fechaEntrada, precioMinuto, tarifaMinima, ahora=Date.now(), tarifasHorario=null, db=pool){
  const {minutos,bruto}=calcularTarifa(fechaEntrada,precioMinuto,tarifaMinima,ahora,tarifasHorario);
  const dep=await db.query(
    `SELECT monto FROM payments WHERE ticket_id=$1 AND tipo='RESERVA' AND estado='APROBADO' LIMIT 1`,
    [ticketId]
  );
  const descuento=dep.rowCount ? Number(dep.rows[0].monto) : 0;
  const monto=Math.max(0, bruto-descuento);
  return { minutos, bruto, descuento, monto };
}

export function emitCupos(estacionamientoId, cuposDisponibles, cupoMaximo){
  const io = getIO();
  if(!io) return;
  io.to(`parking:${estacionamientoId}`).emit('cuposActualizados', {
    estacionamiento_id: estacionamientoId,
    cupos_disponibles: cuposDisponibles,
    cupo_maximo: cupoMaximo
  });
}

// Un vehículo no puede estar dos veces dentro del mismo recinto: emitir otro ticket (o pagar otra
// reserva) con una patente que ya tiene uno vigente consumía un cupo de más.
export async function exigirPatenteLibre(db, estacionamientoId, patente){
  if(!patente) return;
  const r=await db.query(
    `SELECT estado FROM tickets WHERE estacionamiento_id=$1 AND patente=$2 AND estado IN ('ACTIVO','RESERVADO') LIMIT 1`,
    [estacionamientoId, patente]
  );
  if(r.rowCount) throw new ErrorNegocio(r.rows[0].estado === 'ACTIVO'
    ? `La patente ${patente} ya tiene un ticket activo en este estacionamiento`
    : `La patente ${patente} ya tiene una reserva vigente en este estacionamiento`);
}

// Con arriendo mensual vigente, el auto entra a su cupo ya asegurado: no descuenta otro y la salida
// será de $0. Con el arriendo vencido entra como cualquier auto (se cobra), y se avisa al dueño.
export async function createTicket(estacionamientoId, patente, clienteId){
  const client=await pool.connect();
  try {
    await client.query('BEGIN');
    const p=await client.query(
      'SELECT * FROM estacionamientos WHERE id=$1 AND estado=true FOR UPDATE',
      [estacionamientoId]
    );
    if(!p.rowCount) throw new ErrorNegocio('Estacionamiento no encontrado');
    if(p.rows[0].cliente_id !== clienteId) throw new ErrorNegocio('Este estacionamiento no te pertenece');
    const arriendo=await arriendoDePatente(client, estacionamientoId, patente);
    const mensual=arriendo?.vigente ? arriendo : null;
    if(!mensual && p.rows[0].cupos_disponibles <= 0) throw new ErrorNegocio('Sin cupos disponibles');
    await exigirPatenteLibre(client, estacionamientoId, patente);
    if(mensual){
      const dentro=await client.query(
        `SELECT patente FROM tickets WHERE arriendo_id=$1 AND estado='ACTIVO' LIMIT 1`, [mensual.id]);
      if(dentro.rowCount) throw new ErrorNegocio(`El otro vehículo de este arriendo (${dentro.rows[0].patente}) ya está dentro`);
    }

    const qr=generateQR();
    const t=await client.query(
      `INSERT INTO tickets(estacionamiento_id,codigo_qr,patente,arriendo_id)
       VALUES($1,$2,$3,$4) RETURNING *`, [estacionamientoId,qr,patente || null,mensual?.id || null]
    );
    const upd=mensual ? null : await client.query(
      'UPDATE estacionamientos SET cupos_disponibles=cupos_disponibles-1 WHERE id=$1 RETURNING cupos_disponibles,cupo_maximo',
      [estacionamientoId]
    );
    await client.query('COMMIT');
    if(upd) emitCupos(estacionamientoId, upd.rows[0].cupos_disponibles, upd.rows[0].cupo_maximo);
    const ticket=t.rows[0];
    if(arriendo) ticket.arriendo={
      estado: arriendo.vigente ? 'VIGENTE' : 'VENCIDO',
      cliente_nombre: arriendo.cliente_nombre,
      pagado_hasta: arriendo.pagado_hasta
    };
    return ticket;
  } catch(e){ await client.query('ROLLBACK'); throw e; }
  finally { client.release(); }
}

// Con el panel de un recinto abierto, un QR de otro recinto del mismo dueño no se cobra ni se valida ahí.
function exigirRecinto(row, estacionamientoId){
  if(estacionamientoId && row.estacionamiento_id !== estacionamientoId)
    throw new ErrorNegocio(`Este ticket no corresponde a este estacionamiento: es de «${row.estacionamiento_nombre}».`);
}

export async function closeTicket(qr, clienteId, metodoPago, cotizacion=null, estacionamientoId=null){
  const client=await pool.connect();
  try {
    await client.query('BEGIN');
    const t=await client.query(
      `SELECT t.*, e.precio_minuto, e.tarifa_minima, e.tarifas_horario, e.cupo_maximo, e.cliente_id, e.nombre AS estacionamiento_nombre, e.direccion AS estacionamiento_direccion
       FROM tickets t JOIN estacionamientos e ON e.id=t.estacionamiento_id
       WHERE t.codigo_qr=$1 AND t.estado='ACTIVO' FOR UPDATE`, [qr]
    );
    if(!t.rowCount) throw new ErrorNegocio('Ticket activo no encontrado');
    const row=t.rows[0];
    if(row.cliente_id !== clienteId) throw new ErrorNegocio('Este ticket no pertenece a uno de tus estacionamientos');
    exigirRecinto(row, estacionamientoId);
    if(row.arriendo_id) return await cerrarMensual(client,row);
    if(metodoPago==='MENSUAL') throw new ErrorNegocio('Este vehículo no tiene arriendo mensual: elige efectivo, débito o crédito');
    const actual=await calcularMonto(row.id,row.fecha_entrada,row.precio_minuto,row.tarifa_minima,undefined,row.tarifas_horario,client);
    // Si el dueño cotizó hace poco, se cobra lo que le dijo al cliente; nunca más que el cálculo
    // actual (p. ej. si el admin bajó la tarifa entremedio).
    const honrada=verificarCotizacion(cotizacion,qr);
    const monto=honrada ? Math.min(honrada.monto,actual.monto) : actual.monto;
    const descuento=honrada ? honrada.descuento : actual.descuento;
    await client.query(
      `UPDATE tickets SET fecha_salida=NOW(), estado='CERRADO', monto=$1, metodo_pago=$2 WHERE id=$3`,
      [monto,metodoPago,row.id]
    );
    const upd=await client.query(
      `UPDATE estacionamientos
       SET cupos_disponibles=LEAST(cupo_maximo,cupos_disponibles+1)
       WHERE id=$1 RETURNING cupos_disponibles,cupo_maximo`, [row.estacionamiento_id]
    );
    await client.query('COMMIT');
    emitCupos(row.estacionamiento_id, upd.rows[0].cupos_disponibles, upd.rows[0].cupo_maximo);
    return {...row,monto,descuentoReserva:descuento,estado:'CERRADO',metodo_pago:metodoPago};
  } catch(e){ await client.query('ROLLBACK'); throw e; }
  finally { client.release(); }
}

// Salida de un auto con arriendo mensual: $0 y método MENSUAL. El cupo sigue asegurado para el
// arrendatario, salvo que el arriendo se haya terminado mientras estaba dentro.
async function cerrarMensual(client,row){
  await client.query(
    `UPDATE tickets SET fecha_salida=NOW(), estado='CERRADO', monto=0, metodo_pago='MENSUAL' WHERE id=$1`, [row.id]);
  const a=await client.query(`SELECT estado FROM arriendos_mensuales WHERE id=$1`, [row.arriendo_id]);
  const upd=a.rows[0]?.estado==='ACTIVO' ? null : await client.query(
    `UPDATE estacionamientos SET cupos_disponibles=LEAST(cupo_maximo,cupos_disponibles+1)
     WHERE id=$1 RETURNING cupos_disponibles,cupo_maximo`, [row.estacionamiento_id]);
  await client.query('COMMIT');
  if(upd) emitCupos(row.estacionamiento_id, upd.rows[0].cupos_disponibles, upd.rows[0].cupo_maximo);
  return {...row,monto:0,descuentoReserva:0,estado:'CERRADO',metodo_pago:'MENSUAL'};
}

export async function quoteTicket(qr, clienteId, estacionamientoId=null){
  const t=await pool.query(
    `SELECT t.*, e.precio_minuto, e.tarifa_minima, e.tarifas_horario, e.cliente_id, e.nombre AS estacionamiento_nombre, e.direccion AS estacionamiento_direccion
     FROM tickets t JOIN estacionamientos e ON e.id=t.estacionamiento_id
     WHERE t.codigo_qr=$1 AND t.estado='ACTIVO'`, [qr]
  );
  if(!t.rowCount) throw new ErrorNegocio('Ticket activo no encontrado');
  const row=t.rows[0];
  if(row.cliente_id !== clienteId) throw new ErrorNegocio('Este ticket no pertenece a uno de tus estacionamientos');
  exigirRecinto(row, estacionamientoId);
  if(row.arriendo_id){
    const minutos=Math.max(0,Math.ceil((Date.now()-new Date(row.fecha_entrada).getTime())/60000));
    return {...row, monto:0, minutos, descuentoReserva:0, mensual:true};
  }
  const {monto,descuento,minutos}=await calcularMonto(row.id,row.fecha_entrada,row.precio_minuto,row.tarifa_minima,undefined,row.tarifas_horario);
  const {token,expira}=firmarCotizacion({codigo_qr:row.codigo_qr,monto,descuento,minutos});
  return {...row, monto, minutos, descuentoReserva:descuento, cotizacion:token, cotizacion_expira:expira};
}

export async function activeTickets(clienteId, estacionamientoId){
  const r=await pool.query(
    `SELECT t.id,t.codigo_qr,t.patente,t.fecha_entrada,t.estado,t.reserva_expira,
            e.id AS estacionamiento_id,e.nombre AS estacionamiento_nombre,e.precio_minuto,e.tarifa_minima,e.tarifas_horario
     FROM tickets t JOIN estacionamientos e ON e.id=t.estacionamiento_id
     WHERE e.cliente_id=$1 AND t.estado IN ('ACTIVO','RESERVADO')
       AND ($2::uuid IS NULL OR t.estacionamiento_id=$2)
     ORDER BY t.estado DESC, t.fecha_entrada ASC`,
    [clienteId, estacionamientoId || null]
  );
  return r.rows;
}

// clienteId: en la reserva manual del dueño, el estacionamiento debe ser suyo. La reserva que nace de
// un micropago aprobado (confirmPayment) no lo pasa: ahí la hace el conductor, no un dueño.
export async function reserveTicket(estacionamientoId, patente, clienteId=null){
  const ttlMin=await getReservationTtlMin();
  const client=await pool.connect();
  try {
    await client.query('BEGIN');
    const p=await client.query(
      'SELECT * FROM estacionamientos WHERE id=$1 AND estado=true FOR UPDATE',
      [estacionamientoId]
    );
    if(!p.rowCount) throw new ErrorNegocio('Estacionamiento no encontrado');
    if(clienteId && p.rows[0].cliente_id !== clienteId) throw new ErrorNegocio('Este estacionamiento no te pertenece');
    const cerrado=motivoNoReservable(p.rows[0].horario, ttlMin);
    if(cerrado) throw new ErrorNegocio(cerrado);
    if(p.rows[0].cupos_disponibles <= 0) throw new ErrorNegocio('Sin cupos disponibles');
    await exigirPatenteLibre(client, estacionamientoId, patente);

    const qr=generateQR();
    const expira=new Date(Date.now()+ttlMin*60000);
    const t=await client.query(
      `INSERT INTO tickets(estacionamiento_id,codigo_qr,patente,estado,reserva_expira)
       VALUES($1,$2,$3,'RESERVADO',$4) RETURNING *`, [estacionamientoId,qr,patente || null,expira]
    );
    const upd=await client.query(
      'UPDATE estacionamientos SET cupos_disponibles=cupos_disponibles-1 WHERE id=$1 RETURNING cupos_disponibles,cupo_maximo',
      [estacionamientoId]
    );
    await client.query('COMMIT');
    emitCupos(estacionamientoId, upd.rows[0].cupos_disponibles, upd.rows[0].cupo_maximo);
    return t.rows[0];
  } catch(e){ await client.query('ROLLBACK'); throw e; }
  finally { client.release(); }
}

export async function getReservaPublica(qr){
  const r=await pool.query(
    `SELECT t.codigo_qr,t.patente,t.estado,t.reserva_expira,
            e.nombre AS estacionamiento_nombre,e.direccion AS estacionamiento_direccion,
            e.latitud,e.longitud
     FROM tickets t JOIN estacionamientos e ON e.id=t.estacionamiento_id
     WHERE t.codigo_qr IN ($1, lower($1)) AND t.estado IN ('RESERVADO','ACTIVO')`, [qr]
  );
  if(!r.rowCount) throw new ErrorNegocio('Reserva no encontrada o ya expiró');
  return { ...r.rows[0], ahora: new Date().toISOString() };
}

// Vista pública del ticket: la ve quien escanea el QR con la cámara del teléfono (normalmente el
// conductor). El código es aleatorio de 144 bits, así que conocerlo equivale a ser el portador del
// ticket. Solo se exponen datos del propio ticket y de la tarifa, nada del dueño ni de otros tickets.
export async function getTicketPublico(qr){
  const r=await pool.query(
    `SELECT t.id,t.codigo_qr,t.patente,t.estado,t.fecha_entrada,t.fecha_salida,t.reserva_expira,t.monto,
            e.nombre AS estacionamiento_nombre,e.direccion AS estacionamiento_direccion,
            e.precio_minuto,e.tarifa_minima,e.tarifas_horario
     FROM tickets t JOIN estacionamientos e ON e.id=t.estacionamiento_id
     -- Los códigos se generan en minúsculas: uno transcrito a mano en mayúsculas también se encuentra.
     WHERE t.codigo_qr IN ($1, lower($1))`, [qr]
  );
  if(!r.rowCount) throw new ErrorNegocio('Ticket no encontrado');
  const row=r.rows[0];
  const ahora=Date.now();
  const res={
    codigo_qr:row.codigo_qr,
    estado:row.estado,
    patente:row.patente,
    estacionamiento_nombre:row.estacionamiento_nombre,
    estacionamiento_direccion:row.estacionamiento_direccion,
    precio_minuto:Number(row.precio_minuto),
    tarifa_minima:Number(row.tarifa_minima),
    tarifas_horario:row.tarifas_horario,
    fecha_entrada:row.fecha_entrada,
    fecha_salida:row.fecha_salida,
    reserva_expira:row.reserva_expira,
    ahora:new Date(ahora).toISOString()
  };
  // Una reserva también muestra lo acumulado: su tiempo corre desde que se pagó.
  if(row.estado==='ACTIVO' || row.estado==='RESERVADO'){
    const {minutos,bruto,descuento,monto}=await calcularMonto(row.id,row.fecha_entrada,row.precio_minuto,row.tarifa_minima,ahora,row.tarifas_horario);
    return {...res,minutos,bruto,descuentoReserva:descuento,monto};
  }
  if(row.estado==='CERRADO'){
    const minutos=Math.max(1,Math.ceil((new Date(row.fecha_salida)-new Date(row.fecha_entrada))/60000));
    return {...res,minutos,monto:row.monto!=null?Number(row.monto):null};
  }
  return res;
}

export async function checkinTicket(qr, clienteId, estacionamientoId=null){
  const client=await pool.connect();
  try {
    await client.query('BEGIN');
    const t=await client.query(
      `SELECT t.*, e.cliente_id, e.nombre AS estacionamiento_nombre
       FROM tickets t JOIN estacionamientos e ON e.id=t.estacionamiento_id
       WHERE t.codigo_qr=$1 AND t.estado='RESERVADO' FOR UPDATE`, [qr]
    );
    if(!t.rowCount) throw new ErrorNegocio('Reserva no encontrada o ya utilizada');
    const row=t.rows[0];
    if(row.cliente_id !== clienteId) throw new ErrorNegocio('Esta reserva no pertenece a uno de tus estacionamientos');
    exigirRecinto(row, estacionamientoId);
    if(new Date(row.reserva_expira) < new Date()){
      await client.query(`UPDATE tickets SET estado='CANCELADO' WHERE id=$1`,[row.id]);
      const upd=await client.query(
        `UPDATE estacionamientos SET cupos_disponibles=LEAST(cupo_maximo,cupos_disponibles+1)
         WHERE id=$1 RETURNING cupos_disponibles,cupo_maximo`, [row.estacionamiento_id]
      );
      await client.query('COMMIT');
      emitCupos(row.estacionamiento_id, upd.rows[0].cupos_disponibles, upd.rows[0].cupo_maximo);
      throw new ErrorNegocio('La reserva expiró y el cupo fue liberado');
    }
    const upd=await client.query(
      // El tiempo se cobra desde que se pagó la reserva (fecha_entrada se fijó al crearla), no
      // desde la llegada: el cupo quedó apartado solo para este conductor desde ese momento.
      `UPDATE tickets SET estado='ACTIVO', reserva_expira=NULL WHERE id=$1 RETURNING *`,
      [row.id]
    );
    await client.query('COMMIT');
    return upd.rows[0];
  } catch(e){ await client.query('ROLLBACK'); throw e; }
  finally { client.release(); }
}

export async function releaseExpiredReservations(){
  const client=await pool.connect();
  try {
    await client.query('BEGIN');
    const expired=await client.query(
      `SELECT id,estacionamiento_id FROM tickets WHERE estado='RESERVADO' AND reserva_expira < NOW() FOR UPDATE`
    );
    for(const row of expired.rows){
      await client.query(`UPDATE tickets SET estado='CANCELADO' WHERE id=$1`,[row.id]);
      const upd=await client.query(
        `UPDATE estacionamientos SET cupos_disponibles=LEAST(cupo_maximo,cupos_disponibles+1)
         WHERE id=$1 RETURNING cupos_disponibles,cupo_maximo`, [row.estacionamiento_id]
      );
      emitCupos(row.estacionamiento_id, upd.rows[0].cupos_disponibles, upd.rows[0].cupo_maximo);
    }
    await client.query('COMMIT');
    return expired.rowCount;
  } catch(e){ await client.query('ROLLBACK'); throw e; }
  finally { client.release(); }
}

export function startReservationSweeper(logger){
  setInterval(() => {
    releaseExpiredReservations().catch(err => logger?.error({err}, 'Error liberando reservas expiradas'));
  }, 60000);
}

export async function ticketsDashboard(clienteId, estacionamientoId, fecha){
  // "Hoy" y los límites del día se calculan en la zona horaria de Chile, no en la del servidor
  // (Render/Neon corren en UTC): un ticket emitido de noche en Chile podía caer del lado
  // equivocado del corte UTC y el dueño veía $0 pese a tener ventas ese mismo día.
  const rango=await pool.query(
    `SELECT
       (COALESCE($1::date, (NOW() AT TIME ZONE 'America/Santiago')::date))::timestamp AT TIME ZONE 'America/Santiago' AS desde,
       (COALESCE($1::date, (NOW() AT TIME ZONE 'America/Santiago')::date) + INTERVAL '1 day')::timestamp AT TIME ZONE 'America/Santiago' AS hasta`,
    [fecha || null]
  );
  const {desde,hasta}=rango.rows[0];
  const params=[clienteId, estacionamientoId || null, desde, hasta];

  // Un auto puede entrar un día y pagar al siguiente: el detalle muestra los tickets que entraron o
  // se cobraron ese día, y lo cobrado se cuenta por la fecha del cobro (fecha_salida).
  // Las reservas que nunca llegaron (CANCELADO) o que aún no llegan (RESERVADO) no son vehículos
  // ingresados: si se contaran, inflarían los ingresos del día y la hora de mayor flujo.
  const [tickets,totales,flujo,abonos,dentro]=await Promise.all([
    pool.query(
      `SELECT t.id,t.codigo_qr,t.patente,t.fecha_entrada,t.fecha_salida,t.estado,t.monto,t.metodo_pago,e.nombre AS estacionamiento_nombre
       FROM tickets t JOIN estacionamientos e ON e.id=t.estacionamiento_id
       WHERE e.cliente_id=$1
         AND ($2::uuid IS NULL OR t.estacionamiento_id=$2)
         AND ((t.fecha_entrada >= $3 AND t.fecha_entrada < $4)
           OR (t.fecha_salida >= $3 AND t.fecha_salida < $4))
       ORDER BY COALESCE(t.fecha_salida, t.fecha_entrada) DESC`,
      params
    ),
    pool.query(
      `SELECT
         COUNT(*) FILTER (WHERE t.estado IN ('ACTIVO','PAGADO','CERRADO') AND t.fecha_entrada >= $3 AND t.fecha_entrada < $4)::int AS total_tickets,
         COUNT(*) FILTER (WHERE t.estado='CERRADO' AND t.fecha_salida >= $3 AND t.fecha_salida < $4)::int AS cobros,
         COALESCE(SUM(t.monto) FILTER (WHERE t.estado='CERRADO' AND t.fecha_salida >= $3 AND t.fecha_salida < $4),0) AS total_cobrado,
         COALESCE(SUM(t.monto) FILTER (WHERE t.estado='CERRADO' AND t.fecha_salida >= $3 AND t.fecha_salida < $4 AND t.metodo_pago='EFECTIVO'),0) AS efectivo,
         COALESCE(SUM(t.monto) FILTER (WHERE t.estado='CERRADO' AND t.fecha_salida >= $3 AND t.fecha_salida < $4 AND t.metodo_pago='DEBITO'),0) AS debito,
         COALESCE(SUM(t.monto) FILTER (WHERE t.estado='CERRADO' AND t.fecha_salida >= $3 AND t.fecha_salida < $4 AND t.metodo_pago='CREDITO'),0) AS credito,
         AVG(EXTRACT(EPOCH FROM (t.fecha_salida - t.fecha_entrada))/60) FILTER (WHERE t.estado='CERRADO' AND t.fecha_salida >= $3 AND t.fecha_salida < $4) AS permanencia_min
       FROM tickets t JOIN estacionamientos e ON e.id=t.estacionamiento_id
       WHERE e.cliente_id=$1
         AND ($2::uuid IS NULL OR t.estacionamiento_id=$2)
         AND ((t.fecha_entrada >= $3 AND t.fecha_entrada < $4)
           OR (t.fecha_salida >= $3 AND t.fecha_salida < $4))`,
      params
    ),
    pool.query(
      `SELECT EXTRACT(HOUR FROM t.fecha_entrada AT TIME ZONE 'America/Santiago')::int AS hora, COUNT(*)::int AS entradas
       FROM tickets t JOIN estacionamientos e ON e.id=t.estacionamiento_id
       WHERE e.cliente_id=$1
         AND ($2::uuid IS NULL OR t.estacionamiento_id=$2)
         AND t.estado IN ('ACTIVO','PAGADO','CERRADO')
         AND t.fecha_entrada >= $3 AND t.fecha_entrada < $4
       GROUP BY hora ORDER BY hora`,
      params
    ),
    // El micropago de la reserva lo paga el conductor por Webpay y luego se descuenta en caja, así
    // que no está dentro de "total cobrado": se informa aparte para que el dueño vea el total real.
    pool.query(
      `SELECT COUNT(*)::int AS cantidad, COALESCE(SUM(p.monto),0) AS monto
       FROM payments p JOIN estacionamientos e ON e.id=p.estacionamiento_id
       WHERE p.tipo='RESERVA' AND p.estado='APROBADO'
         AND e.cliente_id=$1
         AND ($2::uuid IS NULL OR p.estacionamiento_id=$2)
         AND p.created_at >= $3 AND p.created_at < $4`,
      params
    ),
    pool.query(
      `SELECT COUNT(*)::int AS dentro
       FROM tickets t JOIN estacionamientos e ON e.id=t.estacionamiento_id
       WHERE e.cliente_id=$1
         AND ($2::uuid IS NULL OR t.estacionamiento_id=$2)
         AND t.estado='ACTIVO'`,
      [clienteId, estacionamientoId || null]
    )
  ]);

  const porHora=Array.from({length:24},(_,hora)=>({hora,entradas:0}));
  flujo.rows.forEach(r=>{ porHora[r.hora].entradas=r.entradas; });
  const horaPico=porHora.reduce((max,h)=>h.entradas>max.entradas?h:max, porHora[0]);

  const tot=totales.rows[0];
  const totalCobrado=Number(tot.total_cobrado);
  const efectivo=Number(tot.efectivo), debito=Number(tot.debito), credito=Number(tot.credito);
  return {
    tickets: tickets.rows,
    totalTickets: tot.total_tickets,
    totalCobrado,
    cobros: tot.cobros,
    cobradoPorMetodo: {
      EFECTIVO: efectivo,
      DEBITO: debito,
      CREDITO: credito,
      // Tickets cerrados antes de que se registrara el medio de pago.
      SIN_REGISTRO: Math.max(0, totalCobrado-efectivo-debito-credito)
    },
    ticketPromedio: tot.cobros>0 ? Math.round(totalCobrado/tot.cobros) : null,
    permanenciaPromedioMin: tot.permanencia_min!=null ? Math.round(Number(tot.permanencia_min)) : null,
    abonosReservas: { cantidad: abonos.rows[0].cantidad, monto: Number(abonos.rows[0].monto) },
    vehiculosDentro: dentro.rows[0].dentro,
    flujoPorHora: porHora,
    horaPico: horaPico.entradas>0 ? horaPico : null
  };
}
