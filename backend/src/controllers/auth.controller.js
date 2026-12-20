import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { pool } from '../config/database.js';
import { env } from '../config/env.js';
import { sendMail } from '../utils/mailer.js';
import { escapeHtml } from '../utils/html.js';
import { setSessionCookie, clearSessionCookie } from '../utils/sessionCookie.js';
import { versionPassword } from '../middleware/auth.middleware.js';
import { registrarAuditoria } from '../services/audit.service.js';
import { contratoPendiente } from '../services/contrato.service.js';
import { nuevoSecreto, pasoValido, consumirCodigo, activarMfa, desactivarMfa } from '../services/mfa.service.js';

const MFA_TOKEN_TTL = '5m';

const RESET_TOKEN_TTL_MIN = 30;
const LOGIN_MAX_INTENTOS = 5;
const LOGIN_BLOQUEO_MIN = 15;

// Hash señuelo para cuando el email no existe: sin esto, bcrypt.compare solo corría si el usuario
// existía, y la diferencia de tiempo delataba qué correos están registrados pese a que el mensaje
// de error es idéntico. Comparar siempre contra un hash real iguala el costo en ambos casos.
const HASH_SENUELO = bcrypt.hashSync('cuenta-inexistente', 10);

// El rate-limit por IP (authLimiter) no alcanza contra un atacante que reparte sus intentos
// entre muchas IPs distintas apuntando siempre a la misma cuenta. Este bloqueo es por cuenta.
// El mensaje de error se mantiene idéntico en todos los casos (no existe, contraseña incorrecta,
// cuenta bloqueada) para no filtrar por respuesta si un email está registrado o no — mismo
// criterio que ya se usa en forgot-password.
// El token lleva la versión de la contraseña (pc): al cambiarla, los tokens anteriores se rechazan.
function firmarSesion(u){
  return jwt.sign({id:u.id,email:u.email,rol:u.rol,pc:versionPassword(u)},env.jwtSecret,{expiresIn:'8h'});
}

// Suma un intento fallido de forma atómica (dos peticiones simultáneas no pueden leer el mismo
// contador) y, al llegar al máximo, bloquea la cuenta por LOGIN_BLOQUEO_MIN minutos.
async function registrarIntentoFallido(usuarioId){
  await pool.query(
    `UPDATE usuarios SET
       intentos_fallidos=CASE WHEN intentos_fallidos+1>=$1 THEN 0 ELSE intentos_fallidos+1 END,
       bloqueado_hasta=CASE WHEN intentos_fallidos+1>=$1 THEN NOW() + ($2 || ' minutes')::interval ELSE bloqueado_hasta END
     WHERE id=$3`,
    [LOGIN_MAX_INTENTOS,LOGIN_BLOQUEO_MIN,usuarioId]
  );
}

async function responderSesion(res,u,extra={}){
  const token=firmarSesion(u);
  setSessionCookie(res,token);
  res.json({token,user:{id:u.id,nombre:u.nombre,email:u.email,rol:u.rol},debeCambiarPassword:u.debe_cambiar_password,contratoPendiente:await contratoPendiente(u),...extra});
}

