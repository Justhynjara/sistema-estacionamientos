import { test, describe, after, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import { pool } from '../config/database.js';
import { transporteCorreo } from '../utils/mailer.js';
import { procesarCobranza, reactivarSiCorresponde, sumarDias } from '../services/cobranza.service.js';
import { marcarLiquidacion, liquidacionesDelDueno, liquidacionesAdmin } from '../services/liquidacion.service.js';

const PREFIJO = `cob_${Date.now()}`;
let n = 0;
// "Hoy" de cada prueba: mediodía en Chile del día indicado.
const dia = fecha => new Date(`${fecha}T12:00:00-03:00`);
const propios = [];
// Cada pasada solo mira a los dueños creados por estas pruebas.
const pasada = ahora => procesarCobranza({ ahora, clientes: propios });

async function crearDueno({ activo = true, recintos = 2 } = {}) {
  const email = `${PREFIJO}_${++n}@demo.cl`;
  const u = await pool.query(
    `INSERT INTO usuarios(nombre,email,password_hash,rol,activo) VALUES('Dueño Cobranza',$1,'x','CLIENTE',$2) RETURNING id`, [email, activo]);
  const ids = [];
  for (let i = 0; i < recintos; i++) {
    const e = await pool.query(
      `INSERT INTO estacionamientos(cliente_id,nombre,direccion,latitud,longitud,precio_minuto,cupo_maximo,cupos_disponibles)
       VALUES($1,$2,'Calle 1, Curicó',-34.98,-71.24,20,10,10) RETURNING id`, [u.rows[0].id, `${PREFIJO} Recinto ${n}-${i}`]);
    ids.push(e.rows[0].id);
  }
  propios.push(u.rows[0].id);
  return { clienteId: u.rows[0].id, email, recintos: ids };
}

async function liquidacion(clienteId, { periodo = '2027-01-01', venceEn = '2027-02-11', estado = 'PENDIENTE', saldo = 5000 } = {}) {
  const r = await pool.query(
    `INSERT INTO liquidaciones(cliente_id,periodo,desde,hasta,ingresos,porcentaje,comision,saldo,estado,vence_en)
     VALUES($1,$2,$2::date,($2::date + interval '1 month'),25000,20,$3,$3,$4,$5) RETURNING id`,
    [clienteId, periodo, saldo, estado, venceEn]);
  return r.rows[0].id;
}

const avisos = async clienteId => (await pool.query('SELECT tipo, creado_en FROM avisos_cobro WHERE cliente_id=$1 ORDER BY creado_en', [clienteId])).rows;
const recintos = async clienteId => (await pool.query('SELECT estado, suspendido_por_deuda FROM estacionamientos WHERE cliente_id=$1 ORDER BY nombre', [clienteId])).rows;

let correos = [];
const capturar = () => { correos = []; mock.method(transporteCorreo, 'enviar', async msg => { correos.push(msg); return { messageId: 'test' }; }); };
const correosA = email => correos.filter(c => c.to === email);

after(async () => {
  const usuarios = `(SELECT id FROM usuarios WHERE email LIKE '${PREFIJO}%')`;
  await pool.query(`DELETE FROM audit_log WHERE usuario_id IN ${usuarios} OR entidad_id IN (SELECT id::text FROM usuarios WHERE email LIKE '${PREFIJO}%')
                      OR entidad_id IN (SELECT id::text FROM liquidaciones WHERE cliente_id IN ${usuarios})`);
  await pool.query(`DELETE FROM tickets WHERE estacionamiento_id IN (SELECT id FROM estacionamientos WHERE nombre LIKE '${PREFIJO}%')`);
  await pool.query(`DELETE FROM contratos WHERE usuario_id IN ${usuarios}`);
  await pool.query(`DELETE FROM liquidaciones WHERE cliente_id IN ${usuarios}`);
  await pool.query(`DELETE FROM estacionamientos WHERE nombre LIKE '${PREFIJO}%'`);
  await pool.query(`DELETE FROM usuarios WHERE email LIKE '${PREFIJO}%'`);
  await pool.end();
});

describe('cobranza: avisos, suspensión y reactivación', () => {
  afterEach(() => mock.restoreAll());

  test('3 días antes del vencimiento avisa una sola vez por correo', async () => {
    capturar();
    const d = await crearDueno();
    await liquidacion(d.clienteId);
    await pasada(dia('2027-02-08'));
    await pasada(dia('2027-02-08'));
    assert.deepEqual((await avisos(d.clienteId)).map(a => a.tipo), ['VENCE_PRONTO']);
    const [c] = correosA(d.email);
    assert.equal(correosA(d.email).length, 1);
    assert.match(c.subject, /vence en 3 días/i);
    assert.match(c.html, /\?panel=pagos/);
  });

  test('con atraso de 10 días avisa la suspensión y la aplica al día 16 si el aviso tiene 5 días', async () => {
    capturar();
    const d = await crearDueno();
    await liquidacion(d.clienteId);
    await pasada(dia('2027-02-21'));
    assert.deepEqual((await avisos(d.clienteId)).map(a => a.tipo), ['AVISO_SUSPENSION']);
    assert.match(correosA(d.email)[0].subject, /suspender/i);
    await pool.query(`UPDATE avisos_cobro SET creado_en=$2 WHERE cliente_id=$1`, [d.clienteId, dia('2027-02-21')]);
    const r = await pasada(dia('2027-02-27'));
    assert.ok(r.suspendidos >= 1);
    assert.deepEqual(await recintos(d.clienteId), [{ estado: false, suspendido_por_deuda: true }, { estado: false, suspendido_por_deuda: true }]);
    assert.ok((await avisos(d.clienteId)).some(a => a.tipo === 'SUSPENDIDO'));
    assert.match(correosA(d.email).at(-1).subject, /suspendid/i);
  });

  test('si el barrido no corrió, con 20 días de atraso primero avisa y no suspende hasta 5 días después', async () => {
    capturar();
    const d = await crearDueno();
    await liquidacion(d.clienteId);
    await pasada(dia('2027-03-03'));
    assert.deepEqual((await avisos(d.clienteId)).map(a => a.tipo), ['AVISO_SUSPENSION']);
    assert.deepEqual((await recintos(d.clienteId)).map(r => r.estado), [true, true]);
    await pool.query(`UPDATE avisos_cobro SET creado_en=$2 WHERE cliente_id=$1`, [d.clienteId, dia('2027-03-03')]);
    await pasada(dia('2027-03-07'));
    assert.deepEqual((await recintos(d.clienteId)).map(r => r.estado), [true, true], 'a los 4 días del aviso todavía no');
    await pasada(dia('2027-03-08'));
    assert.deepEqual((await recintos(d.clienteId)).map(r => r.estado), [false, false]);
  });

  test('a un dueño desactivado se le registra el aviso pero no se le escribe', async () => {
    capturar();
    const d = await crearDueno({ activo: false });
    await liquidacion(d.clienteId);
    await pasada(dia('2027-02-11'));
    assert.deepEqual((await avisos(d.clienteId)).map(a => a.tipo), ['VENCIMIENTO']);
    assert.equal(correosA(d.email).length, 0);
  });

  test('una liquidación a favor del dueño nunca genera avisos ni suspensión', async () => {
    capturar();
    const d = await crearDueno();
    await liquidacion(d.clienteId, { estado: 'A_FAVOR_DUENO', saldo: -3000 });
    await pasada(dia('2027-04-01'));
    assert.deepEqual(await avisos(d.clienteId), []);
    assert.deepEqual((await recintos(d.clienteId)).map(r => r.estado), [true, true]);
  });

  test('al pagar se reactivan solo los suspendidos por deuda; el desactivado a mano sigue desactivado', async () => {
    capturar();
    const d = await crearDueno({ recintos: 3 });
    const id = await liquidacion(d.clienteId);
    await pool.query(`UPDATE estacionamientos SET estado=false WHERE id=$1`, [d.recintos[2]]);
    await pasada(dia('2027-02-21'));
    await pool.query(`UPDATE avisos_cobro SET creado_en=$2 WHERE cliente_id=$1`, [d.clienteId, dia('2027-02-21')]);
    await pasada(dia('2027-02-27'));
    const admin = await pool.query(`SELECT id FROM usuarios WHERE rol='ADMIN' LIMIT 1`);
    await marcarLiquidacion(id, 'PAGADA', admin.rows[0]?.id || null);
    const filas = await pool.query('SELECT id, estado, suspendido_por_deuda FROM estacionamientos WHERE cliente_id=$1', [d.clienteId]);
    const por = Object.fromEntries(filas.rows.map(f => [f.id, f]));
    assert.equal(por[d.recintos[0]].estado, true);
    assert.equal(por[d.recintos[1]].estado, true);
    assert.equal(por[d.recintos[0]].suspendido_por_deuda, false);
    assert.equal(por[d.recintos[2]].estado, false, 'el que el admin desactivó a mano no se reactiva');
  });

  test('si queda otra liquidación con más de 15 días de atraso, pagar una no reactiva', async () => {
    capturar();
    const d = await crearDueno();
    const vieja = await liquidacion(d.clienteId, { periodo: '2026-12-01', venceEn: '2027-01-11' });
    await liquidacion(d.clienteId, { periodo: '2027-01-01', venceEn: '2027-02-11' });
    await pool.query(`UPDATE estacionamientos SET estado=false, suspendido_por_deuda=true WHERE cliente_id=$1`, [d.clienteId]);
    await pool.query(`UPDATE liquidaciones SET estado='PAGADA' WHERE id=$1`, [vieja]);
    assert.equal(await reactivarSiCorresponde(d.clienteId, dia('2027-03-01')), 0);
    assert.deepEqual((await recintos(d.clienteId)).map(r => r.estado), [false, false]);
  });

  test('preaviso en los últimos días del mes para quien tiene contrato y saldo estimado', async () => {
    capturar();
    const conMovimiento = await crearDueno({ recintos: 1 });
    const sinMovimiento = await crearDueno({ recintos: 1 });
    for (const x of [conMovimiento, sinMovimiento]) {
      await pool.query(
        `INSERT INTO contratos(usuario_id,version,estado,firmante_nombre,firmante_rut,texto,texto_sha256,firmado_en)
         VALUES($1,'test','FIRMADO','Dueño','11111111-1','texto',$2,'2026-01-01')`, [x.clienteId, 'a'.repeat(64)]);
    }
    await pool.query(
      `INSERT INTO tickets(estacionamiento_id,codigo_qr,estado,fecha_entrada,fecha_salida,monto,metodo_pago)
       VALUES($1,$2,'CERRADO','2027-01-10 11:00-03','2027-01-10 12:00-03',10000,'EFECTIVO')`, [conMovimiento.recintos[0], crypto.randomUUID()]);
    await pasada(dia('2027-01-30'));
    assert.deepEqual((await avisos(conMovimiento.clienteId)).map(a => a.tipo), ['PREAVISO']);
    assert.match(correosA(conMovimiento.email)[0].subject, /estará lista/i);
    assert.deepEqual(await avisos(sinMovimiento.clienteId), []);
  });
});

describe('cobranza: lo que ven los paneles', () => {
  test('el dueño ve el aviso más urgente y el administrador el estado de cobranza', async () => {
    const suspendido = await crearDueno({ recintos: 1 });
    const lsus = await liquidacion(suspendido.clienteId, { venceEn: sumarDias('2027-02-11', 0) });
    await pool.query(`UPDATE estacionamientos SET estado=false, suspendido_por_deuda=true WHERE cliente_id=$1`, [suspendido.clienteId]);
    const r1 = await liquidacionesDelDueno(suspendido.clienteId, { ahora: dia('2027-03-01') });
    assert.equal(r1.aviso.tipo, 'SUSPENDIDO');
    assert.equal(r1.aviso.liquidacion_id, lsus);

    const porVencer = await crearDueno({ recintos: 1 });
    await liquidacion(porVencer.clienteId);
    const r2 = await liquidacionesDelDueno(porVencer.clienteId, { ahora: dia('2027-02-09') });
    assert.equal(r2.aviso.tipo, 'VENCE_PRONTO');
    assert.equal(r2.aviso.dias, 2);

    const alDia = await crearDueno({ recintos: 1 });
    await liquidacion(alDia.clienteId, { estado: 'PAGADA' });
    assert.equal((await liquidacionesDelDueno(alDia.clienteId, { ahora: dia('2027-02-15') })).aviso, null);

    const filas = await liquidacionesAdmin(null, { ahora: dia('2027-02-09') });
    const de = id => filas.find(f => f.cliente_id === id);
    assert.equal(de(suspendido.clienteId).cobranza, 'SUSPENDIDA');
    assert.equal(de(porVencer.clienteId).cobranza, 'POR_VENCER');
    assert.equal(de(alDia.clienteId).cobranza, 'AL_DIA');
    assert.equal(de(porVencer.clienteId).vence_en, '2027-02-11');
  });
});
