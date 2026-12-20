import {useEffect,useState} from 'react';
import {api,guardarSesionNativa} from './services/api.js';
import AdminPanel from './AdminPanel.jsx';
import Configuracion from './Configuracion.jsx';
import ReportarProblema from './ReportarProblema.jsx';
import { seccionActual, usePresencia } from './utils/presencia.js';
import ClientePanel from './ClientePanel.jsx';
import BuscarCercanos from './BuscarCercanos.jsx';
import ChatBot from './ChatBot.jsx';
import SolicitudClienteForm from './SolicitudClienteForm.jsx';
import SoportePanel from './SoportePanel.jsx';
import FirmaContrato from './FirmaContrato.jsx';
import TicketPublico from './TicketPublico.jsx';
import EscanearTicket from './EscanearTicket.jsx';
import LegalPage from './legal/LegalPage.jsx';
import Footer from './legal/Footer.jsx';
import CookieNotice from './legal/CookieNotice.jsx';
import {CONTACTO_LEGAL} from './legal/contenido.js';
import {CLAVE_ULTIMA_RESERVA} from './utils/reserva.js';
import {useReservaConfig} from './utils/reservaConfig.js';
import {formatCLP} from './utils/tarifa.js';
import ComoFunciona from './ComoFunciona.jsx';
import AccesoAuto from './AccesoAuto.jsx';
import Icon,{SignE} from './Icon.jsx';

const NOMBRE_ROL={ADMIN:'Administrador',CLIENTE:'Dueño',SOPORTE:'Soporte',USUARIO:'Conductor'};
const TITULO_PANEL={ADMIN:'Administración',CLIENTE:'Panel del dueño',SOPORTE:'Soporte',USUARIO:'Buscar estacionamiento'};
const BAJADA_PANEL={
  ADMIN:'Usuarios, estacionamientos, solicitudes y auditoría de toda la plataforma.',
  CLIENTE:'Tus estacionamientos, los vehículos dentro y lo cobrado en caja.',
  SOPORTE:'Solicitudes de nuevos estacionamientos por revisar.',
  USUARIO:'Busca dónde estacionar cerca de tu destino.'
};

// Iniciales para el avatar del saludo: "Cliente Demo" → "CD".
function iniciales(nombre=''){
  return nombre.trim().split(/\s+/).slice(0,2).map(p=>p[0]||'').join('').toUpperCase();
}

function Header({user,onSalir,onAcceso,onPostular,onConfiguracion,onReportar,saludo}){
  return <header className="site-header">
    <a className="brand" href="/"><SignE/>Estacionados</a>
    {saludo && user && <span className="saludo"><span className="avatar" aria-hidden="true">{iniciales(user.nombre)}</span>Hola, {user.nombre}</span>}
    <div className="actions">
      {user
        ? <>
            <span className="role-pill">{NOMBRE_ROL[user.rol]||user.rol}</span>
            {/* Con sesión, lo que no es de uso diario (contraseña, dos pasos, reportes) vive en Configuración. */}
            {onConfiguracion && <button type="button" className="secondary small" onClick={onConfiguracion} aria-label="Configuración"><Icon name="sliders" size={16}/><span className="opcional">Configuración</span></button>}
            <button type="button" className="secondary small" onClick={onSalir}><Icon name="logout" size={16}/>Salir</button>
          </>
        : <>
            {onReportar && <button type="button" className="navlink reportar" onClick={onReportar} aria-label="Reportar un problema"><Icon name="flag" size={16}/><span className="texto">Reportar un problema</span></button>}
            {onPostular && <button type="button" className="navlink opcional" onClick={onPostular}>Postular mi estacionamiento</button>}
            {onAcceso && <button type="button" className="secondary small" onClick={onAcceso}><Icon name="key" size={16}/>Acceso dueños</button>}
          </>}
    </div>
  </header>;
}

// Pantallas de acceso: el auto asoma sobre la tarjeta y sigue lo que se escribe (ver AccesoAuto).
// Los campos de contraseña se marcan con data-clave para que el auto apague los focos.
function LoginShell({children,paso,mostrarClave}){
  const [vista,setVista]=useState({modo:'reposo',avance:0});
  function leer(t){
    if(!t||t.tagName!=='INPUT') return;
    if(t.dataset.clave!==undefined) setVista({modo:'tapa',avance:0});
    else setVista({modo:'mira',avance:t.value.length/28});
  }
  const modo=paso?'pasa':(vista.modo==='tapa'&&mostrarClave?'espia':vista.modo);
  return <div className="login-shell acceso">
    <header className="site-header"><a className="brand" href="/"><SignE/>Estacionados</a></header>
    <main className="login-main">
      <div className="acceso-escena">
        <AccesoAuto modo={modo} avance={vista.avance}/>
        <div className="card login-card" onFocus={e=>leer(e.target)} onInput={e=>leer(e.target)} onBlur={()=>setVista({modo:'reposo',avance:0})}>{children}</div>
      </div>
    </main>
    <Footer/>
  </div>;
}