export async function login(req,res){
  const {email,password}=req.body;
  const r=await pool.query('SELECT * FROM usuarios WHERE email=$1 AND activo=true',[email]);
  const u=r.rows[0];

  if(u && u.bloqueado_hasta && new Date(u.bloqueado_hasta) > new Date())
    return res.status(401).json({error:'Credenciales inválidas'});

  // Siempre se compara contra un hash (el del usuario, o el señuelo si no existe) para que el
  // tiempo de respuesta no revele si el email está registrado.
  const passwordOk = await bcrypt.compare(password, u?.password_hash || HASH_SENUELO) && !!u;
  if(!u || !passwordOk){
    if(u) await registrarIntentoFallido(u.id);
    return res.status(401).json({error:'Credenciales inválidas'});
  }

  // Segundo paso: con la contraseña correcta solo se entrega un token intermedio de 5 minutos, que
  // no sirve como sesión (auth.middleware lo rechaza) y solo se canjea en /auth/mfa/verificar.
  // El contador de intentos NO se reinicia aquí: se comparte con los códigos, y si acertar la clave
  // lo reiniciara, alguien que la conoce podría probar códigos sin fin volviendo a iniciar sesión.
  if(u.mfa_activo){
    const mfaToken=jwt.sign({id:u.id,tipo:'mfa',pc:versionPassword(u)},env.jwtSecret,{expiresIn:MFA_TOKEN_TTL});
    return res.json({mfaRequerido:true,mfaToken});
  }

  if(u.intentos_fallidos>0 || u.bloqueado_hasta)
    await pool.query('UPDATE usuarios SET intentos_fallidos=0, bloqueado_hasta=NULL WHERE id=$1',[u.id]);

  const token=firmarSesion(u);
  // La web ya no guarda el token en localStorage: se apoya en esta cookie httpOnly, invisible
  // para JavaScript. El token sigue en el cuerpo de la respuesta por compatibilidad con scripts
  // y pruebas automáticas que lo usan como Bearer; la propia web ya no lo lee de ahí.
  setSessionCookie(res,token);
  res.json({token,user:{id:u.id,nombre:u.nombre,email:u.email,rol:u.rol},debeCambiarPassword:u.debe_cambiar_password,contratoPendiente:await contratoPendiente(u)});
}

export async function logout(req,res){
  clearSessionCookie(res);
  res.json({ok:true});
}

export async function me(req,res){
  const r=await pool.query('SELECT id,nombre,email,rol,debe_cambiar_password,mfa_activo FROM usuarios WHERE id=$1 AND activo=true',[req.user.id]);
  if(!r.rowCount) return res.status(401).json({error:'Sesión inválida'});
  const {debe_cambiar_password,mfa_activo,...u}=r.rows[0];
  res.json({...u,debeCambiarPassword:debe_cambiar_password,mfaActivo:mfa_activo,contratoPendiente:await contratoPendiente(u)});
}

// Registro público: siempre crea cuentas rol USUARIO (buscar/reservar).
// Roles con privilegios (CLIENTE, SOPORTE, ADMIN) solo los crea un ADMIN vía /api/admin/users.
export async function register(req,res){
  const {nombre,email,password}=req.body;
  const hash=await bcrypt.hash(password,10);
  try {
    const r=await pool.query(
      `INSERT INTO usuarios(nombre,email,password_hash,rol) VALUES($1,$2,$3,'USUARIO')
       RETURNING id,nombre,email,rol`,[nombre,email,hash]
    );
    res.status(201).json(r.rows[0]);
  } catch { res.status(409).json({error:'Email ya registrado'}); }
}

export async function forgotPassword(req,res){
  const {email}=req.body;
  const respuestaGenerica={mensaje:'Si el correo existe en el sistema, se envió un enlace de recuperación.'};
  const r=await pool.query('SELECT id,nombre FROM usuarios WHERE email=$1 AND activo=true',[email]);
  if(!r.rowCount) return res.json(respuestaGenerica);

  const usuario=r.rows[0];
  const token=crypto.randomBytes(32).toString('hex');
  const tokenHash=crypto.createHash('sha256').update(token).digest('hex');
  const expiresAt=new Date(Date.now()+RESET_TOKEN_TTL_MIN*60000);

  await pool.query(
    `INSERT INTO password_resets(usuario_id,token_hash,expires_at) VALUES($1,$2,$3)`,
    [usuario.id,tokenHash,expiresAt]
  );

  const link=`${env.frontendUrl}/?reset=${token}`;
  // Si el correo falla, la respuesta debe ser la misma que para un email inexistente: un 500 solo
  // para los correos registrados delataría quién tiene cuenta. El error queda en el log.
  try {
    await sendMail({
    to: email,
    subject: 'Recupera tu contraseña — Estacionados',
    // El nombre lo escribió la propia persona al registrarse: sin escapar, algo como
    // `<a href="http://evil">click</a>` se renderizaría como un enlace real en su propio correo.
    html: `<p>Hola ${escapeHtml(usuario.nombre)},</p><p>Haz clic en el siguiente enlace para definir una nueva contraseña (válido por ${RESET_TOKEN_TTL_MIN} minutos):</p><p><a href="${link}">${link}</a></p><p>Si no solicitaste esto, ignora este correo.</p>`
    });
  } catch (err) {
    req.log?.error({ err, usuarioId: usuario.id }, 'No se pudo enviar el correo de recuperación');
  }

  res.json(respuestaGenerica);
}

