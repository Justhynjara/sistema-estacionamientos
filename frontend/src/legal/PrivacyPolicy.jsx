import { CONTACTO_LEGAL, NOMBRE_SITIO, ULTIMA_ACTUALIZACION } from './contenido.js';

export default function PrivacyPolicy() {
  return (
    <article>
      <h2>Política de Privacidad</h2>
      <p style={{ color: 'var(--text-muted)' }}>Última actualización: {ULTIMA_ACTUALIZACION}</p>

      <p>
        Esta política explica qué datos personales recoge {NOMBRE_SITIO}, para qué los usa, con quién
        los comparte y qué derechos tienes sobre ellos, conforme a la Ley N.º 19.628 sobre Protección
        de la Vida Privada, vigente en Chile, y a la Ley N.º 21.719, que la reemplaza y entra en vigor
        el 1 de diciembre de 2026.
      </p>

      <h3>1. Qué datos recogemos</h3>
      <ul>
        <li><strong>Si buscas o reservas un cupo:</strong> ningún dato de cuenta — puedes usar esta función sin registrarte. Si reservas, guardamos la patente del vehículo (si la ingresas) y el registro del micropago de $100 CLP.</li>
        <li><strong>Si eres dueño de un estacionamiento, administrador o del equipo de soporte:</strong> nombre, email y una versión cifrada (no reversible) de tu contraseña — nunca guardamos la contraseña en texto plano.</li>
        <li><strong>Si firmas el contrato de dueño de estacionamiento:</strong> tu nombre completo, tu RUT y, si firmas por una empresa, su razón social y RUT, junto con la fecha y la hora de la firma, la dirección IP y el navegador desde el que firmaste, y el texto exacto que aceptaste. Son la prueba de que el contrato se celebró.</li>
        <li><strong>Tickets de estacionamiento:</strong> patente (opcional), hora de entrada y salida, monto cobrado y método de pago. El pago en sí (efectivo o tarjeta) lo recibe directamente el dueño del estacionamiento en su propio POS; nosotros no lo procesamos ni vemos el número de tu tarjeta.</li>
        <li><strong>Arriendos mensuales:</strong> si arriendas un espacio por mes, el dueño del estacionamiento registra tu nombre, tu correo (opcional), la patente de hasta dos vehículos, el valor mensual y los pagos. Solo los ve ese dueño (y el equipo de soporte si lo necesita) y se usan para reconocer tu vehículo en la entrada sin cobrarte. El arriendo es un acuerdo entre tú y el dueño; Estacionados solo lo registra.</li>
        <li><strong>Si postulas tu estacionamiento:</strong> tu nombre, tu RUT, email, teléfono (opcional), la razón social y el RUT de tu empresa si postulas por una, la dirección y coordenadas del lugar, y las fotos que adjuntes. El RUT se usa para completar tu contrato si la postulación se aprueba.</li>
        <li><strong>Ubicación:</strong> si aceptas el permiso de geolocalización de tu navegador para buscar estacionamientos cercanos, esas coordenadas se usan solo para esa búsqueda puntual y no quedan guardadas en nuestros servidores.</li>
        <li><strong>Cámara:</strong> si usas el botón "Escanear" para leer el código QR de un ticket, la imagen de la cámara se procesa solo dentro de tu teléfono para leer el código: no se graba, no se guarda ni se envía a nuestros servidores ni a terceros. Solo el código leído se usa para mostrar ese ticket. El navegador te pedirá permiso antes, y puedes retirarlo cuando quieras.</li>
        <li><strong>Si reportas un problema:</strong> la categoría, el asunto y el detalle que escribas, y opcionalmente el código del ticket o reserva (o, si eres dueño, cuál de tus estacionamientos). Si no tienes cuenta, también tu nombre y tu correo, para poder responderte. Guardamos el número del ticket de soporte y su estado.</li>
        <li><strong>Registro de auditoría:</strong> qué acción administrativa realizó cada administrador y cuándo (por ejemplo, cambiar una tarifa o crear un usuario). Es para trazabilidad interna, no para vigilar a quienes buscan o reservan estacionamiento.</li>
      </ul>
      <p>Solo pedimos los datos necesarios para cada función descrita; no solicitamos ni almacenamos datos que no ocupemos.</p>

      <h3>2. Para qué los usamos</h3>
      <ul>
        <li>Permitirte crear tickets, reservas y postulaciones.</li>
        <li>Que el dueño de un estacionamiento pueda cobrar y llevar su propio historial.</li>
        <li>Enviarte el enlace para recuperar tu contraseña, si lo pides.</li>
        <li>Atender los problemas que nos reportas y responderte por correo.</li>
        <li>Si eres dueño de un estacionamiento, celebrar el contrato de uso de la plataforma, enviarte su copia y poder acreditarlo ante un reclamo.</li>
        <li>Prevenir fraude (por ejemplo, reservas falsas) y mantener la seguridad de la plataforma.</li>
        <li>Cumplir obligaciones legales cuando corresponda.</li>
      </ul>
      <p>No usamos tus datos para publicidad ni los vendemos a terceros.</p>

      <h3>3. Con quién los compartimos</h3>
      <p>Algunos proveedores externos participan en partes puntuales del servicio, cada uno con la información mínima que su función requiere:</p>
      <ul>
        <li><strong>Transbank (Webpay Plus):</strong> procesa el micropago de $100 CLP de las reservas y el pago de la liquidación mensual de los dueños. Tu número de tarjeta va directo a Transbank; nunca pasa por nuestros servidores.</li>
        <li><strong>Render y Neon:</strong> alojan la aplicación y la base de datos.</li>
        <li><strong>Brevo (proveedor de correo SMTP):</strong> envía los correos del sistema: activación de cuentas, recuperación de contraseña, respuesta a las postulaciones, el contrato de los dueños con su copia firmada y la confirmación de los problemas que reportas.</li>
        <li><strong>Atlassian (Jira):</strong> nuestro equipo de soporte gestiona ahí los problemas que reportas. Recibe lo que escribiste en el reporte, tu nombre, tu correo y tu rol (conductor o dueño), y, si los indicaste, el código del ticket o reserva y el estacionamiento. Atlassian guarda esa información en servidores fuera de Chile.</li>
        <li><strong>OpenStreetMap:</strong> entrega las imágenes del mapa. Al cargarlas, tu navegador le revela tu dirección IP a ese servicio, como con cualquier mapa incrustado.</li>
        <li><strong>Nominatim (OpenStreetMap):</strong> convierte en coordenadas las direcciones que escribes en "Desde", "Hacia" o en la postulación. Tu navegador le envía directamente ese texto y tu dirección IP.</li>
        <li><strong>OSRM (project-osrm.org):</strong> calcula la ruta y el tiempo en auto. Tu navegador le envía las coordenadas de tu partida y del estacionamiento elegido, junto con tu dirección IP.</li>
      </ul>
      <p>No usamos Google Analytics, Meta Pixel ni ninguna herramienta de publicidad o rastreo. Más detalles de las cookies que sí usamos en nuestra <a href="/?legal=cookies">Política de Cookies</a>.</p>

      <h3>4. Cuánto tiempo guardamos tus datos</h3>
      <p>
        Mientras tu cuenta o la relación con la plataforma esté activa, y después por el tiempo que exija
        la ley o que sea razonable para resolver disputas o cumplir obligaciones tributarias. Un
        administrador puede eliminar una cuenta desde el panel; al hacerlo, el registro de auditoría
        que esa persona haya generado se conserva, pero sin vincularlo ya a su identidad. Los contratos
        firmados por los dueños se conservan aunque se elimine la cuenta, durante el plazo en que
        puedan servir como prueba ante un reclamo. Los reportes de problemas se conservan mientras
        sirvan para atenderlos y dar seguimiento a reclamos relacionados; si se elimina tu cuenta, el
        reporte queda sin vincularse a ella. El ticket en Jira conserva los datos con que se creó hasta
        que lo eliminemos; puedes pedirlo ejerciendo tus derechos (punto 5).
      </p>

      <h3>5. Tus derechos</h3>
      <p>
        Puedes pedir acceder a tus datos, corregirlos, eliminarlos u oponerte a un uso específico
        (derechos ARCO). Desde el 1 de diciembre de 2026, la Ley 21.719 amplía esto a un derecho de
        portabilidad. Para ejercerlos, escríbenos a <strong>{CONTACTO_LEGAL}</strong>.
      </p>

      <h3>6. Seguridad</h3>
      <p>
        Toda la información viaja cifrada (HTTPS) entre tu navegador y nuestros servidores. Las
        contraseñas se guardan con una función de hash (bcrypt), nunca en texto plano. El acceso a
        funciones administrativas requiere iniciar sesión y respeta el rol de cada cuenta.
      </p>

      <h3>7. Menores de edad</h3>
      <p>Este servicio no está dirigido a menores de 18 años.</p>

      <h3>8. Cambios a esta política</h3>
      <p>Si actualizamos esta política, publicaremos la nueva versión aquí con la fecha correspondiente.</p>
    </article>
  );
}