function Login({onLogin,onCancel,onForgot}){
  const [email,setEmail]=useState(''),[password,setPassword]=useState('');
  const [loading,setLoading]=useState(false);
  const [mostrarClave,setMostrarClave]=useState(false);
  const [paso,setPaso]=useState(false);
  // Segundo paso (verificación en dos pasos): token intermedio que entregó el login.
  const [mfaToken,setMfaToken]=useState(null);
  const [codigo,setCodigo]=useState('');
  const [usarRespaldo,setUsarRespaldo]=useState(false);
  const [errorCodigo,setErrorCodigo]=useState('');

  async function entrar(data){
    guardarSesionNativa(data.token);
    // La barrera sube y el auto entra antes de abrir el panel (sin espera si se pidió menos movimiento).
    setPaso(true);
    const reducido=window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    await new Promise(ok=>setTimeout(ok,reducido?0:650));
    onLogin({...data.user,debeCambiarPassword:data.debeCambiarPassword,contratoPendiente:data.contratoPendiente});
  }

  async function submit(e){
    e.preventDefault();
    setLoading(true);
    try{
      const r=await api.post('/auth/login',{email,password});
      if(r.data.mfaRequerido){ setMfaToken(r.data.mfaToken); setPassword(''); return; }
      await entrar(r.data);
    }
    catch(err){
      alert(err.response?.data?.error || (err.response ? 'Credenciales inválidas' : 'No pudimos conectar con el servidor. Revisa tu conexión e intenta de nuevo.'));
    }
    finally{setLoading(false)}
  }

  async function verificar(e){
    e.preventDefault();
    setLoading(true); setErrorCodigo('');
    try{
      const r=await api.post('/auth/mfa/verificar',{mfaToken,codigo:codigo.trim()});
      await entrar(r.data);
    }catch(err){
      setErrorCodigo(err.response?.data?.error || 'No pudimos verificar el código. Intenta de nuevo.');
      setCodigo('');
    }
    finally{setLoading(false)}
  }

  if(mfaToken){
    return <LoginShell paso={paso}>
      <div className="login-head"><SignE size={40}/><h1>Verificación en dos pasos</h1></div>
      <p className="lead">{usarRespaldo
        ? 'Escribe uno de tus códigos de respaldo (formato XXXX-XXXX). Cada uno sirve una sola vez.'
        : 'Abre tu app de autenticación y escribe el código de 6 dígitos que muestra para Estacionados.'}</p>
      <form onSubmit={verificar}>
        {errorCodigo && <p className="badge off" role="alert">{errorCodigo}</p>}
        <label htmlFor="mfa-codigo">{usarRespaldo?'Código de respaldo':'Código de verificación'}</label>
        <input id="mfa-codigo" className="mono" value={codigo} onChange={e=>setCodigo(e.target.value)} required autoFocus
          {...(usarRespaldo
            ? {autoComplete:'off',maxLength:12,autoCapitalize:'characters'}
            : {inputMode:'numeric',autoComplete:'one-time-code',maxLength:7,pattern:'[0-9 ]{6,7}'})}/>
        <button type="submit" className="entrar" disabled={loading}>{loading && <span className="spinner"/>}{loading?'Verificando...':'Verificar'}{!loading && <Icon name="arrowRight" size={18}/>}</button>
      </form>
      <div className="enlaces">
        <button type="button" className="link-button" onClick={()=>{setUsarRespaldo(v=>!v);setCodigo('');setErrorCodigo('');}}>
          {usarRespaldo?'Usar el código de la app':'Usar un código de respaldo'}
        </button>
        <button type="button" className="link-button" onClick={()=>{setMfaToken(null);setCodigo('');setErrorCodigo('');}}><Icon name="arrowLeft" size={16}/>Volver</button>
      </div>
    </LoginShell>;
  }

  return <LoginShell paso={paso} mostrarClave={mostrarClave}>
    <div className="login-head"><SignE size={40}/><h1>Acceso Cliente / Administrador</h1></div>
    <p className="lead">Solo dueños de estacionamientos y administradores necesitan iniciar sesión. Para buscar o reservar un cupo no hace falta una cuenta.</p>
    <form onSubmit={submit}>
      <label htmlFor="login-email">Email</label>
      <input id="login-email" type="email" autoComplete="username" value={email} onChange={e=>setEmail(e.target.value)} placeholder="nombre@correo.cl" aria-label="Email"/>
      <label htmlFor="login-clave">Contraseña</label>
      <div className="clave-campo">
        <input id="login-clave" data-clave="" type={mostrarClave?'text':'password'} autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} aria-label="Contraseña"/>
        {/* mouseDown sin foco: el campo sigue activo y el auto pasa de "tapa" a "espía". */}
        <button type="button" className="ver-clave" onMouseDown={e=>e.preventDefault()} onClick={()=>setMostrarClave(v=>!v)} aria-pressed={mostrarClave} aria-label={mostrarClave?'Ocultar contraseña':'Mostrar contraseña'}><Icon name={mostrarClave?'eyeOff':'eye'} size={18}/></button>
      </div>
      <button type="submit" className="entrar" disabled={loading}>{loading && <span className="spinner"/>}{loading?'Ingresando...':'Iniciar sesión'}{!loading && <Icon name="arrowRight" size={18}/>}</button>
    </form>
    <div className="enlaces">
      <button type="button" onClick={onCancel} className="link-button"><Icon name="arrowLeft" size={16}/>Volver a la búsqueda</button>
      <button type="button" onClick={onForgot} className="link-button">¿Olvidaste tu contraseña?</button>
    </div>
  </LoginShell>;
}