export async function resetPassword(req,res){
  const {token,password}=req.body;
  const tokenHash=crypto.createHash('sha256').update(token).digest('hex');

  const r=await pool.query(
    `SELECT * FROM password_resets
     WHERE token_hash=$1 AND used_at IS NULL AND expires_at > NOW()`,
    [tokenHash]
  );
  if(!r.rowCount) return res.status(400).json({error:'El enlace de recuperación es inválido o expiró'});

  const reset=r.rows[0];
  const hash=await bcrypt.hash(password,10);
  const client=await pool.connect();
  try {
    await client.query('BEGIN');
    // También levanta un bloqueo por intentos fallidos (quien recupera la clave es el dueño del correo)
    // y cierra todas las sesiones abiertas con la clave anterior.
    await client.query(
      'UPDATE usuarios SET password_hash=$1, password_cambiada_en=NOW(), debe_cambiar_password=FALSE, intentos_fallidos=0, bloqueado_hasta=NULL WHERE id=$2',
      [hash,reset.usuario_id]
    );
    await client.query('UPDATE password_resets SET used_at=NOW() WHERE id=$1',[reset.id]);
    await client.query('COMMIT');
  } catch(e) { await client.query('ROLLBACK'); throw e; }
  finally { client.release(); }

  res.json({mensaje:'Contraseña actualizada correctamente'});
}

// Cambio de contraseña de la propia sesión (con su clave actual). Lo usa el flujo de cambio
// obligatorio al primer ingreso, pero sirve igual para un cambio voluntario. La política de
// longitud (mínimo 8) la valida el schema zod antes de llegar aquí.
export async function changePassword(req,res){
  const {passwordActual,passwordNueva,codigo}=req.body;
  const r=await pool.query('SELECT * FROM usuarios WHERE id=$1 AND activo=true',[req.user.id]);
  if(!r.rowCount) return res.status(401).json({error:'Sesión inválida'});
  const usuario=r.rows[0];

  const actualOk=await bcrypt.compare(passwordActual, usuario.password_hash);
  // intentoFallido: lo cuenta cambioClaveLimiter (3 fallos por cuenta bloquean 15 minutos).
  if(!actualOk){ res.locals.intentoFallido=true; return res.status(400).json({error:'La contraseña actual no es correcta'}); }

  // La nueva no puede ser la misma que la vigente: cambiarla por sí misma no cumple el objetivo.
  if(await bcrypt.compare(passwordNueva, usuario.password_hash))
    return res.status(400).json({error:'La nueva contraseña debe ser distinta de la actual'});

  // Con la verificación en dos pasos activa, saber la contraseña no basta para cambiarla: también
  // se pide un código de la app (o de respaldo). Protege la cuenta si alguien usa una sesión
  // abierta en un equipo ajeno. Se revisa después de la clave para no gastar códigos en vano.
  if(usuario.mfa_activo){
    if(!codigo) return res.status(400).json({error:'Ingresa el código de tu app de verificación.',code:'MFA_REQUIRED'});
    if(!(await consumirCodigo(usuario,codigo)).ok){ res.locals.intentoFallido=true; return res.status(400).json({error:'El código no es correcto'}); }
  }

  const hash=await bcrypt.hash(passwordNueva,10);
  // password_cambiada_en cierra las demás sesiones (otro dispositivo, o una sesión robada). Esta
  // misma sesión recibe un token nuevo para no tener que volver a iniciar sesión.
  const u=await pool.query(
    `UPDATE usuarios SET password_hash=$1, password_cambiada_en=NOW(), debe_cambiar_password=FALSE, intentos_fallidos=0, bloqueado_hasta=NULL
     WHERE id=$2 RETURNING id,email,rol,password_cambiada_en`,
    [hash,req.user.id]
  );
  await registrarAuditoria(req.user.id,'usuario.cambiar_password','usuario',req.user.id,{email:usuario.email,conMfa:!!usuario.mfa_activo});
  const token=firmarSesion(u.rows[0]);
  setSessionCookie(res,token);
  res.json({mensaje:'Contraseña actualizada correctamente',token});
}

