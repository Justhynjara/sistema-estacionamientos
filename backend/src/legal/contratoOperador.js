// Contrato de uso de la plataforma para dueños de estacionamientos (operadores).
//
// IMPORTANTE: es un borrador redactado para el proyecto y debe revisarlo un abogado antes de usarse
// con dueños reales. Si cambia CUALQUIER palabra, sube CONTRATO_VERSION: los dueños con una versión
// anterior firmada vuelven a ver el contrato al iniciar sesión y deben aceptarlo de nuevo.
export const CONTRATO_VERSION = '1.0';
export const CONTRATO_TITULO = 'Contrato de uso de la plataforma Estacionados para operadores de estacionamientos';

const PENDIENTE = '[se completa al firmar]';

function describirOperador(op) {
  const persona = `${op.nombre || PENDIENTE}, RUT ${op.rut || PENDIENTE}`;
  return op.razonSocial
    ? `${op.razonSocial}, RUT ${op.rutEmpresa}, representada en este acto por ${persona}`
    : persona;
}

function listarRecintos(recintos) {
  if (!recintos?.length) return 'los recintos que el Operador registre en la plataforma.';
  return recintos.map(r => `«${r.nombre}», ubicado en ${r.direccion}`).join('; ') + '.';
}

// Devuelve el contrato como secciones (para mostrarlo en pantalla) a partir de los datos de las
// partes. empresa = { nombre, rut, domicilio, comuna }; operador = { nombre, rut, razonSocial?, rutEmpresa? }.
export function construirContrato({ empresa, operador = {}, recintos = [] }) {
  const E = empresa;
  const secciones = [
    {
      titulo: 'Comparecencia',
      parrafos: [
        `${E.nombre}, RUT ${E.rut}, con domicilio en ${E.domicilio}, en adelante «Estacionados», y ${describirOperador(operador)}, en adelante «el Operador», celebran el siguiente contrato.`
      ]
    },
    {
      titulo: 'Primera. Objeto',
      parrafos: [
        'Estacionados otorga al Operador una licencia de uso no exclusiva e intransferible de su plataforma tecnológica, que permite publicar los cupos disponibles, las tarifas y los horarios de sus recintos; recibir reservas pagadas con un micropago; emitir tickets con código QR; calcular y registrar los cobros, y consultar estadísticas de uso.',
        `Este contrato cubre ${listarRecintos(recintos)} También cubre los recintos que el Operador agregue más adelante.`
      ]
    },
    {
      titulo: 'Segunda. Naturaleza del servicio',
      parrafos: [
        'Estacionados es únicamente un proveedor de software. No opera, administra, arrienda ni explota los recintos, no recibe vehículos y no asume su guarda ni su custodia.',
        'El Operador presta el servicio de estacionamiento por su cuenta y riesgo, y es el proveedor de ese servicio frente a los conductores para los efectos de la Ley N° 19.496 sobre protección de los derechos de los consumidores y de la Ley N° 20.967 que regula el cobro de servicios de estacionamientos.',
        'Entre las partes no existe relación laboral, sociedad, mandato ni agencia.'
      ]
    },
    {
      titulo: 'Tercera. Responsabilidad sobre los vehículos',
      parrafos: [
        'El Operador es el único responsable de la guarda y custodia de los vehículos que ingresen a sus recintos, de sus accesorios y de las especies que haya en su interior.',
        'En consecuencia, el Operador responde de forma exclusiva por los robos, hurtos, daños, choques, incendios, inundaciones y cualquier otro perjuicio que sufran los vehículos o las personas dentro de sus recintos o con ocasión del servicio, ya sea por hechos propios, de sus trabajadores o de terceros, en los términos que establece la ley.',
        'Lo anterior regula la relación entre las partes y no limita los derechos que la ley reconoce a los conductores frente al Operador.'
      ]
    },
    {
      titulo: 'Cuarta. Indemnidad',
      parrafos: [
        'El Operador mantendrá indemne a Estacionados frente a todo reclamo, denuncia, demanda, multa o sanción de conductores, autoridades o terceros que tenga su origen en la operación de sus recintos, incluidos los hechos descritos en la cláusula tercera.',
        'El Operador reembolsará a Estacionados los gastos razonables en que incurra para defenderse, incluidas las costas y los honorarios de abogados. Estacionados avisará al Operador del reclamo apenas lo conozca, para que pueda asumir su defensa.'
      ]
    },
    {
      titulo: 'Quinta. Obligaciones del Operador',
      parrafos: [
        'a) Contar con la patente municipal, los permisos y las autorizaciones que exija la ley para operar cada recinto, y mantenerlos vigentes.',
        'b) Cumplir la normativa sobre estacionamientos y protección al consumidor, incluido el cobro por el tiempo efectivamente utilizado y la exhibición clara de las tarifas.',
        'c) Mantener medidas de seguridad adecuadas a cada recinto, como iluminación, control de acceso y vigilancia. Se recomienda contratar un seguro de responsabilidad civil que cubra los daños a los vehículos.',
        'd) Mantener actualizados en la plataforma los cupos, las tarifas y los horarios, y respetar las tarifas publicadas.',
        'e) Respetar las reservas pagadas mientras estén vigentes. El tiempo de una reserva se cobra desde que el conductor la paga, según la hora que registra la plataforma, y el valor de la reserva se descuenta al cobrar la salida del vehículo.',
        'f) Atender directamente los reclamos de los conductores.',
        'g) Usar la plataforma solo para fines lícitos y según sus instrucciones de uso.'
      ]
    },
    {
      titulo: 'Sexta. Cuentas y credenciales',
      parrafos: [
        'El Operador es responsable de las cuentas de su personal y de mantener sus contraseñas en reserva. Toda acción realizada con sus credenciales se entiende realizada por el Operador.',
        'El Operador avisará de inmediato a Estacionados si detecta un uso no autorizado. Se recomienda activar la verificación en dos pasos.'
      ]
    },
    {
      titulo: 'Séptima. Precio y forma de pago',
      parrafos: [
        'Por el uso de la plataforma, el Operador pagará a Estacionados una comisión del 20 % (IVA incluido) de sus ingresos mensuales por estacionamiento. Los ingresos se calculan con los tickets registrados en la plataforma en el mes calendario: la suma de lo cobrado al salir y de los micropagos de reserva, incluidos los de reservas que expiraron sin usarse. No se cobra mantención fija.',
        'Los micropagos de reserva se recaudan mediante Webpay a nombre de Estacionados. En los primeros 5 días de cada mes, Estacionados envía al Operador una liquidación del mes anterior con sus ingresos, la comisión y los micropagos recaudados. Si los micropagos superan la comisión, Estacionados abona la diferencia al Operador dentro de los 10 días siguientes; si no alcanzan, el Operador paga el saldo en ese mismo plazo, contra el documento tributario correspondiente.',
        'El Operador puede objetar la liquidación dentro de los 10 días siguientes a recibirla, indicando los tickets que estime mal registrados. Si el atraso en un pago supera los 15 días, Estacionados puede suspender el servicio, con un aviso previo de 5 días.',
        'Estacionados puede modificar la comisión con un aviso de 30 días. Si el Operador no está de acuerdo, puede terminar el contrato sin costo antes de que el cambio rija.'
      ]
    },
    {
      titulo: 'Octava. Equipos',
      parrafos: [
        'Estacionados entrega en comodato dos impresoras térmicas por recinto: una en uso y otra de reemplazo. Siguen siendo de propiedad de Estacionados y el Operador debe devolverlas al término del contrato en buen estado, salvo el desgaste normal. La pérdida o el daño por mal uso son de cargo del Operador.'
      ]
    },
    {
      titulo: 'Novena. Datos personales',
      parrafos: [
        'Para emitir tickets y reservas, la plataforma trata datos de los conductores, como la patente, los horarios, los montos y, en las reservas, su correo electrónico.',
        'El Operador usará esos datos solo para prestar el servicio de estacionamiento, guardará reserva sobre ellos y no los cederá a terceros salvo obligación legal. Cumplirá la Ley N° 19.628 y, desde su entrada en vigencia, la Ley N° 21.719. Estacionados trata los datos según su Política de Privacidad.'
      ]
    },
    {
      titulo: 'Décima. Disponibilidad y responsabilidad de Estacionados',
      parrafos: [
        'Estacionados hará esfuerzos razonables para mantener la plataforma disponible, con una meta de 99 % mensual, pero no garantiza un servicio ininterrumpido ni libre de errores. No responde por fallas de servicios de terceros, como internet, Webpay, los proveedores de nube o de mapas.',
        'El Operador debe contar con un procedimiento alternativo, como un registro manual, para seguir atendiendo si la plataforma no está disponible.',
        'Salvo dolo o culpa grave, la responsabilidad total de Estacionados por este contrato se limita al monto pagado por el Operador en los 3 meses anteriores al hecho que la origine.'
      ]
    },
    {
      titulo: 'Undécima. Propiedad intelectual',
      parrafos: [
        'El software, la marca y los diseños de la plataforma son de Estacionados. El Operador no puede copiarlos, modificarlos, descompilarlos ni ponerlos a disposición de terceros.',
        'El Operador conserva sus derechos sobre el nombre y las fotos de sus recintos, y autoriza a Estacionados a mostrarlos en la plataforma mientras dure el contrato.'
      ]
    },
    {
      titulo: 'Duodécima. Vigencia y término',
      parrafos: [
        'El contrato rige desde su firma y por tiempo indefinido. Cualquiera de las partes puede terminarlo con un aviso escrito de 30 días.',
        'Estacionados puede suspender el servicio o terminar el contrato de inmediato ante un incumplimiento grave, como el no pago reiterado, el fraude, el uso ilícito de la plataforma o un riesgo para los conductores.',
        'Al término, los recintos dejan de publicarse, el Operador puede pedir una copia de su historial dentro de los 30 días siguientes y debe devolver los equipos. Las cláusulas tercera, cuarta, novena y décima siguen aplicándose a los hechos ocurridos durante la vigencia del contrato.'
      ]
    },
    {
      titulo: 'Decimotercera. Modificaciones y comunicaciones',
      parrafos: [
        'Estacionados puede actualizar este contrato con un aviso de 30 días por correo electrónico y en la plataforma. Cada nueva versión requiere una nueva aceptación del Operador; si no la acepta, puede terminar el contrato sin costo.',
        'Las comunicaciones entre las partes son válidas por correo electrónico, a las direcciones registradas en la plataforma.'
      ]
    },
    {
      titulo: 'Decimocuarta. Firma electrónica',
      parrafos: [
        'Las partes acuerdan celebrar este contrato por medios electrónicos. La aceptación del Operador, al escribir su nombre y su RUT y confirmar expresamente su conformidad, constituye una firma electrónica simple conforme a la Ley N° 19.799 y produce los mismos efectos que una firma manuscrita.',
        'Estacionados conserva un registro de la versión aceptada, la fecha, la hora, la dirección IP y una huella digital (SHA-256) del texto, y envía una copia al correo electrónico del Operador.'
      ]
    },
    {
      titulo: 'Decimoquinta. Ley aplicable y domicilio',
      parrafos: [
        `Este contrato se rige por la ley chilena. Para todos sus efectos, las partes fijan su domicilio en la comuna de ${E.comuna} y se someten a la competencia de sus tribunales ordinarios de justicia.`
      ]
    }
  ];
  return { version: CONTRATO_VERSION, titulo: CONTRATO_TITULO, secciones };
}

// Texto plano completo, incluida la constancia de la firma: es exactamente lo que se guarda y sobre
// lo que se calcula la huella SHA-256.
export function textoPlano(contrato, constancia) {
  const cuerpo = contrato.secciones.map(s => `${s.titulo}\n${s.parrafos.join('\n')}`).join('\n\n');
  return `${contrato.titulo}\nVersión ${contrato.version}\n\n${cuerpo}${constancia ? `\n\n${constancia}` : ''}\n`;
}

export function constanciaFirma({ operador, fecha }) {
  const cuando = new Intl.DateTimeFormat('es-CL', { dateStyle: 'long', timeStyle: 'medium', timeZone: 'America/Santiago' }).format(fecha);
  const quien = operador.razonSocial
    ? `${operador.nombre}, RUT ${operador.rut}, en representación de ${operador.razonSocial}, RUT ${operador.rutEmpresa}`
    : `${operador.nombre}, RUT ${operador.rut}`;
  return `Firmado electrónicamente por ${quien}, el ${cuando} (hora de Chile).`;
}