function ForgotPassword({onBack}){
  const [email,setEmail]=useState('');
  const [loading,setLoading]=useState(false);
  const [mensaje,setMensaje]=useState('');
  async function submit(e){
    e.preventDefault();
    setLoading(true);
    try{
      const r=await api.post('/auth/forgot-password',{email});
      setMensaje(r.data.mensaje);
    }catch(err){ setMensaje(err.response?.data?.error || 'Ocurrió un error, intenta más tarde'); }
    finally{ setLoading(false); }
  }
  return <LoginShell>
    <div className="login-head"><SignE size={40}/><h1>Recuperar contraseña</h1></div>
    <p className="lead">Ingresa tu email y te enviaremos un enlace para definir una nueva contraseña.</p>
    {mensaje
      ? <p className="badge ok">{mensaje}</p>
      : <form onSubmit={submit}>
          <label htmlFor="forgot-email">Email</label>
          <input id="forgot-email" type="email" value={email} onChange={e=>setEmail(e.target.value)} placeholder="nombre@correo.cl" aria-label="Email" required/>
          <button type="submit" disabled={loading}>{loading && <span className="spinner"/>}{loading?'Enviando...':'Enviar enlace'}</button>
        </form>}
    <div className="enlaces">
      <button type="button" onClick={onBack} className="link-button"><Icon name="arrowLeft" size={16}/>Volver al inicio de sesión</button>
    </div>
  </LoginShell>;
}

function ResetPassword({token,onDone}){
  const [password,setPassword]=useState('');
  const [loading,setLoading]=useState(false);
  const [mensaje,setMensaje]=useState('');
  const [error,setError]=useState('');
  async function submit(e){
    e.preventDefault();
    setLoading(true); setError('');
    try{
      const r=await api.post('/auth/reset-password',{token,password});
      setMensaje(r.data.mensaje);
    }catch(err){ setError(err.response?.data?.error || 'No se pudo actualizar la contraseña'); }
    finally{ setLoading(false); }
  }
  return <LoginShell>
    <div className="login-head"><SignE size={40}/><h1>Definir nueva contraseña</h1></div>
    {mensaje
      ? <>
          <p className="badge ok">{mensaje}</p>
          <button type="button" onClick={onDone} style={{width:'100%'}}>Ir a iniciar sesión</button>
        </>
      : <form onSubmit={submit}>
          {error && <p className="badge off">{error}</p>}
          <label htmlFor="reset-clave">Nueva contraseña</label>
          <input id="reset-clave" data-clave="" type="password" autoComplete="new-password" value={password} onChange={e=>setPassword(e.target.value)} placeholder="Mínimo 8 caracteres" aria-label="Nueva contraseña" required minLength={8}/>
          <button type="submit" disabled={loading}>{loading && <span className="spinner"/>}{loading?'Guardando...':'Guardar contraseña'}</button>
        </form>}
  </LoginShell>;
}