// ---- Verificación en dos pasos (TOTP) ----

// Segundo paso del login: canjea el token intermedio + un código de la app (o de respaldo) por la
// sesión. Mismo mensaje en todos los fallos para no revelar cuál de las condiciones falló.
export async function verificarMfa(req,res){
  const fallo=()=>res.status(401).json({error:'Código incorrecto o vencido. Vuelve a iniciar sesión si el problema sigue.'});
  let payload;
  try { payload=jwt.verify(req.body.mfaToken,env.jwtSecret,{algorithms:['HS256']}); } catch { return fallo(); }
  if(payload.tipo!=='mfa') return fallo();

  const r=await pool.query('SELECT * FROM usuarios WHERE id=$1 AND activo=true',[payload.id]);
  const u=r.rows[0];
  // La contraseña pudo cambiar después de emitir el token intermedio: ese token ya no vale.
  if(!u || !u.mfa_activo || versionPassword(u)!==(Number(payload.pc)||0)) return fallo();
  if(u.bloqueado_hasta && new Date(u.bloqueado_hasta)>new Date()) return fallo();

  const resultado=await consumirCodigo(u,req.body.codigo);
  if(!resultado.ok){ await registrarIntentoFallido(u.id); return fallo(); }

  await pool.query('UPDATE usuarios SET intentos_fallidos=0, bloqueado_hasta=NULL WHERE id=$1',[u.id]);
  const extra=resultado.tipo==='respaldo' ? {codigosRespaldoRestantes:resultado.restantes} : {};
  await responderSesion(res,u,extra);
}

// Paso 1 de la activación: genera el secreto (queda pendiente) y devuelve el enlace para el QR.
export async function configurarMfa(req,res){
  const r=await pool.query('SELECT email,mfa_activo FROM usuarios WHERE id=$1',[req.user.id]);
  if(r.rows[0].mfa_activo) return res.status(409).json({error:'La verificación en dos pasos ya está activa. Desactívala antes de configurar otra app.'});
  const s=nuevoSecreto(r.rows[0].email);
  await pool.query('UPDATE usuarios SET mfa_secreto_pendiente=$1 WHERE id=$2',[s.cifrado,req.user.id]);
  res.json({secreto:s.base32,otpauth:s.otpauth});
}

// Paso 2: el usuario demuestra que su app genera códigos correctos; recién ahí se activa.
export async function activarMfaCuenta(req,res){
  const r=await pool.query('SELECT mfa_activo,mfa_secreto_pendiente FROM usuarios WHERE id=$1',[req.user.id]);
  const u=r.rows[0];
  if(u.mfa_activo) return res.status(409).json({error:'La verificación en dos pasos ya está activa.'});
  if(!u.mfa_secreto_pendiente) return res.status(400).json({error:'Primero escanea el código QR.'});
  const paso=pasoValido(u.mfa_secreto_pendiente,req.body.codigo);
  if(paso===null) return res.status(400).json({error:'El código no coincide. Revisa que la hora del teléfono sea automática y escribe el código que aparece ahora.'});
  const codigosRespaldo=await activarMfa(req.user.id,paso);
  await registrarAuditoria(req.user.id,'usuario.mfa_activar','usuario',req.user.id,{email:req.user.email});
  res.json({codigosRespaldo});
}

// Desactivar exige la contraseña y un código: una sesión abierta en un equipo ajeno no basta.
export async function desactivarMfaCuenta(req,res){
  const r=await pool.query('SELECT * FROM usuarios WHERE id=$1',[req.user.id]);
  const u=r.rows[0];
  if(!u.mfa_activo) return res.status(409).json({error:'La verificación en dos pasos no está activa.'});
  if(!await bcrypt.compare(req.body.password,u.password_hash)) return res.status(400).json({error:'La contraseña no es correcta'});
  const resultado=await consumirCodigo(u,req.body.codigo);
  if(!resultado.ok) return res.status(400).json({error:'El código no es correcto'});
  await desactivarMfa(u.id);
  await registrarAuditoria(req.user.id,'usuario.mfa_desactivar','usuario',u.id,{email:u.email});
  res.json({mensaje:'Verificación en dos pasos desactivada'});
}