// Cambio de contraseña obligatorio al primer ingreso: el admin crea la cuenta con una clave
// temporal y el backend bloquea todo hasta que la persona defina la suya. Esta pantalla es la
// única salida de ese estado (además de "Salir"); el backend exige la clave actual.
function CambiarPasswordObligatorio({onListo,onSalir}){
  const [actual,setActual]=useState(''),[nueva,setNueva]=useState(''),[confirmar,setConfirmar]=useState('');
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState('');
  async function submit(e){
    e.preventDefault();
    setError('');
    if(nueva!==confirmar){ setError('Las nuevas contraseñas no coinciden'); return; }
    setLoading(true);
    try{
      const r=await api.post('/auth/change-password',{passwordActual:actual,passwordNueva:nueva});
      // Cambiar la clave revoca los tokens anteriores: la app nativa (que no usa cookie) debe
      // quedarse con el nuevo para no perder la sesión. En la web la cookie ya viene renovada.
      guardarSesionNativa(r.data?.token);
      onListo();
    }catch(err){ setError(err.response?.data?.error || 'No se pudo cambiar la contraseña'); }
    finally{ setLoading(false); }
  }
  return <LoginShell>
    <div className="login-head"><SignE size={40}/><h1>Crea tu nueva contraseña</h1></div>
    <p className="lead">Tu cuenta se creó con una contraseña temporal. Antes de continuar, define una contraseña propia.</p>
    <form onSubmit={submit}>
      {error && <p className="badge off">{error}</p>}
      <label htmlFor="cpo-actual">Contraseña actual</label>
      <input id="cpo-actual" data-clave="" type="password" autoComplete="current-password" value={actual} onChange={e=>setActual(e.target.value)} aria-label="Contraseña actual" required/>
      <label htmlFor="cpo-nueva">Nueva contraseña</label>
      <input id="cpo-nueva" data-clave="" type="password" autoComplete="new-password" value={nueva} onChange={e=>setNueva(e.target.value)} placeholder="Mínimo 8 caracteres" aria-label="Nueva contraseña" required minLength={8}/>
      <label htmlFor="cpo-confirmar">Confirmar nueva contraseña</label>
      <input id="cpo-confirmar" data-clave="" type="password" autoComplete="new-password" value={confirmar} onChange={e=>setConfirmar(e.target.value)} aria-label="Confirmar nueva contraseña" required minLength={8}/>
      <button type="submit" disabled={loading}>{loading && <span className="spinner"/>}{loading?'Guardando...':'Guardar y continuar'}</button>
    </form>
    <div className="enlaces">
      <button type="button" onClick={onSalir} className="link-button"><Icon name="logout" size={16}/>Salir</button>
    </div>
  </LoginShell>;
}

function PagoBanner({estado,monto,orden,onClose}){
  if(!estado) return null;
  monto=/^\d{1,7}$/.test(monto||'')?monto:null;
  orden=/^[A-Za-z0-9]{1,26}$/.test(orden||'')?orden:null;
  const montoTxt=monto?` de $${Number(monto).toLocaleString('es-CL')}`:'';
  const textos={
    aprobado:{cls:'ok',texto:`Pago aprobado${monto?` por $${Number(monto).toLocaleString('es-CL')}`:''}.`},
    rechazado:{cls:'off',texto:'El pago fue rechazado. Intenta con otra tarjeta.'},
    cancelado:{cls:'off',texto:'Pago cancelado.'},
    // El cupo se ocupó entre que empezaste a pagar y la confirmación: el backend anula el cargo en Webpay.
    reembolsado:{cls:'off',texto:`No pudimos reservar: el último cupo se ocupó justo antes de confirmar tu pago. Anulamos el cobro${montoTxt} en Webpay, así que no se te cobrará nada. Según tu banco, la devolución puede tardar unos días hábiles en verse en tu cartola.`},
    sin_cupo:{cls:'off',texto:`No pudimos reservar: el último cupo se ocupó justo antes de confirmar tu pago${montoTxt}. Todavía no logramos anular el cobro en Webpay; lo seguiremos intentando automáticamente. Si en 5 días hábiles no ves la devolución, escríbenos a ${CONTACTO_LEGAL}${orden?` indicando la orden de compra ${orden}`:''}.`},
    error:{cls:'off',texto:'Ocurrió un error al confirmar el pago.'}
  };
  const info=textos[estado];
  if(!info) return null;
  return <div className="pago-banner">
    {/* Botón real (no un <p onClick>): así se puede cerrar el aviso con el teclado, no solo con el mouse. */}
    <button type="button" className={'badge '+info.cls} onClick={onClose} aria-label={`${info.texto} Cerrar aviso`}>
      <span>{info.texto}</span><Icon name="x" size={16} className="cerrar"/>
    </button>
  </div>;
}

function SignBand({titulo,children}){
  return <div className="sign-band">
    <div className="inner">
      <h1>{titulo}</h1>
      {children}
    </div>
  </div>;
}

function App(){
 const [user,setUser]=useState(null);
 const [checkingSession,setCheckingSession]=useState(true);
 const [showLogin,setShowLogin]=useState(false);
 const [authView,setAuthView]=useState('login');
 const [resetToken,setResetToken]=useState(null);
 const [contratoToken,setContratoToken]=useState(null);
 const [pago,setPago]=useState(null);
 const [reservaCodigo,setReservaCodigo]=useState(null);
 // El formulario de postulación vive en la URL (?postular): así el botón "atrás" lo cierra en vez de
 // sacar a la persona del sitio, y se puede volver a él.
 const [pagosDueno,setPagosDueno]=useState(null);
 const [mostrarSolicitud,setMostrarSolicitud]=useState(()=>new URLSearchParams(window.location.search).has('postular'));
 const [sesionExpirada,setSesionExpirada]=useState(false);
 const [verConfig,setVerConfig]=useState(false);
 // Pestaña con que abre el panel del dueño al volver de Configuración (p. ej. «soporte»).
 const [tabDueno,setTabDueno]=useState(undefined);
 // «Reportar un problema» también es una página propia en la URL (?reportar), igual que postular:
 // el botón "atrás" vuelve a donde estaba la persona y el enlace se puede compartir.
 const [mostrarReporte,setMostrarReporte]=useState(()=>new URLSearchParams(window.location.search).has('reportar'));
 // La pantalla de seguridad es de la sesión: al salir (o expirar) se cierra, para que la próxima
 // persona que entre en este equipo no la encuentre abierta.
 useEffect(()=>{ if(!user) setVerConfig(false); },[user]);
 const reservaCfg=useReservaConfig();
 function abrirSolicitud(){
   const url=new URL(window.location.href); url.search='?postular';
   window.history.pushState({postular:true},'',url);
   setMostrarSolicitud(true);
 }
 function cerrarSolicitud(){
   if(window.history.state?.postular) window.history.back();
   else { window.history.replaceState({},'',window.location.pathname); setMostrarSolicitud(false); }
 }
 // Conserva los demás parámetros (p. ej. ?ticket=) para que al volver se vea lo mismo que antes.
 function abrirReporte(){
   const url=new URL(window.location.href); url.searchParams.set('reportar','');
   window.history.pushState({reportar:true},'',url);
   setMostrarReporte(true);
   window.scrollTo?.(0,0);
 }
 function cerrarReporte(){
   if(window.history.state?.reportar) window.history.back();
   else {
     const url=new URL(window.location.href); url.searchParams.delete('reportar');
     window.history.replaceState({},'',url); setMostrarReporte(false);
   }
 }
 useEffect(()=>{
   const onPop=()=>{
     const q=new URLSearchParams(window.location.search);
     setMostrarSolicitud(q.has('postular'));
     setMostrarReporte(q.has('reportar'));
   };
   window.addEventListener('popstate',onPop);
   return ()=>window.removeEventListener('popstate',onPop);
 },[]);
 const [ticketCodigo,setTicketCodigo]=useState(null);
 // Cada lectura con el botón de cámara remonta el panel del dueño para que tome el ticket nuevo.
 const [lecturaQR,setLecturaQR]=useState(0);
 const [legalPage,setLegalPage]=useState(null);

 function cerrarLegal(){
   setLegalPage(null);
   const url=new URL(window.location.href);
   url.searchParams.delete('legal');
   window.history.replaceState({},'',url);
 }

 // El QR del ticket abre la web con ?ticket=CODIGO. Se deja en la URL mientras se muestra la
 // vista pública, para que recargar la página (o guardarla) no la pierda.
 // Lo que lee el botón de cámara sigue el mismo camino que el enlace del QR: queda en la URL y
 // App decide qué mostrar (vista pública con tiempo y monto, o el cobro si es el dueño).
 function abrirTicketEscaneado(codigo){
   const url=new URL(window.location.href);
   url.searchParams.set('ticket',codigo);
   window.history.replaceState({},'',url);
   setTicketCodigo(codigo);
   setLecturaQR(n=>n+1);
 }

 function cerrarTicket(){
   setTicketCodigo(null);
   const url=new URL(window.location.href);
   url.searchParams.delete('ticket');
   window.history.replaceState({},'',url);
 }

 useEffect(()=>{
   const params=new URLSearchParams(window.location.search);
   const reset=params.get('reset');
   const contrato=params.get('contrato');
   const pagoEstado=params.get('pago');
   const reserva=params.get('reserva');
   const ticket=params.get('ticket');
   const legal=params.get('legal');
   // Vuelta de Webpay tras pagar una liquidación, o enlace del correo mensual: abre la pestaña Pagos.
   const liquidacion=params.get('liquidacion');
   const panel=params.get('panel');
   if(liquidacion || panel==='pagos') setPagosDueno({aviso:['pagada','rechazada','cancelada'].includes(liquidacion)?liquidacion:undefined});
   if(ticket) setTicketCodigo(ticket);
   if(reset) setResetToken(reset);
   if(contrato) setContratoToken(contrato);
   if(pagoEstado) setPago({estado:pagoEstado, monto:params.get('monto'), orden:params.get('orden')});
   if(reserva) setReservaCodigo(reserva);
   if(['privacidad','terminos','cookies'].includes(legal)) setLegalPage(legal);
   // El comprobante de la última reserva pagada sobrevive a una recarga o a volver atrás.
   try{
     if(reserva) localStorage.setItem(CLAVE_ULTIMA_RESERVA,reserva);
     else { const guardada=localStorage.getItem(CLAVE_ULTIMA_RESERVA); if(guardada && !ticket) setReservaCodigo(guardada); }
   }catch{ /* sin almacenamiento local: solo se pierde el respaldo */ }
   if(reset || contrato || pagoEstado || reserva || liquidacion || panel){
     const url=new URL(window.location.href);
     url.search='';
     if(ticket) url.searchParams.set('ticket',ticket);
     if(legal) url.searchParams.set('legal',legal);
     window.history.replaceState({},'',url);
   }
 },[]);

 // La sesión ya no se guarda en localStorage: se restaura preguntándole al servidor, que decide
 // según la cookie httpOnly que el navegador manda solo (si no hay cookie o ya expiró, responde 401
 // y se sigue sin sesión, sin error visible).
 useEffect(()=>{
   api.get('/auth/me')
     .then(r=>setUser(r.data))
     .catch(()=>{})
     .finally(()=>setCheckingSession(false));
 },[]);

 async function salir(){
   try{ await api.post('/auth/logout'); } catch{ /* si ya no hay sesión, no importa */ }
   guardarSesionNativa(null);
   setUser(null);
 }

 useEffect(()=>{
   const onLogout=()=>setUser(u=>{ if(u) setSesionExpirada(true); return null; });
   window.addEventListener('auth:logout',onLogout);
   return ()=>window.removeEventListener('auth:logout',onLogout);
 },[]);

 // Si cualquier petición choca con el bloqueo de cambio obligatorio (403), se marca al usuario para
 // que caiga en esa pantalla, aunque el estado local no tuviera la marca todavía.
 // Lo mismo con el contrato de los dueños: un 403 CONTRACT_REQUIRED lleva a la pantalla de firma.
 useEffect(()=>{
   const onContrato=()=>setUser(u=>u?{...u,contratoPendiente:true}:u);
   window.addEventListener('auth:contract-required',onContrato);
   return ()=>window.removeEventListener('auth:contract-required',onContrato);
 },[]);

 useEffect(()=>{
   const onMustChange=()=>setUser(u=>u?{...u,debeCambiarPassword:true}:u);
   window.addEventListener('auth:must-change-password',onMustChange);
   return ()=>window.removeEventListener('auth:must-change-password',onMustChange);
 },[]);

 const abrirLogin=()=>{setShowLogin(true);setAuthView('login');};

 // Contador de conectados del panel "En vivo": solo la sección en que está esta pestaña.
 const puedeReportar=!user||['USUARIO','CLIENTE'].includes(user.rol);
 const vista=legalPage?'legal':mostrarSolicitud?'postular':(mostrarReporte&&puedeReportar)?'reportar':resetToken?'reset':(showLogin&&!user)?'login':null;
 usePresencia(seccionActual({user,ticketCodigo,vista}));

 if(checkingSession) return (
  <div className="login-shell acceso precarga" role="status" aria-live="polite">
   <div className="precarga-marca" aria-hidden="true">
    <svg className="precarga-aro" viewBox="0 0 120 120" focusable="false">
     <circle className="pista" cx="60" cy="60" r="54"/>
     <circle className="trazo" cx="60" cy="60" r="54" pathLength="100"/>
    </svg>
    <SignE size={58}/>
   </div>
   <p className="precarga-nombre">Estacionados</p>
   <div className="precarga-via" aria-hidden="true"><span/></div>
   <p className="precarga-txt">Cargando sesión</p>
  </div>
 );

 // Cuenta marcada para cambio obligatorio: solo puede cambiar la clave o salir. El backend igual
 // bloquea todo lo demás (ver auth.middleware.js), así que esto es la cara visible de esa regla.
 if(user?.debeCambiarPassword){
   return <CambiarPasswordObligatorio
     onListo={()=>setUser(u=>({...u,debeCambiarPassword:false}))}
     onSalir={salir}
   />;
 }

 // Dueño que aún no firma el contrato vigente: el backend le bloquea todo lo demás.
 if(user?.contratoPendiente){
   return <FirmaContrato onListo={()=>setUser(u=>({...u,contratoPendiente:false}))} onSalir={salir}/>;
 }

 // Enlace del contrato que llega en el correo de aprobación (sin sesión).
 if(contratoToken && !user){
   return <FirmaContrato token={contratoToken}/>;
 }

 if(resetToken){
   return <ResetPassword token={resetToken} onDone={()=>{setResetToken(null); setShowLogin(true); setAuthView('login');}}/>;
 }

 if(legalPage){
   return <div className="vidrio">
     <Header/>
     <main className="container legal"><LegalPage pagina={legalPage} onVolver={cerrarLegal}/></main>
     <Footer/>
   </div>;
 }

 if(mostrarSolicitud){
   return <div className="vidrio">
     <Header/>
     <main className="container" style={{maxWidth:880}}>
       <div className="vidrio-cabeza"><h1>Postula tu estacionamiento</h1></div>
       <SolicitudClienteForm onCerrar={cerrarSolicitud}/>
     </main>
     <Footer/>
   </div>;
 }

 if(mostrarReporte && puedeReportar){
   return <div className="vidrio">
     <Header user={user} onSalir={salir}/>
     <main className="container" style={{maxWidth:880}}>
       <div className="vidrio-cabeza">
         <h1>Reportar un problema</h1>
         <p>Cada reporte llega a nuestro equipo de soporte y te confirmamos por correo con su número.</p>
       </div>
       <ReportarProblema publico={!user} rol={user?.rol} referenciaInicial={ticketCodigo||''} titulo="Tu reporte" onCerrar={cerrarReporte}/>
     </main>
     <Footer/>
   </div>;
 }

 if(!user && showLogin){
   if(authView==='forgot') return <ForgotPassword onBack={()=>setAuthView('login')}/>;
   return <Login onLogin={u=>{setUser(u);setShowLogin(false);}} onCancel={()=>setShowLogin(false)} onForgot={()=>setAuthView('forgot')}/>;
 }

 // Vista pública del ticket (QR escaneado con la cámara). Un dueño con sesión iniciada no la ve:
 // cae directo al cobro más abajo (ClientePanel).
 if(ticketCodigo && (!user || user.rol!=='CLIENTE')){
   return <div className="vidrio">
     <Header user={user} onSalir={salir} onReportar={user ? undefined : abrirReporte}/>
     <main className="container">
       <TicketPublico
         codigo={ticketCodigo}
         onEntrarDueno={user ? undefined : abrirLogin}
         onCerrar={cerrarTicket}
       />
     </main>
     <Footer/>
     <CookieNotice/>
   </div>;
 }

 if(!user){
   return <div className="vidrio">
     <Header onAcceso={abrirLogin} onPostular={abrirSolicitud} onReportar={abrirReporte}/>
     <SignBand titulo="Encuentra estacionamiento cerca de tu destino">
       <p><span className="live"><span className="live-dot" aria-hidden="true"/>Cupos en tiempo real</span><br/>Sin registro. Reserva tu cupo por {formatCLP(reservaCfg.monto)}, que se descuentan al salir; el tiempo se cobra desde que reservas.</p>
     </SignBand>
     <PagoBanner estado={pago?.estado} monto={pago?.monto} orden={pago?.orden} onClose={()=>setPago(null)}/>
     {sesionExpirada && <div className="pago-banner"><button type="button" className="badge off" role="alert" onClick={()=>setSesionExpirada(false)} aria-label="Tu sesión expiró. Inicia sesión de nuevo para continuar. Cerrar aviso"><span>Tu sesión expiró. Inicia sesión de nuevo para continuar.</span><Icon name="x" size={16} className="cerrar"/></button></div>}
     <main>
       <BuscarCercanos reservaCodigoInicial={reservaCodigo} reservaRecienPagada={pago?.estado==='aprobado'}/>
       <section className="owner-strip" aria-labelledby="owner-strip-titulo">
         <div className="inner">
           <SignE size={40}/>
           <div>
             <h2 id="owner-strip-titulo">¿Administras un estacionamiento?</h2>
             <p>Emite y cobra tickets con QR, mira tu ocupación en tiempo real y revisa lo recaudado en el día.</p>
           </div>
           <div className="acciones">
             <button type="button" className="secondary" onClick={abrirSolicitud}>Postular mi estacionamiento</button>
             <button type="button" className="dark" onClick={abrirLogin}>Ingresar<Icon name="arrowRight" size={16}/></button>
           </div>
         </div>
       </section>
       <ComoFunciona/>
     </main>
     <ChatBot onAbrirSolicitud={abrirSolicitud}/>
     <EscanearTicket onCodigo={abrirTicketEscaneado} rotulo="Escanear mi ticket" ayuda="Apunta al código QR de tu ticket para ver cuánto tiempo llevas y cuánto vas a pagar."/>
     <Footer/>
     <CookieNotice/>
   </div>;
 }

 // Configuración: página aparte (como «Reportar un problema»), sin el panel debajo.
 if(verConfig){
   const volver=()=>{ setTabDueno(undefined); setVerConfig(false); window.scrollTo?.(0,0); };
   // El dueño tiene la pestaña Soporte (tickets con conversación); conductores, la página de reportes.
   const reportar=user.rol==='CLIENTE' ? ()=>{ setTabDueno('soporte'); setVerConfig(false); window.scrollTo?.(0,0); } : (puedeReportar?abrirReporte:undefined);
   return <div className="vidrio">
     <Header user={user} onSalir={salir} onConfiguracion={volver} saludo/>
     <main className="container" style={{maxWidth:720}}>
       <div className="vidrio-cabeza">
         <h1>Configuración</h1>
         <p>Tu cuenta, tu contraseña y la verificación en dos pasos.</p>
       </div>
       <Configuracion user={user} onCerrar={volver} onReportar={reportar}/>
     </main>
     <Footer/>
   </div>;
 }

 // Paneles con sesión: barra flotante con saludo, titular sobre el azul de la marca y tarjetas de vidrio.
 return <div className="vidrio">
   <Header user={user} onSalir={salir} onConfiguracion={()=>{ setVerConfig(true); window.scrollTo?.(0,0); }} saludo/>
   <PagoBanner estado={pago?.estado} monto={pago?.monto} orden={pago?.orden} onClose={()=>setPago(null)}/>
   <main className="container">
     <div className="vidrio-cabeza">
       <h1>{TITULO_PANEL[user.rol]||'Panel'}</h1>
       {BAJADA_PANEL[user.rol] && <p>{BAJADA_PANEL[user.rol]}</p>}
     </div>
     {user.rol==='ADMIN'
       ? <AdminPanel user={user}/>
       : user.rol==='CLIENTE'
       ? <ClientePanel key={lecturaQR} ticketInicial={ticketCodigo} onTicketConsumido={cerrarTicket} tabInicial={pagosDueno?'pagos':tabDueno} avisoPago={pagosDueno?.aviso}/>
       : user.rol==='SOPORTE'
       ? <SoportePanel/>
       : <BuscarCercanos reservaCodigoInicial={reservaCodigo} reservaRecienPagada={pago?.estado==='aprobado'}/>}
   </main>
   {user.rol==='CLIENTE' && <EscanearTicket onCodigo={abrirTicketEscaneado} rotulo="Escanear para cobrar" ayuda="Apunta al código QR del ticket del conductor: si es de uno de tus estacionamientos, pasas directo al cobro."/>}
   {user.rol==='USUARIO' && <EscanearTicket onCodigo={abrirTicketEscaneado} rotulo="Escanear mi ticket" ayuda="Apunta al código QR de tu ticket para ver cuánto tiempo llevas y cuánto vas a pagar."/>}
   <Footer/>
   <CookieNotice/>
 </div>;
}
export default App;
