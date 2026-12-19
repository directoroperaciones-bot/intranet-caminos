/* =====================================================================
   Supabase simulado · Intranet Caminos
   Reemplaza a supabase-js en pruebas/demo.html. Guarda todo en memoria
   (al recargar vuelve a empezar) y expone la misma API que usa app.js:
   auth, from() con filtros, rpc(), storage y functions.

   Imita las reglas RLS principales para que cada rol vea lo que le toca,
   pero NO reemplaza las pruebas de permisos en Postgres
   (supabase/pruebas): sirve para la interfaz.

   Datos sembrados: personas FICTICIAS de ejemplo (correo @caminos.example),
   todas entran directo; el primer ingreso (cambio de contraseña y datos) se
   ve al crear una cuenta nueva desde Equipo.
   una sede (Bogotá), turnos de ejemplo y 45 días de jornadas generadas
   con una semilla fija. Contraseña de todas las cuentas: clave1234.
   ===================================================================== */
(function () {
  'use strict';

  const CLAVE_DEMO = 'clave1234';
  const TZ = 'America/Bogota';
  const OFFSET_H = 5; // Bogotá: UTC−5 todo el año
  const LATENCIA = 70;

  // ---------- Utilidades ----------
  let semilla = 20261006;
  function azar() { // mulberry32
    semilla |= 0; semilla = (semilla + 0x6D2B79F5) | 0;
    let t = Math.imul(semilla ^ (semilla >>> 15), 1 | semilla);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  const entre = (a, b) => a + Math.floor(azar() * (b - a + 1));
  const clonar = (x) => (x == null ? x : JSON.parse(JSON.stringify(x)));
  const ahoraISO = () => new Date().toISOString();
  const uuid = () => 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16); });
  function fechaHoy() {
    const p = {};
    new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date()).forEach((x) => { p[x.type] = x.value; });
    return `${p.year}-${p.month}-${p.day}`;
  }
  function minutoAhora() {
    const p = {};
    new Intl.DateTimeFormat('en-CA', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).forEach((x) => { p[x.type] = x.value; });
    return +p.hour * 60 + +p.minute;
  }
  function sumarDias(iso, n) { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
  const isodow = (iso) => { const g = new Date(iso + 'T12:00:00Z').getUTCDay(); return g === 0 ? 7 : g; };
  const toMin = (t) => (t ? +t.slice(0, 2) * 60 + +t.slice(3, 5) : null);
  // fecha local + minutos → timestamptz ISO
  function marcaISO(fecha, min) {
    const [y, m, d] = fecha.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d, OFFSET_H, 0, 0) + min * 60000 + entre(0, 59) * 1000).toISOString();
  }
  // Igual que marcaISO pero sin azar (no mueve la semilla de los datos de ejemplo)
  const marcaFija = (fecha, min) => { const [y, m, d] = fecha.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d, OFFSET_H, 0, 0) + min * 60000).toISOString(); };
  const hhmmss = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}:00`;
  function minutoDe(iso) {
    const p = {};
    new Intl.DateTimeFormat('en-CA', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso)).forEach((x) => { p[x.type] = x.value; });
    return +p.hour * 60 + +p.minute;
  }
  const err = (message, code) => ({ message, code: code || 'P0001', details: null, hint: null });
  const espera = () => new Promise((r) => setTimeout(r, LATENCIA));

  // ---------- Datos sembrados ----------
  const HOY = fechaHoy();
  // Destinatarios fijos del informe de la tarjeta (los mismos de la Edge Function)
  const INFORME_PARA = ['financiero@agenciacaminos.com.co', 'director@agenciacaminos.com.co'];
  const correosEnviados = [];
  const db = {
    sedes: [{ id: 1, nombre: 'Bogotá', zona_horaria: TZ, ips_oficina: [] }],
    areas: [{ id: 1, nombre: 'Gerencia' }, { id: 2, nombre: 'Ventas' }, { id: 3, nombre: 'Operaciones' }, { id: 4, nombre: 'Contabilidad' }],
    turnos: [
      { id: 1, sede_id: 1, codigo: '1', nombre: 'Turno 1', entrada: '07:00:00', salida_almuerzo: '12:00:00', regreso_almuerzo: '13:00:00', salida: '16:30:00', activo: true },
      { id: 2, sede_id: 1, codigo: '2', nombre: 'Turno 2', entrada: '07:00:00', salida_almuerzo: '12:00:00', regreso_almuerzo: '13:00:00', salida: '16:00:00', activo: true },
      { id: 3, sede_id: 1, codigo: '3', nombre: 'Turno 3', entrada: '08:00:00', salida_almuerzo: '13:00:00', regreso_almuerzo: '14:00:00', salida: '17:30:00', activo: true },
      { id: 4, sede_id: 1, codigo: '4', nombre: 'Turno 4', entrada: '08:00:00', salida_almuerzo: '13:00:00', regreso_almuerzo: '14:00:00', salida: '17:00:00', activo: true },
      { id: 5, sede_id: 1, codigo: 'S1', nombre: 'Sábado 1', entrada: '08:00:00', salida_almuerzo: null, regreso_almuerzo: null, salida: '12:00:00', activo: true },
      { id: 6, sede_id: 1, codigo: 'D', nombre: 'Descanso', entrada: null, salida_almuerzo: null, regreso_almuerzo: null, salida: null, activo: true },
      { id: 7, sede_id: 1, codigo: 'V', nombre: 'Vacaciones', entrada: null, salida_almuerzo: null, regreso_almuerzo: null, salida: null, activo: true },
    ],
    perfiles: [], configuracion: [], horario_base: [], horario_rotacion: [], malla: [], malla_historial: [], marcas: [], ajustes_jornada: [],
    herramientas: [
      { id: 1, nombre: 'Gestor de reservas', descripcion: 'La app de operación de Caminos: ventas, reservas, pasajeros y proveedores.', icono: 'reservas', pie: 'AppSheet', url: 'https://www.appsheet.com/start/eb769707-eafd-445c-aa00-eb637321ef76#appName=GESTORDERESERVAS-CAMINOS2-850658711&view=INICIO', orden: 1, areas_visibles: null, activo: true },
      { id: 2, nombre: 'Caminos Documentos', descripcion: 'Cotizaciones, confirmaciones, vouchers e itinerarios con el diseño de Caminos.', icono: 'documentos', pie: 'Claude', url: 'https://claude.ai/artifact/WPzKkP7MwdKBaGrrGVpZ1Y', orden: 2, areas_visibles: null, activo: true },
      { id: 3, nombre: 'Cotizador OMNIAXIS', descripcion: 'Plantilla maestra del cotizador.', icono: 'cotizador', pie: 'Google Sheets', url: 'https://docs.google.com/spreadsheets/d/1n_wPCi90RUk69Yiclf-Uc1viJZIWQs7Qc1Z5k1ZUWM0/edit?gid=131584006#gid=131584006', orden: 3, areas_visibles: null, activo: true },
      { id: 4, nombre: 'Página web de Caminos', descripcion: 'El sitio oficial de la agencia, el que ven los clientes.', icono: 'globo', pie: 'Sitio web', url: 'https://agenciacaminos.com.co/', orden: 4, areas_visibles: null, activo: true },
    ],
    comunicados: [], comunicado_imagenes: [], comunicado_lecturas: [], solicitudes: [], solicitud_adjuntos: [], revisores: [],
    grupos: [], equipos: [], viaticos: [], viatico_gastos: [], avisos_correo: [],
    tc_tarjetas: [], tc_categorias: [], tc_extractos: [], tc_registros: [], tc_movimientos: [], tc_envios: [],
    ventas_informe: [], ventas_estado: [],
    clientes_ext: [], ventas_cliente: [], cobros_cliente: [], cuentas_cliente: [], cuentas_cobro: [], cuentas_cobro_ventas: [],
  };
  // IP con la que «llega» el navegador de la demostración y llaves de los computadores autorizados
  const IP_DEMO = '190.25.14.7';
  const llavesEquipo = {};
  const SERIAL = ['sedes', 'areas', 'turnos', 'malla_historial', 'marcas', 'herramientas', 'comunicados', 'comunicado_imagenes', 'solicitudes', 'solicitud_adjuntos', 'grupos', 'equipos', 'viaticos', 'viatico_gastos', 'avisos_correo', 'tc_tarjetas', 'tc_categorias', 'tc_extractos', 'tc_registros', 'tc_movimientos'];
  const CLAVES = {
    malla: ['persona_id', 'fecha'], horario_base: ['persona_id', 'semana', 'dia'], horario_rotacion: ['persona_id'], comunicado_lecturas: ['comunicado_id', 'persona_id'],
    revisores: ['persona_id'], configuracion: ['clave'], perfiles: ['id'], turnos: ['sede_id', 'codigo'], marcas: ['persona_id', 'fecha', 'tipo'], ajustes_jornada: ['persona_id', 'fecha'],
  };
  const sigId = {};

  // Personas ficticias (correo @caminos.example, dominio reservado para ejemplos)
  const GENTE = [
    { id: 'a0000000-0000-4000-8000-000000000001', nombre: 'Andrea Rojas', correo: 'andrea.rojas@caminos.example', area_id: 1, rol: 'gerente', es_admin: true, etiqueta: 'Gerencia y administración' },
    { id: 'a0000000-0000-4000-8000-000000000002', nombre: 'Carolina Méndez', correo: 'carolina.mendez@caminos.example', area_id: 3, rol: 'directora', etiqueta: 'Directora de operaciones', horario: [3, 3, 3, 3, 4, 5] },
    { id: 'a0000000-0000-4000-8000-000000000003', nombre: 'Julián Torres', correo: 'julian.torres@caminos.example', area_id: 4, rol: 'supervisor', etiqueta: 'Supervisor (contabilidad)', horario: [1, 1, 1, 1, 2, null] },
    { id: 'a0000000-0000-4000-8000-000000000004', nombre: 'Daniela Castro', correo: 'daniela.castro@caminos.example', area_id: 2, rol: 'colaborador', etiqueta: 'Colaboradora (ventas)', horario: [1, 1, 1, 1, 2, 5], hoyLibre: true },
    { id: 'a0000000-0000-4000-8000-000000000005', nombre: 'Santiago Pérez', correo: 'santiago.perez@caminos.example', area_id: 2, rol: 'colaborador', horario: [3, 3, 3, 3, 4, null] },
    { id: 'a0000000-0000-4000-8000-000000000006', nombre: 'Valentina Ruiz', correo: 'valentina.ruiz@caminos.example', area_id: 3, rol: 'colaborador', horario: [1, 1, 1, 1, 2, 5] },
    { id: 'a0000000-0000-4000-8000-000000000007', nombre: 'Felipe Moreno', correo: 'felipe.moreno@caminos.example', area_id: 2, rol: 'colaborador', horario: [3, 3, 3, 3, 4, 5], tardon: true },
    { id: 'a0000000-0000-4000-8000-000000000008', nombre: 'Laura Gómez', correo: 'laura.gomez@caminos.example', area_id: 3, rol: 'colaborador', activo: false },
  ];
  const ID = {};
  GENTE.forEach((g) => { ID[g.nombre.split(' ')[0].toLowerCase()] = g.id; });

  const usuarios = GENTE.map((g) => ({
    id: g.id, email: g.correo, password: CLAVE_DEMO, banned: g.activo === false,
    user_metadata: g.primerIngreso ? { debe_cambiar_contrasena: true } : {},
  }));
  db.perfiles = GENTE.map((g) => ({
    id: g.id, nombre: g.nombre, correo: g.correo, area_id: g.area_id, sede_id: 1, rol: g.rol, es_admin: !!g.es_admin,
    activo: g.activo !== false, acepto_datos: g.primerIngreso ? null : sumarDias(HOY, -60) + 'T13:00:00Z', creado: sumarDias(HOY, -90) + 'T13:00:00Z',
  }));
  GENTE.forEach((g) => (g.horario || []).forEach((t, i) => { if (t) db.horario_base.push({ persona_id: g.id, semana: 1, dia: i + 1, turno_id: t, actualizado: ahoraISO(), actualizado_por: ID.carolina }); }));

  const INICIO = sumarDias(HOY, -60);
  db.configuracion = [
    { clave: 'modulo_solicitudes', valor: { activo: true }, actualizado: ahoraISO() },
    { clave: 'tolerancias', valor: { entrada_min: 5, almuerzo_min: 5, salida_min: 5, temprano_min: 30 }, actualizado: ahoraISO() },
    { clave: 'avisos_solicitudes', valor: { activo: true, destinatarios: ['a0000000-0000-4000-8000-000000000001'], url: 'https://directoroperaciones-bot.github.io/intranet-caminos/' }, actualizado: ahoraISO() },
    { clave: 'meta_puntualidad', valor: { porcentaje: 95 }, actualizado: ahoraISO() },
    { clave: 'validar_ip', valor: { activo: false }, actualizado: ahoraISO() },
    { clave: 'validar_equipo', valor: { activo: false }, actualizado: ahoraISO() },
    { clave: 'inicio_horarios', valor: { fecha: INICIO }, actualizado: ahoraISO() },
  ];

  // Cambios puntuales de ejemplo
  const lunes = sumarDias(HOY, 1 - isodow(HOY));
  db.malla.push({ persona_id: ID.felipe, fecha: sumarDias(lunes, -5), turno_id: 1 });
  db.malla.push({ persona_id: ID.valentina, fecha: sumarDias(lunes, 5), turno_id: 6 });
  db.malla.push({ persona_id: ID.santiago, fecha: sumarDias(lunes, 5), turno_id: 5 });

  // Solicitudes de ejemplo
  const sol = (o) => db.solicitudes.push(Object.assign({ id: db.solicitudes.length + 1, hora_desde: null, hora_hasta: null, motivo: null, estado: 'pendiente', revisado_por: null, revisado_en: null, comentario: null, creado: ahoraISO() }, o));
  sol({ persona_id: ID.santiago, tipo: 'vacaciones', desde: sumarDias(HOY, -20), hasta: sumarDias(HOY, -16), motivo: 'Viaje familiar', estado: 'aprobada', revisado_por: ID.julián || ID['julián'], revisado_en: sumarDias(HOY, -30) + 'T15:00:00Z', creado: sumarDias(HOY, -33) + 'T15:00:00Z' });
  sol({ persona_id: ID.felipe, tipo: 'incapacidad', desde: sumarDias(HOY, -9), hasta: sumarDias(HOY, -8), motivo: 'Gripa', estado: 'aprobada', revisado_por: ID.andrea, revisado_en: sumarDias(HOY, -8) + 'T14:00:00Z', creado: sumarDias(HOY, -9) + 'T12:00:00Z' });
  sol({ persona_id: ID.felipe, tipo: 'permiso', desde: sumarDias(HOY, -12), hasta: sumarDias(HOY, -12), hora_desde: '15:00:00', hora_hasta: '17:00:00', motivo: 'Diligencia personal', estado: 'rechazada', revisado_por: ID['julián'], revisado_en: sumarDias(HOY, -13) + 'T14:00:00Z', comentario: 'Ese día hay cierre de mes; pásalo a otra fecha.', creado: sumarDias(HOY, -14) + 'T12:00:00Z' });
  sol({ persona_id: ID.valentina, tipo: 'permiso', desde: sumarDias(HOY, 5), hasta: sumarDias(HOY, 5), hora_desde: '14:00:00', hora_hasta: '16:00:00', motivo: 'Cita médica', creado: sumarDias(HOY, -1) + 'T16:00:00Z' });
  sol({ persona_id: ID.daniela, tipo: 'vacaciones', desde: sumarDias(HOY, 21), hasta: sumarDias(HOY, 25), motivo: 'Vacaciones de fin de año', creado: sumarDias(HOY, -2) + 'T16:00:00Z' });
  db.revisores.push({ persona_id: ID['julián'], sede_id: null, tipos: ['vacaciones', 'permiso'], nivel: 'aprobar' });

  // Comunicados de ejemplo
  const com = (o) => { const c = Object.assign({ id: db.comunicados.length + 1, cuerpo: '', destino: 'todos', destino_id: null, requiere_confirmacion: true, fijado: false }, o); db.comunicados.push(c); return c; };
  const c1 = com({ autor_id: ID.andrea, titulo: 'Bienvenidos a la intranet de Caminos', cuerpo: 'Desde hoy marcamos la jornada, consultamos la malla y pedimos vacaciones y permisos desde aquí.\nEn Inicio están los accesos al Gestor de reservas, a Caminos Documentos y al Cotizador.\nSi tienes dudas, abre la Guía de uso desde tu avatar.', fijado: true, creado: sumarDias(HOY, -10) + 'T13:10:00Z' });
  const c2 = com({ autor_id: ID.carolina, titulo: 'Cierre de mes: reportes de operación', cuerpo: 'Antes del último viernes del mes, cada persona de operaciones deja al día los pasajeros y pagos de sus reservas en el Gestor de reservas.', destino: 'area', destino_id: 3, creado: sumarDias(HOY, -3) + 'T14:30:00Z' });
  com({ autor_id: ID.andrea, titulo: 'Atención al cliente el sábado', cuerpo: 'Este sábado atendemos de 8:00 a 12:00. Revisa tu turno en la malla.', requiere_confirmacion: false, creado: sumarDias(HOY, -1) + 'T21:00:00Z' });
  db.comunicado_imagenes.push({ id: 1, comunicado_id: c1.id, ruta: c1.id + '/bienvenida.svg', nombre: 'bienvenida.svg', orden: 0 });
  ['carolina', 'julián', 'santiago', 'valentina'].forEach((n, i) => db.comunicado_lecturas.push({ comunicado_id: c1.id, persona_id: ID[n], leido_en: sumarDias(HOY, -10 + i) + 'T15:00:00Z' }));
  db.comunicado_lecturas.push({ comunicado_id: c2.id, persona_id: ID.laura, leido_en: sumarDias(HOY, -2) + 'T15:00:00Z' });

  // Imagen de ejemplo (dibujo con la estrella de la marca)
  const ESTRELLA = 'M339.16,587.19l25.9,207.53,26.12-205.32,66.68,38.99-40.16-68.24,101.38-25.73-102.55-23.79,42.5-68.63-69.02,40.94-24.76-101.77-23.98,102.55-69.02-43.28,42.5,69.8-103.72,23.79,103.33,24.56s-44.84,70.97-42.89,70.19c1.95-.78,67.69-41.6,67.69-41.6Z';
  const svgBienvenida = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 800"><rect width="1200" height="800" fill="#D63B4D"/><g transform="translate(760 120) scale(1.3) translate(-211 -381)" fill="#F6E7C9" opacity=".35"><path d="${ESTRELLA}"/></g><text x="90" y="330" font-family="Poppins, sans-serif" font-size="44" font-weight="600" letter-spacing="6" fill="#FFFFFF" opacity=".9">INTRANET</text><text x="90" y="440" font-family="Poppins, sans-serif" font-size="96" font-weight="700" fill="#FFFFFF">Bienvenidos</text><rect x="92" y="490" width="120" height="10" rx="5" fill="#F5B75F"/><text x="90" y="590" font-family="Poppins, sans-serif" font-size="36" fill="#FFFFFF">Caminos · Para ir más lejos</text></svg>`;
  const archivos = { 'comunicados/1/bienvenida.svg': 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgBienvenida) };

  // ---------- Malla efectiva (misma lógica que la función SQL) ----------
  // Semana del ciclo de rotación (1 = A); sin rotación, siempre 1
  function semanaCiclo(pid, fecha) {
    const r = db.horario_rotacion.find((x) => x.persona_id === pid);
    if (!r) return 1;
    const sem = Math.floor((Date.parse(fecha + 'T12:00:00Z') - Date.parse(r.desde + 'T12:00:00Z')) / (7 * 86400000));
    return ((sem % r.semanas) + r.semanas) % r.semanas + 1;
  }
  function mallaEfectiva(desde, hasta) {
    const inicio = (cfg('inicio_horarios') || {}).fecha || '9999-12-31';
    const out = db.malla.filter((m) => m.fecha >= desde && m.fecha <= hasta).map((m) => ({ persona_id: m.persona_id, fecha: m.fecha, turno_id: m.turno_id, cambio: true }));
    const conBase = new Set(db.horario_base.map((h) => h.persona_id));
    db.perfiles.filter((p) => p.activo && conBase.has(p.id)).forEach((p) => {
      const d0 = db.turnos.filter((t) => t.sede_id === p.sede_id && t.codigo === 'D').sort((a, b) => a.id - b.id)[0];
      for (let f = desde; f <= hasta; f = sumarDias(f, 1)) {
        if (f < inicio) continue;
        if (db.malla.some((m) => m.persona_id === p.id && m.fecha === f)) continue;
        const sem = semanaCiclo(p.id, f);
        const hb = db.horario_base.find((h) => h.persona_id === p.id && h.dia === isodow(f) && (h.semana || 1) === sem);
        const tid = hb ? hb.turno_id : d0 && d0.id;
        if (tid) out.push({ persona_id: p.id, fecha: f, turno_id: tid, cambio: false });
      }
    });
    return out;
  }
  const cfg = (c) => { const r = db.configuracion.find((x) => x.clave === c); return r && r.valor; };

  // ---------- Jornadas generadas (45 días, semilla fija) ----------
  (function generarMarcas() {
    const desde = sumarDias(HOY, -45);
    const ahora = minutoAhora();
    const aus = (pid, f) => db.solicitudes.some((s) => s.persona_id === pid && s.estado === 'aprobada' && !s.hora_desde && s.desde <= f && s.hasta >= f);
    mallaEfectiva(desde, HOY).sort((a, b) => (a.fecha < b.fecha ? -1 : 1)).forEach((m) => {
      const t = db.turnos.find((x) => x.id === m.turno_id);
      if (!t || !t.entrada) return;
      const g = GENTE.find((x) => x.id === m.persona_id);
      if (aus(m.persona_id, m.fecha)) return;
      const esHoy = m.fecha === HOY;
      if (esHoy && g.hoyLibre) return; // la cuenta de demostración marca ella misma
      if (!esHoy && azar() < 0.03) return; // olvidó marcar
      const r = azar();
      const tarde = g.tardon ? r < 0.3 : r < 0.1;
      const ent = toMin(t.entrada) + (tarde ? entre(6, 28) : entre(-12, 4));
      const marcas = [['entrada', ent]];
      if (t.salida_almuerzo) {
        const sa = toMin(t.salida_almuerzo) + entre(-4, 6);
        const larga = azar() < 0.08;
        const dur = toMin(t.regreso_almuerzo) - toMin(t.salida_almuerzo) + (larga ? entre(11, 25) : entre(-6, 4));
        marcas.push(['salida_almuerzo', sa], ['regreso_almuerzo', sa + dur]);
      }
      const r2 = azar();
      const sal = toMin(t.salida) + (r2 < 0.06 ? -entre(10, 40) : r2 < 0.16 ? entre(30, 80) : entre(0, 14));
      marcas.push(['salida', sal]);
      marcas.forEach(([tipo, min]) => {
        if (esHoy && min > ahora) return;
        if (esHoy && g.nombre === 'Santiago Pérez' && tipo === 'entrada' && ahora > toMin(t.entrada) + 20) return; // sin marcar hoy
        db.marcas.push({ id: db.marcas.length + 1, persona_id: m.persona_id, fecha: m.fecha, tipo, hora: marcaISO(m.fecha, min), ip: null, corregida_por: null });
      });
    });
    // regreso sin entrada no debe existir (por si Santiago no marcó la entrada hoy)
    db.marcas = db.marcas.filter((x) => x.fecha !== HOY || x.tipo === 'entrada' || db.marcas.some((y) => y.persona_id === x.persona_id && y.fecha === HOY && y.tipo === 'entrada'));
    db.marcas.forEach((x, i) => { x.id = i + 1; });
    // Ejemplo de entrada temprana autorizada: Valentina entró y salió 1 hora antes hace unos días
    const fAj = [8, 9, 10, 11, 12, 13].map((n) => sumarDias(HOY, -n))
      .find((f) => ['entrada', 'salida'].every((tp) => db.marcas.some((x) => x.persona_id === ID.valentina && x.fecha === f && x.tipo === tp)));
    if (fAj) {
      const t = db.turnos.find((x) => x.id === mallaEfectiva(fAj, fAj).find((m) => m.persona_id === ID.valentina).turno_id);
      db.marcas.filter((x) => x.persona_id === ID.valentina && x.fecha === fAj).forEach((x) => {
        const base = { entrada: t.entrada, salida_almuerzo: t.salida_almuerzo, regreso_almuerzo: t.regreso_almuerzo, salida: t.salida }[x.tipo];
        x.hora = marcaFija(fAj, toMin(base) - 60 + (x.tipo === 'salida' ? 2 : 0));
      });
      db.ajustes_jornada.push({ persona_id: ID.valentina, fecha: fAj, motivo: 'Inventario de documentos de viaje', salida: hhmmss(toMin(t.salida) - 60), autorizo: ID.carolina, creado: marcaFija(fAj, toMin(t.entrada) - 55) });
    }
  })();

  // Grupos de ejemplo (ficticios), con fechas alrededor de hoy
  [
    ['Peregrinación Fátima y Lourdes', 'Portugal y Francia', 20, 32, 28, 'carolina', 'confirmado', 'Aéreos Bogotá–Lisboa, hoteles 4★, traslados, guía en español y misas diarias.'],
    ['Colegio San José · Grado 11', 'Cartagena', 5, 9, 42, 'daniela', 'documentacion', 'Bus, hotel todo incluido, city tour e Islas del Rosario.'],
    ['Semana Santa en Tierra Santa', 'Israel y Jordania', 150, 162, 30, 'carolina', 'cotizando', 'Aéreos, hoteles, guía y entradas.'],
    ['Empresa Andina · incentivo', 'San Andrés', -2, 3, 18, 'santiago', 'en_viaje', 'Aéreos, hotel y actividades.'],
    ['Pasadía Chiquinquirá', 'Chiquinquirá', -20, -20, 35, 'valentina', 'finalizado', 'Bus, almuerzo y visita a la basílica.'],
    ['Jubilados Club Social', 'Eje Cafetero', 45, 50, 22, 'felipe', 'cotizando', ''],
    ['Grupo familiar Gómez', '', null, null, null, null, 'cotizando', ''],
    ['Ruta colonial Mompox', 'Mompox', 8, 11, 32, 'daniela', 'confirmado', 'Bus, hotel en el centro histórico, paseo en chalupa por el río Magdalena y guía local.'],
    ['Peregrinación Las Lajas', 'Ipiales', 12, 15, 26, 'santiago', 'gestion', 'Aéreos Bogotá–Pasto, hotel, traslados al santuario y misa en Las Lajas.'],
    ['Navidad en Villa de Leyva', 'Villa de Leyva', 40, 41, 40, 'valentina', 'propuesta', 'Bus, almuerzo típico y recorrido por el alumbrado navideño.'],
    ['Semana Santa en Popayán', 'Popayán', 155, 160, 34, 'felipe', 'cotizando', 'Aéreos, hotel y procesiones de Semana Santa.'],
  ].forEach(([nombre, destino, a, b, pax, resp, estado, alcance], i) => db.grupos.push({
    id: i + 1, nombre, destino, parroquia: ['Parroquia San José de Chapinero', 'Colegio San José', 'Parroquia Nuestra Señora de Lourdes', '', 'Parroquia Santa Teresita', 'Parroquia Nuestra Señora de Lourdes', '',
      'Parroquia San Francisco de Asís', 'Parroquia San José de Chapinero', 'Parroquia La Valvanera', 'Parroquia San Francisco de Asís'][i] || '', salida: a == null ? null : sumarDias(HOY, a), regreso: b == null ? null : sumarDias(HOY, b), pasajeros: pax,
    responsable_id: resp ? ID[resp] : null, alcance, notas: '', estado, creado_por: ID.carolina, creado: sumarDias(HOY, -30) + 'T15:00:00Z',
    actualizado: sumarDias(HOY, -2) + 'T15:00:00Z', actualizado_por: ID.carolina,
  }));
  // Viáticos de ejemplo: una solicitud por aprobar, uno aprobado, uno por legalizar, uno en revisión y uno legalizado
  (function () {
    const grupo = (n) => (db.grupos.find((g) => g.nombre === n) || {}).id || null;
    const ts = (d) => sumarDias(HOY, d) + 'T15:00:00Z';
    const V = [
      { persona: 'daniela', grupo: 'Colegio San José · Grado 11', destino: 'Cartagena', a: 5, b: 9, solicitado: 900000, estado: 'solicitado', motivo: 'Acompañamiento del grupo del colegio, 42 pasajeros.' },
      { persona: 'santiago', grupo: 'Peregrinación Las Lajas', destino: 'Ipiales', a: 12, b: 15, presupuesto: 1100000, estado: 'aprobado', motivo: 'Acompañamiento de la peregrinación.' },
      { persona: 'daniela', grupo: null, destino: 'Girardot', a: -16, b: -14, presupuesto: 450000, estado: 'aprobado', motivo: 'Acompañamiento de un grupo de jubilados.' },
      { persona: 'valentina', grupo: 'Pasadía Chiquinquirá', destino: 'Chiquinquirá', a: -20, b: -20, presupuesto: 250000, estado: 'en_revision', motivo: 'Pasadía con la parroquia.', enviado: -18 },
      { persona: 'felipe', grupo: null, destino: 'Santa Marta', a: -40, b: -36, presupuesto: 1500000, estado: 'cerrado', motivo: 'Acompañamiento de un grupo empresarial.', enviado: -33, revisado: -31 },
    ];
    V.forEach((x, i) => db.viaticos.push({
      id: i + 1, persona_id: ID[x.persona], grupo_id: x.grupo ? grupo(x.grupo) : null, destino: x.destino, motivo: x.motivo, salida: sumarDias(HOY, x.a), regreso: sumarDias(HOY, x.b),
      solicitado: x.solicitado || null, presupuesto: x.presupuesto || null, estado: x.estado, comentario: '', creado_por: x.solicitado ? ID[x.persona] : ID.andrea, creado: ts(x.a - 10),
      aprobado_por: x.presupuesto ? ID.andrea : null, aprobado: x.presupuesto ? ts(x.a - 7) : null, enviado: x.enviado ? ts(x.enviado) : null,
      revisado_por: x.revisado ? ID.andrea : null, revisado: x.revisado ? ts(x.revisado) : null, legalizado: null, saldo: null, actualizado: ts(-1),
    }));
    const G = [
      [3, -16, 'transporte', 'Bus de ida al hotel', 60000, true], [3, -15, 'alimentacion', 'Almuerzo y cena', 95000, true],
      [4, -20, 'alimentacion', 'Almuerzo en Chiquinquirá', 38000, true], [4, -20, 'transporte', 'Taxi terminal', 25000, false], [4, -20, 'propinas', 'Propina guía de la basílica', 20000, true],
      [5, -40, 'hospedaje', 'Hotel 4 noches (habitación del acompañante)', 720000, true], [5, -39, 'alimentacion', 'Alimentación 5 días', 410000, true],
      [5, -38, 'transporte', 'Transporte local', 180000, true], [5, -37, 'entradas', 'Entrada Parque Tayrona', 72000, true], [5, -37, 'otros', 'Recuerdos', 45000, true],
    ];
    G.forEach(([vid, d, categoria, descripcion, valor, sop], i) => db.viatico_gastos.push({ id: i + 1, viatico_id: vid, fecha: sumarDias(HOY, d), categoria, descripcion, valor, soporte_ruta: sop ? `${vid}/ejemplo-${i + 1}.jpg` : null, soporte_nombre: sop ? 'factura.jpg' : null, no_aceptado: vid === 5 && descripcion === 'Recuerdos' ? 'No es un gasto del viaje' : null, creado: ts(d) }));
    const cerr = db.viaticos[4], acep = db.viatico_gastos.filter((g) => g.viatico_id === 5 && !g.no_aceptado).reduce((a, g) => a + g.valor, 0);
    Object.assign(cerr, { legalizado: acep, saldo: cerr.presupuesto - acep });
  })();

  // Conciliación de la tarjeta (datos ficticios): un periodo cerrado y el actual abierto
  (function () {
    ['Tiquetes aéreos', 'Hoteles y alojamiento', 'Operadores y proveedores turísticos', 'Transporte terrestre', 'Publicidad y marketing', 'Software y suscripciones',
      'Oficina y servicios', 'Atención a clientes', 'Gastos bancarios', 'Impuestos', 'Otros'].forEach((nombre, i) => db.tc_categorias.push({ id: i + 1, nombre, orden: i + 1, activa: true }));
    const CAT = (n) => db.tc_categorias.find((c) => c.nombre === n).id;
    db.tc_tarjetas.push({ id: 1, nombre: 'Visa Empresarial', banco: 'Banco de ejemplo', franquicia: 'Visa', ultimos4: '4821', titular: 'Caminos', cupo: 40000000, activa: true, creado: sumarDias(HOY, -200) + 'T15:00:00Z' });
    // Corte el 15 de cada mes
    const d = Number(HOY.slice(8, 10));
    const corte = d >= 15 ? HOY.slice(0, 8) + '15' : sumarDias(HOY.slice(0, 8) + '01', -1).slice(0, 8) + '15';
    const corteAnt = sumarDias(sumarDias(corte, -20).slice(0, 8) + '01', 14);
    const desde = sumarDias(corteAnt, 1), desdeAnt = sumarDias(sumarDias(corteAnt, -20).slice(0, 8) + '15', 1);
    const extracto = (id, a, b, saldoAnt, movs, estado) => {
      db.tc_extractos.push({ id, tarjeta_id: 1, desde: a, hasta: b, fecha_pago: sumarDias(b, 15), saldo_anterior: saldoAnt, saldo_nuevo: saldoAnt + movs.reduce((t, m) => t + m[2], 0),
        pago_minimo: null, estado, cerrado_por: estado === 'cerrado' ? ID.andrea : null, cerrado_en: estado === 'cerrado' ? sumarDias(b, 4) + 'T16:00:00Z' : null, notas: '', creado: sumarDias(b, 1) + 'T15:00:00Z', creado_por: ID.andrea });
      const ex = db.tc_extractos[db.tc_extractos.length - 1];
      ex.pago_minimo = Math.round(ex.saldo_nuevo * 0.08);
      return ex;
    };
    const reg = (dia, descripcion, valor, cat, grupo, base) => {
      const r = { id: db.tc_registros.length + 1, tarjeta_id: 1, fecha: sumarDias(base, dia), descripcion, valor, categoria_id: cat ? CAT(cat) : null, grupo_id: grupo || null,
        responsable_id: ID.andrea, soporte_ruta: null, soporte_nombre: null, creado: sumarDias(base, dia) + 'T17:00:00Z', creado_por: ID.andrea };
      db.tc_registros.push(r);
      return r;
    };
    const mov = (ex, m, extra) => {
      const [dia, descripcion, valor, tipo] = m;
      const fila = Object.assign({ id: db.tc_movimientos.length + 1, extracto_id: ex.id, fecha: sumarDias(ex.desde, dia), descripcion, valor, tipo: tipo || 'compra', moneda: 'COP', valor_origen: null,
        cuotas: null, autorizacion: String(100000 + db.tc_movimientos.length * 7919).slice(-6), categoria_id: null, grupo_id: null, responsable_id: null, estado: 'pendiente', registro_id: null,
        soporte_ruta: null, soporte_nombre: null, nota: '', conciliado_por: null, conciliado_en: null, creado: ex.creado }, extra || {});
      if (fila.estado !== 'pendiente') Object.assign(fila, { conciliado_por: ID.andrea, conciliado_en: sumarDias(ex.hasta, 3) + 'T16:00:00Z' });
      db.tc_movimientos.push(fila);
      return fila;
    };
    // Periodo anterior, cerrado
    const antMovs = [[3, 'AVIANCA BOGOTA', 1980000], [9, 'GOOGLE *ADS', 600000], [14, 'PAGO SUCURSAL VIRTUAL', -6200000, 'pago'], [29, 'CUOTA DE MANEJO', 52900, 'cuota_manejo']];
    const exAnt = extracto(1, desdeAnt, corteAnt, 6200000, antMovs, 'cerrado');
    const cats = ['Tiquetes aéreos', 'Publicidad y marketing', null, 'Gastos bancarios'];
    antMovs.forEach((m, i) => mov(exAnt, m, { estado: 'conciliado', categoria_id: cats[i] ? CAT(cats[i]) : null }));
    // El informe del periodo cerrado ya se envió a finanzas y dirección
    db.tc_envios.push({ id: 1, extracto_id: exAnt.id, enviado_por: ID.andrea, enviado_en: sumarDias(exAnt.hasta, 4) + 'T16:30:00Z', destinatarios: INFORME_PARA.slice(), asunto: 'Conciliación tarjeta', nota: '', estado_extracto: 'cerrado', avance: 100, ok: true, error: null });
    // Periodo actual
    const movs = [
      [1, 'AVIANCA BOGOTA', 2845000], [3, 'LATAM AIRLINES CO', 1320400], [6, 'HOTEL ESTELAR CARTAGENA', 3150000],
      [8, 'BOOKING.COM HOTEL', 980000], [10, 'GOOGLE *ADS', 600000], [11, 'FACEBK *ADS', 450000], [13, 'MICROSOFT*365', 98900],
      [15, 'RESTAURANTE ANDRES DC', 385000], [17, 'TERPEL ESTACION 127', 180000], [19, 'ALIEXPRESS ONLINE', 1250000],
      [21, 'PAGO SUCURSAL VIRTUAL', -8000000, 'pago'], [29, 'INTERESES CORRIENTES', 214560, 'interes'], [29, 'CUOTA DE MANEJO', 52900, 'cuota_manejo'], [29, 'IVA CUOTA DE MANEJO', 10051, 'comision'],
    ];
    const ex = extracto(2, desde, corte, exAnt.saldo_nuevo, movs, 'abierto');
    ex.fecha_pago = sumarDias(HOY, 6) > ex.hasta ? sumarDias(HOY, 6) : sumarDias(ex.hasta, 15);
    const g1 = (db.grupos[0] || {}).id, g2 = (db.grupos[1] || {}).id;
    const r1 = reg(0, 'Tiquetes Bogotá–Lisboa · grupo Fátima', 2845000, 'Tiquetes aéreos', g1, desde);
    reg(3, 'Tiquetes Cartagena · Colegio San José', 1320400, 'Tiquetes aéreos', g2, desde);
    reg(4, 'Hotel Cartagena · Colegio San José (anticipo)', 3150000, 'Hoteles y alojamiento', g2, desde);
    reg(8, 'Booking · hotel Lisboa (USD 245)', 975000, 'Hoteles y alojamiento', g1, desde);
    reg(9, 'Campaña Google Ads del mes', 600000, 'Publicidad y marketing', null, desde);
    const r7 = reg(13, 'Licencias Microsoft 365', 98900, 'Software y suscripciones', null, desde);
    reg(24, 'Seguro de viaje · Assist Card', 420000, 'Operadores y proveedores turísticos', g1, desde);
    reg(3, 'Tiquetes · Jubilados Club Social', 1640000, 'Tiquetes aéreos', null, corte);
    // Gastos recientes (del mes en curso), algunos todavía sin factura
    const g6 = (db.grupos[5] || {}).id;
    reg(-1, 'Anticipo hotel Eje Cafetero · Jubilados', 2300000, 'Hoteles y alojamiento', g6, HOY);
    reg(-3, 'Campaña Google Ads del mes', 600000, 'Publicidad y marketing', null, HOY);
    reg(-5, 'Almuerzo con cliente corporativo', 186000, 'Atención a clientes', null, HOY);
    reg(-8, 'Licencias Microsoft 365', 98900, 'Software y suscripciones', null, HOY);
    db.tc_registros.slice(-4, -2).forEach((r) => { r.soporte_ruta = `1/r${r.id}/factura.pdf`; r.soporte_nombre = 'factura.pdf'; });
    movs.forEach((m) => {
      const extra = {};
      if (m[1] === 'MICROSOFT*365') Object.assign(extra, { estado: 'conciliado', categoria_id: CAT('Software y suscripciones'), registro_id: r7.id });
      if (m[1] === 'PAGO SUCURSAL VIRTUAL') extra.estado = 'conciliado';
      if (m[1] === 'BOOKING.COM HOTEL') Object.assign(extra, { moneda: 'USD', valor_origen: 245 });
      if (m[1] === 'HOTEL ESTELAR CARTAGENA') extra.cuotas = 3;
      mov(ex, m, extra);
    });
    void r1;
  })();

  // Ventas de ejemplo del gestor de reservas (informes de gestión): cinco meses, con
  // su propia semilla para no cambiar el resto de los datos de la demostración.
  (function sembrarVentas() {
    let sv = 77012026;
    const rnd = () => { sv |= 0; sv = (sv + 0x6D2B79F5) | 0; let t = Math.imul(sv ^ (sv >>> 15), 1 | sv); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const de = (lista) => lista[Math.floor(rnd() * lista.length)];
    const pesos = (pares) => { let x = rnd() * pares.reduce((s, p) => s + p[1], 0); for (const [v, w] of pares) { x -= w; if (x <= 0) return v; } return pares[0][0]; };
    const ASESORAS = [['Daniela Castro', 5], ['Santiago Pérez', 4], ['Felipe Moreno', 3]];
    const DESTINOS = [
      ['Cartagena', 'Nacional', [1.8, 4.5]], ['San Andrés', 'Nacional', [2.5, 6]], ['Santa Marta', 'Nacional', [1.5, 3.8]], ['Eje Cafetero', 'Nacional', [1.2, 3]],
      ['Las Lajas', 'Nacional', [0.9, 2.2]], ['Medellín', 'Nacional', [1, 2.6]], ['Punta Cana', 'Internacional', [6, 14]], ['Cancún', 'Internacional', [7, 16]],
      ['Fátima y Lourdes', 'Internacional', [12, 22]], ['Tierra Santa', 'Internacional', [14, 26]], ['Panamá', 'Internacional', [3, 7]], ['Perú', 'Internacional', [6, 12]],
    ];
    const PLANES = { 'Las Lajas': 'Peregrinación a Las Lajas', 'Fátima y Lourdes': 'Peregrinación Fátima y Lourdes', 'Tierra Santa': 'Peregrinación Tierra Santa', 'Eje Cafetero': 'Paquete Eje Cafetero' };
    const PROV = { Vuelo: ['Aerolínea del Caribe', 'Consolidador Andino'], Hotel: ['Hoteles Costa Azul', 'Booking Mayorista'], 'Plan Terrestre': ['Operador Receptivo Sur', 'Mayorista Horizonte', 'Turismo Religioso Global'], Asistencia: ['Asistencia Viajera'] };
    const SEGUIMIENTO = [['No contesta o está indeciso', 6], ['Recotización', 3], ['Lo encontró más económico', 3], ['Cambia de destino o fecha', 2], ['No tiene la documentación para el viaje', 1], ['Cancela por presupuesto', 2]];
    const [y0, m0] = HOY.split('-').map(Number);
    let n = 0;
    for (let atras = 4; atras >= 0; atras--) {
      const f = new Date(Date.UTC(y0, m0 - 1 - atras, 1)), mes = f.toISOString().slice(0, 7);
      const diasMes = new Date(Date.UTC(f.getUTCFullYear(), f.getUTCMonth() + 1, 0)).getUTCDate();
      const tope = atras === 0 ? Math.min(+HOY.slice(8, 10), diasMes) : diasMes;
      const cuantas = Math.round((atras === 0 ? 0.9 : 1) * (18 + rnd() * 16) * tope / diasMes);
      for (let i = 0; i < cuantas; i++) {
        const fecha = `${mes}-${String(1 + Math.floor(rnd() * tope)).padStart(2, '0')}`;
        const [destino, tipoViaje, [a, b]] = de(DESTINOS);
        const plan = PLANES[destino] || '';
        const religioso = /Peregrinación/.test(plan);
        const tipoVenta = religioso ? 'Religioso' : pesos([['Vacacional', 6], ['Mayorista', 3], ['Referido', 2], ['Fidelizado', 1], ['Propio', 1], ['Receptivo', 1]]);
        const pax = religioso ? 4 + Math.floor(rnd() * 12) : 1 + Math.floor(rnd() * 4);
        const valor = Math.round((a + rnd() * (b - a)) * 1e6 * pax * (religioso ? 0.45 : 0.35) / 1000) * 1000;
        const estado = atras >= 2 ? pesos([['Facturado', 5], ['Cancelada', 4], ['Confirmada', 1]])
          : atras === 1 ? pesos([['Facturado', 3], ['Confirmada', 3], ['Cancelada', 3], ['Cotizado', 1]])
          : pesos([['Cotizado', 5], ['Confirmada', 3], ['Facturado', 1], ['Cancelada', 1]]);
        const margen = 0.1 + rnd() * 0.14, costo = Math.round(valor * (1 - margen));
        const partes = tipoViaje === 'Internacional' ? [['Vuelo', 0.45], ['Plan Terrestre', 0.35], ['Hotel', 0.14], ['Asistencia', 0.06]] : [['Plan Terrestre', 0.55], ['Vuelo', 0.3], ['Hotel', 0.15]];
        const servicios = partes.map(([tipo, w]) => ({ tipo, valor: Math.round(valor * w), costo: Math.round(costo * w * (0.95 + rnd() * 0.1)) }));
        const provs = {};
        servicios.forEach((x) => { const nom = de(PROV[x.tipo]); provs[nom] = (provs[nom] || 0) + x.costo; });
        const salida = sumarDias(fecha, 12 + Math.floor(rnd() * 110));
        const cobrado = estado === 'Facturado' ? valor : estado === 'Confirmada' ? Math.round(valor * (0.3 + rnd() * 0.7) / 1000) * 1000 : 0;
        db.ventas_informe.push({
          id: `VD${String(++n).padStart(4, '0')}`, asesora: pesos(ASESORAS), fecha, estado, tipo_venta: tipoVenta, tipo_viaje: tipoViaje, destino, plan,
          salida, regreso: sumarDias(salida, religioso ? 9 : 3 + Math.floor(rnd() * 5)), pasajeros: pax, valor, costo, cobrado,
          pagado_prov: estado === 'Facturado' ? costo : estado === 'Confirmada' ? Math.round(costo * rnd() * 0.6) : 0,
          seguimiento: estado === 'Cancelada' || (estado === 'Cotizado' && rnd() < 0.6) ? pesos(SEGUIMIENTO) : '',
          servicios, proveedores: Object.keys(provs).map((nombre) => ({ nombre, costo: provs[nombre] })),
        });
      }
    }
    db.ventas_informe.sort((x, y) => x.fecha.localeCompare(y.fecha));
    db.ventas_estado.push({ id: true, sincronizado: new Date(Date.now() - 4 * 60000).toISOString(), filas: db.ventas_informe.length, clave_creada: sumarDias(HOY, -20) + 'T14:00:00Z', boton_listo: true, solicitado: null, solicitado_por: null, pedido_id: null });
  })();

  // Extranet: clientes de ejemplo de AppSheet (ficticios). Ricardo ya tiene cuenta.
  const CLIENTES_DEMO = [
    { id: 'cli-ricardo', nombre: 'Ricardo Ejemplo Viajes', contacto: 'Ricardo Ejemplo', correo: 'ricardo.aliado@cliente.example', tipo: 'Freelance', pct_terrestre: 0.1, part_ta: 0.5, modalidad: 'Retorno', usuario: 'c1000000-0000-4000-8000-000000000001',
      nit: '79.123.456-7', direccion: 'Calle de ejemplo # 1-23', ciudad: 'Bogotá', telefono: '300 000 0000', banco: 'Banco de ejemplo', tipo_cuenta: 'Ahorros', numero_cuenta: '000-000000-00', titular_cuenta: '', documento_titular: '' },
    { id: 'cli-sanpedro', nombre: 'Parroquia San Pedro (ejemplo)', contacto: 'Padre Andrés Ejemplo', correo: 'parroquia.sanpedro@cliente.example', tipo: 'PARROQUIA', pct_terrestre: null, part_ta: null, modalidad: '' },
    { id: 'cli-andinos', nombre: 'Viajes Andinos (ejemplo)', contacto: 'Marta Ejemplo', correo: '', tipo: 'Freelance', pct_terrestre: null, part_ta: null, modalidad: '' },
  ];
  (function sembrarExtranet() {
    CLIENTES_DEMO.forEach((c) => {
      const x = Object.assign({ nit: '', direccion: '', ciudad: '', telefono: '', banco: '', tipo_cuenta: '', numero_cuenta: '', titular_cuenta: '', documento_titular: '' }, c); delete x.usuario;
      db.clientes_ext.push(x);
      if (c.usuario) {
        usuarios.push({ id: c.usuario, email: c.correo, password: CLAVE_DEMO, banned: false, user_metadata: { extranet: true } });
        db.cuentas_cliente.push({ usuario_id: c.usuario, cliente_id: c.id, correo: c.correo, activo: true, debe_cambiar: false, creado: sumarDias(HOY, -15) + 'T15:00:00Z', creado_por: GENTE[0].id, ultimo_ingreso: null });
      }
    });
    const V = (id, cli, dias, estado, destino, viaje, salidaDias, noches, viajeros, valor, pagado, servicios, plan) => {
      const fecha = sumarDias(HOY, -dias), salida = sumarDias(HOY, salidaDias);
      const terrestre = servicios.filter((x) => x.tipo === 'Plan Terrestre').length ? valor * 0.55 : 0;
      const comision = cli === 'cli-ricardo' && (estado === 'Confirmada' || estado === 'Facturado') ? Math.round(terrestre * 0.1 + 70000 * 0.5 * servicios.filter((x) => x.tipo === 'Vuelo').length) : 0;
      const n = db.ventas_cliente.length + 1;
      db.ventas_cliente.push({ id, cliente_id: cli, fecha, estado, tipo_venta: cli === 'cli-sanpedro' ? 'Religioso' : 'Mayorista', tipo_viaje: viaje, destino, plan: plan || '',
        salida, regreso: sumarDias(salida, noches), pasajeros: viajeros.length, viajeros, servicios, valor, cobrado: pagado, comision,
        codigo: 'CA' + (3000 + n), factura: estado === 'Facturado' ? 'FE-' + (500 + n) : '', fecha_factura: estado === 'Facturado' ? FACTURA[id] || sumarDias(fecha, 4) : null, modalidad: '' });
    };
    const vuelo = (r) => ({ tipo: 'Vuelo', detalle: r, cantidad: 1 });
    // Facturas: dos del mes anterior (para la cuenta de cobro de ejemplo) y una de este mes
    const mesAnt = new Date(Date.UTC(+HOY.slice(0, 4), +HOY.slice(5, 7) - 2, 1)).toISOString().slice(0, 7);
    const FACTURA = { 'VC-0101': mesAnt + '-04', 'VC-0102': mesAnt + '-12', 'VC-0105': HOY.slice(0, 7) + '-01' };
    V('VC-0101', 'cli-ricardo', 75, 'Facturado', 'Punta Cana', 'Internacional', -20, 5, ['Laura Ejemplo', 'Andrés Ejemplo'], 9840000, 9840000, [vuelo('BOG-PUJ-BOG · Wingo'), { tipo: 'Plan Terrestre', detalle: 'Todo incluido · Doble', cantidad: 1 }, { tipo: 'Asistencia', detalle: '', cantidad: 2 }]);
    V('VC-0102', 'cli-ricardo', 60, 'Facturado', 'Cartagena', 'Nacional', -8, 3, ['Camilo Ejemplo', 'Sara Ejemplo', 'Tomás Ejemplo'], 4620000, 4620000, [vuelo('BOG-CTG-BOG · Avianca'), { tipo: 'Hotel', detalle: 'Hotel ejemplo Bocagrande · Triple', cantidad: 1 }]);
    V('VC-0103', 'cli-ricardo', 40, 'Cancelada', 'San Andrés', 'Nacional', 30, 4, ['Julia Ejemplo'], 3150000, 0, [vuelo('BOG-ADZ-BOG'), { tipo: 'Plan Terrestre', detalle: 'Doble', cantidad: 1 }]);
    V('VC-0104', 'cli-ricardo', 28, 'Confirmada', 'Cancún', 'Internacional', 12, 6, ['Felipe Ejemplo', 'Natalia Ejemplo'], 12380000, 6000000, [vuelo('BOG-CUN-BOG · Viva'), { tipo: 'Plan Terrestre', detalle: 'Todo incluido · Doble', cantidad: 1 }, { tipo: 'Asistencia', detalle: '', cantidad: 2 }]);
    V('VC-0105', 'cli-ricardo', 18, 'Facturado', 'Santa Marta', 'Nacional', 25, 3, ['Diana Ejemplo', 'Óscar Ejemplo', 'Lucía Ejemplo', 'Mateo Ejemplo'], 5720000, 5720000, [vuelo('BOG-SMR-BOG'), { tipo: 'Plan Terrestre', detalle: 'Hotel + traslados · Cuádruple', cantidad: 1 }]);
    V('VC-0106', 'cli-ricardo', 9, 'Confirmada', 'Lima y Cusco', 'Internacional', 48, 7, ['Ricardo Ejemplo', 'Elena Ejemplo'], 14900000, 3000000, [vuelo('BOG-LIM-CUZ-BOG · LATAM'), { tipo: 'Plan Terrestre', detalle: 'Circuito Machu Picchu · Doble', cantidad: 1 }, { tipo: 'Asistencia', detalle: '', cantidad: 2 }]);
    V('VC-0107', 'cli-ricardo', 3, 'Cotizado', 'Panamá', 'Internacional', 60, 4, ['Marco Ejemplo'], 3480000, 0, [vuelo('BOG-PTY-BOG')]);
    V('VC-0201', 'cli-sanpedro', 50, 'Facturado', 'Las Lajas', 'Nacional', 15, 3, ['Grupo parroquial (30 peregrinos)'], 36000000, 24000000, [{ tipo: 'Plan Terrestre', detalle: 'Bus + hotel · Doble', cantidad: 1 }], 'Peregrinación a Las Lajas');
  })();
  SERIAL.forEach((t) => { sigId[t] = db[t].reduce((m, r) => Math.max(m, r.id || 0), 0) + 1; });

  // ---------- Sesión y permisos (equivalentes a las funciones SQL) ----------
  let sesion = null;
  const oyentes = [];
  const uid = () => (sesion ? sesion.user.id : null);
  const yo = () => db.perfiles.find((p) => p.id === uid() && p.activo) || null;
  const perfil = (id) => db.perfiles.find((p) => p.id === id) || {};
  const esAdmin = () => !!(yo() && yo().es_admin);
  const miCliente = () => { const c = db.cuentas_cliente.find((x) => x.usuario_id === uid() && x.activo); return c ? c.cliente_id : null; };
  const esGerencia = () => !!(yo() && yo().rol === 'gerente');
  const esSupervisor = () => !!(yo() && yo().rol === 'supervisor');
  const lideraSede = (s) => !!(yo() && (esGerencia() || (yo().rol === 'directora' && yo().sede_id === s)));
  const puedePublicar = () => !!(yo() && (esGerencia() || yo().rol === 'directora'));
  const gestionaCuentas = () => esAdmin() || esSupervisor();
  const modulo = () => !!(cfg('modulo_solicitudes') || {}).activo;
  const esDestinatario = (c, pid) => { const p = perfil(pid); return p.activo && c.autor_id !== pid && (c.destino === 'todos' || (c.destino === 'area' && p.area_id === c.destino_id) || (c.destino === 'sede' && p.sede_id === c.destino_id)); };
  function puedeVerSolicitud(id) {
    const s = db.solicitudes.find((x) => x.id === id);
    if (!s || !yo()) return false;
    if (s.persona_id === uid() || esGerencia()) return true;
    const r = db.revisores.find((x) => x.persona_id === uid());
    return !!(r && r.tipos.includes(s.tipo) && (r.sede_id == null || r.sede_id === perfil(s.persona_id).sede_id));
  }
  const comVisible = (c) => c.autor_id === uid() || esGerencia() || puedePublicar() || esDestinatario(c, uid());

  // Reglas de lectura (USING de select)
  const viaVisible = (id) => { const v = db.viaticos.find((x) => x.id === id); return !!v && (v.persona_id === uid() || esGerencia()); };
  const viaEditable = (id) => { const v = db.viaticos.find((x) => x.id === id); return !!v && v.persona_id === uid() && ['aprobado', 'devuelto'].includes(v.estado); };
  const smtpDemo = { usuario: null };
  // Simula la función avisar-solicitud: «envía» y deja el registro
  function avisoDemo(solicitudId, prueba) {
    const c = cfg('avisos_solicitudes') || {};
    if (!prueba && !c.activo) return null;
    const para = db.perfiles.filter((p) => (c.destinatarios || []).includes(p.id) && p.activo && p.correo);
    if (!para.length) return { error: 'No hay destinatarios activos con correo.' };
    const ok = !!smtpDemo.usuario;
    db.avisos_correo.push({ id: sigId.avisos_correo++, solicitud_id: solicitudId, tipo: prueba ? 'prueba' : 'solicitud', destinatarios: para.map((p) => p.correo), ok, error: ok ? null : 'El correo de salida no está configurado.', enviado_en: ahoraISO() });
    return ok ? { ok: true, destinatarios: para.map((p) => p.nombre) } : { error: 'El correo de salida aún no está configurado. Guárdalo en la intranet (Solicitudes › Avisos por correo).' };
  }
  function viaValidar(d, a, b) {
    if (!String(d || '').trim()) throw err('Escribe el destino.');
    if (!a || !b) throw err('Pon las fechas de salida y regreso.');
    if (b < a) throw err('El regreso no puede ser antes de la salida.');
  }
  function viaNuevo(campos) {
    const v = Object.assign({ id: sigId.viaticos++, comentario: '', creado_por: uid(), creado: ahoraISO(), aprobado_por: null, aprobado: null, enviado: null, revisado_por: null, revisado: null, legalizado: null, saldo: null, actualizado: ahoraISO() }, campos);
    db.viaticos.push(v);
    return v;
  }
  function viaRevisable(id, verbo) {
    if (!esGerencia()) throw err(`Solo la gerencia ${verbo} viáticos.`);
    const v = db.viaticos.find((x) => x.id === id);
    if (!v) throw err('El viático no existe.');
    if (v.persona_id === uid()) throw err('No puedes revisar tus propios viáticos.');
    return v;
  }
  const LEER = {
    marcas: (r) => r.persona_id === uid() || lideraSede(perfil(r.persona_id).sede_id),
    ajustes_jornada: (r) => r.persona_id === uid() || r.autorizo === uid() || lideraSede(perfil(r.persona_id).sede_id),
    viaticos: (r) => r.persona_id === uid() || esGerencia(),
    avisos_correo: () => esGerencia() || esAdmin(),
    viatico_gastos: (r) => viaVisible(r.viatico_id),
    comunicados: comVisible,
    comunicado_imagenes: (r) => { const c = db.comunicados.find((x) => x.id === r.comunicado_id); return !!c && comVisible(c); },
    comunicado_lecturas: (r) => r.persona_id === uid() || esGerencia() || puedePublicar(),
    solicitudes: (r) => puedeVerSolicitud(r.id),
    solicitud_adjuntos: (r) => puedeVerSolicitud(r.solicitud_id),
    revisores: (r) => r.persona_id === uid() || esGerencia(),
    grupos: () => !!yo(),
    equipos: (r) => esGerencia() || lideraSede(r.sede_id),
    tc_tarjetas: () => esGerencia(), tc_categorias: () => esGerencia(), tc_extractos: () => esGerencia(), tc_registros: () => esGerencia(), tc_movimientos: () => esGerencia(), tc_envios: () => esGerencia(),
    ventas_informe: () => esGerencia(), ventas_estado: () => esGerencia(),
    // Las tablas del equipo solo las lee el personal activo (una cuenta de cliente no)
    sedes: () => !!yo(), areas: () => !!yo(), configuracion: () => !!yo(), turnos: () => !!yo(), malla: () => !!yo(),
    malla_historial: () => !!yo(), horario_base: () => !!yo(), horario_rotacion: () => !!yo(),
    perfiles: (r) => !!yo() || r.id === uid(),
    clientes_ext: (r) => esGerencia() || r.id === miCliente(),
    ventas_cliente: (r) => esGerencia() || r.cliente_id === miCliente(),
    cobros_cliente: (r) => esGerencia() || r.cliente_id === miCliente(),
    cuentas_cliente: (r) => esAdmin() || r.usuario_id === uid(),
    cuentas_cobro: (r) => esGerencia() || r.cliente_id === miCliente(),
    cuentas_cobro_ventas: (r) => { const k = db.cuentas_cobro.find((x) => x.id === r.cuenta_id); return !!k && (esGerencia() || k.cliente_id === miCliente()); },
    herramientas: (r) => esGerencia() || (r.activo && (!r.areas_visibles || r.areas_visibles.includes((yo() || {}).area_id))),
  };
  // Reglas de escritura (USING y WITH CHECK)
  const sedeDePersona = (pid) => perfil(pid).sede_id;
  const autorOGerencia = (cid) => { const c = db.comunicados.find((x) => x.id === cid); return !!c && (c.autor_id === uid() || esGerencia()); };
  const solPendientePropia = (sid) => { const s = db.solicitudes.find((x) => x.id === sid); return !!s && s.persona_id === uid() && s.estado === 'pendiente'; };
  const ESCRIBIR = {
    sedes: () => esAdmin(), areas: () => esAdmin(), configuracion: () => esGerencia(), herramientas: () => esGerencia(),
    turnos: (r) => lideraSede(r.sede_id) || esSupervisor(),
    malla: (r) => lideraSede(sedeDePersona(r.persona_id)) || esSupervisor(),
    horario_base: (r) => lideraSede(sedeDePersona(r.persona_id)) || esSupervisor(),
    horario_rotacion: (r) => lideraSede(sedeDePersona(r.persona_id)) || esSupervisor(),
    marcas: (r, op) => op !== 'insert' && lideraSede(sedeDePersona(r.persona_id)),
    ajustes_jornada: (r, op) => op === 'delete' && lideraSede(sedeDePersona(r.persona_id)),
    viaticos: () => false,
    avisos_correo: () => false,
    viatico_gastos: (r, op) => {
      const v = db.viaticos.find((x) => x.id === r.viatico_id);
      if (!viaEditable(r.viatico_id)) return false;
      if (op === 'insert' && r.no_aceptado) return false;
      return op === 'delete' || (r.fecha >= sumarDias(v.salida, -7) && r.fecha <= sumarDias(v.regreso, 7));
    },
    comunicados: (r, op) => (op === 'insert' ? puedePublicar() && r.autor_id === uid() : r.autor_id === uid() || esGerencia()),
    comunicado_imagenes: (r) => autorOGerencia(r.comunicado_id),
    comunicado_lecturas: (r, op) => op === 'insert' && r.persona_id === uid() && esDestinatario(db.comunicados.find((c) => c.id === r.comunicado_id) || {}, uid()),
    solicitudes: (r, op) => (op === 'insert' ? r.persona_id === uid() && r.estado === 'pendiente' && !r.revisado_por && modulo() : op === 'delete' ? r.persona_id === uid() && r.estado === 'pendiente' : false),
    solicitud_adjuntos: (r) => solPendientePropia(r.solicitud_id),
    revisores: () => esGerencia(),
    perfiles: (r, op) => esAdmin() || (op === 'update' && gestionaCuentas() && r.id !== uid() && r.rol === 'colaborador' && !r.es_admin),
    malla_historial: () => false,
    grupos: () => !!yo(),
    equipos: () => false,
    tc_tarjetas: () => esGerencia(), tc_categorias: () => esGerencia(), tc_registros: () => esGerencia(),
    tc_extractos: (r, op) => esGerencia() && (op === 'insert' || r.estado === 'abierto'),
    tc_movimientos: () => esGerencia(),
    tc_envios: () => false, // solo la Edge Function enviar-informe-tarjeta
  };
  const DEFECTOS = {
    comunicados: () => ({ cuerpo: '', destino: 'todos', destino_id: null, requiere_confirmacion: true, fijado: false, creado: ahoraISO() }),
    solicitudes: () => ({ estado: 'pendiente', revisado_por: null, revisado_en: null, comentario: null, hora_desde: null, hora_hasta: null, motivo: null, creado: ahoraISO() }),
    comunicado_lecturas: () => ({ leido_en: ahoraISO() }),
    comunicado_imagenes: () => ({ orden: 0 }),
    turnos: () => ({ activo: true, entrada: null, salida_almuerzo: null, regreso_almuerzo: null, salida: null }),
    revisores: () => ({ sede_id: null, nivel: 'aprobar' }),
    horario_base: () => ({ semana: 1 }),
    horario_rotacion: () => ({ actualizado: ahoraISO(), actualizado_por: uid() }),
    configuracion: () => ({ actualizado: ahoraISO() }),
    tc_tarjetas: () => ({ banco: '', franquicia: '', titular: '', cupo: null, activa: true, creado: ahoraISO() }),
    tc_extractos: () => ({ saldo_anterior: 0, saldo_nuevo: null, pago_minimo: null, fecha_pago: null, estado: 'abierto', cerrado_por: null, cerrado_en: null, notas: '', creado: ahoraISO(), creado_por: uid() }),
    tc_registros: () => ({ categoria_id: null, grupo_id: null, responsable_id: null, soporte_ruta: null, soporte_nombre: null, creado: ahoraISO(), creado_por: uid() }),
    tc_movimientos: () => ({ tipo: 'compra', moneda: 'COP', valor_origen: null, cuotas: null, autorizacion: null, categoria_id: null, grupo_id: null, responsable_id: null, estado: 'pendiente', registro_id: null, soporte_ruta: null, soporte_nombre: null, nota: '', conciliado_por: null, conciliado_en: null, creado: ahoraISO() }),
    viatico_gastos: () => ({ soporte_ruta: null, soporte_nombre: null, no_aceptado: null, creado: ahoraISO() }),
    grupos: () => ({ destino: '', parroquia: '', salida: null, regreso: null, pasajeros: null, responsable_id: null, alcance: '', notas: '', estado: 'cotizando', creado_por: uid(), creado: ahoraISO(), actualizado: ahoraISO(), actualizado_por: uid() }),
  };
  const tcAbierto = (id) => db.tc_extractos.some((e) => e.id === id && e.estado === 'abierto');
  function revisarRestricciones(tabla, r) {
    if (tabla === 'horario_base' && !(r.semana >= 1 && r.semana <= 4)) return err('new row for relation "horario_base" violates check constraint "horario_base_semana_check"', '23514');
    if (tabla === 'horario_rotacion' && (!(r.semanas >= 2 && r.semanas <= 4) || !r.desde || isodow(r.desde) !== 1)) return err('new row for relation "horario_rotacion" violates check constraint', '23514');
    if (tabla === 'tc_movimientos') {
      if (!tcAbierto(r.extracto_id)) return err('Esta conciliación está cerrada. Reábrela para hacer cambios.');
      if (!String(r.descripcion || '').trim() || !Number(r.valor)) return err('new row for relation "tc_movimientos" violates check constraint', '23514');
      if (r.registro_id != null && db.tc_movimientos.some((m) => m.id !== r.id && m.registro_id === r.registro_id)) return err('duplicate key value violates unique constraint', '23505');
    }
    if (tabla === 'tc_registros' && (!String(r.descripcion || '').trim() || !Number(r.valor))) return err('new row for relation "tc_registros" violates check constraint', '23514');
    if (tabla === 'tc_tarjetas' && (!/^[0-9]{4}$/.test(String(r.ultimos4 || '')) || !String(r.nombre || '').trim())) return err('new row for relation "tc_tarjetas" violates check constraint', '23514');
    if (tabla === 'tc_extractos' && (!r.desde || !r.hasta || r.hasta < r.desde || (r.fecha_pago && r.fecha_pago < r.hasta))) return err('new row for relation "tc_extractos" violates check constraint', '23514');
    if (tabla === 'turnos' && ((!r.entrada) !== (!r.salida) || (!r.salida_almuerzo) !== (!r.regreso_almuerzo))) return err('new row for relation "turnos" violates check constraint', '23514');
    if (tabla === 'solicitudes' && (r.hasta < r.desde || (!r.hora_desde) !== (!r.hora_hasta))) return err('new row for relation "solicitudes" violates check constraint', '23514');
    if (tabla === 'comunicados' && (!r.titulo || r.titulo.length > 140)) return err('new row for relation "comunicados" violates check constraint', '23514');
    if (tabla === 'viatico_gastos' && (!String(r.descripcion || '').trim() || !(Number(r.valor) > 0) || !['alimentacion', 'hospedaje', 'transporte', 'propinas', 'entradas', 'otros'].includes(r.categoria))) return err('new row for relation "viatico_gastos" violates check constraint', '23514');
    if (tabla === 'revisores' && (!r.tipos || !r.tipos.length)) return err('new row for relation "revisores" violates check constraint', '23514');
    if (tabla === 'grupos' && (String(r.parroquia || '').length > 120 || !String(r.nombre || '').trim() || (r.salida && r.regreso && r.regreso < r.salida) || !['cotizando', 'propuesta', 'confirmado', 'gestion', 'documentacion', 'en_viaje', 'finalizado'].includes(r.estado))) return err('new row for relation "grupos" violates check constraint', '23514');
    return null;
  }
  const mismaClave = (tabla, a, b) => (CLAVES[tabla] || ['id']).every((k) => String(a[k]) === String(b[k]));
  function historial(op, antes, despues) {
    const r = despues || antes;
    db.malla_historial.push({ id: sigId.malla_historial++, persona_id: r.persona_id, fecha: r.fecha, turno_antes: antes ? antes.turno_id : null, turno_despues: despues ? despues.turno_id : null, cambiado_por: uid(), cambiado_en: ahoraISO() });
  }
  function cascada(tabla, filas) {
    if (tabla === 'tc_extractos') { const ids = new Set(filas.map((f) => f.id)); db.tc_movimientos = db.tc_movimientos.filter((m) => !ids.has(m.extracto_id)); }
    if (tabla === 'tc_registros') { const ids = new Set(filas.map((f) => f.id)); db.tc_movimientos.forEach((m) => { if (ids.has(m.registro_id)) m.registro_id = null; }); }
    if (tabla === 'comunicados') {
      const ids = new Set(filas.map((f) => f.id));
      db.comunicado_imagenes = db.comunicado_imagenes.filter((x) => !ids.has(x.comunicado_id));
      db.comunicado_lecturas = db.comunicado_lecturas.filter((x) => !ids.has(x.comunicado_id));
    }
    if (tabla === 'solicitudes') {
      const ids = new Set(filas.map((f) => f.id));
      db.solicitud_adjuntos = db.solicitud_adjuntos.filter((x) => !ids.has(x.solicitud_id));
    }
  }

  // ---------- Tiempo real: avisa a los canales cuando cambia una tabla ----------
  const canales = [];
  function canal() {
    const c = {
      handlers: [],
      on(tipo, filtro, cb) { c.handlers.push({ tabla: filtro && filtro.table, cb }); return c; },
      subscribe(cb) { canales.push(c); setTimeout(() => cb && cb('SUBSCRIBED'), 0); return c; },
      unsubscribe() { const i = canales.indexOf(c); if (i >= 0) canales.splice(i, 1); },
    };
    return c;
  }
  function avisarCambio(tabla) {
    canales.forEach((c) => c.handlers.forEach((h) => { if (h.tabla === tabla) setTimeout(() => h.cb({ table: tabla }), 0); }));
  }

  // ---------- Consultas ----------
  const igual = (a, b) => (a == null || b == null ? a == b : String(a) === String(b));
  class Consulta {
    constructor(tabla, fuente) {
      this.tabla = tabla; this.fuente = fuente; this.op = 'select'; this.filtros = []; this.orden = []; this.rango = null; this.lim = null; this.modo = null; this.devolver = false;
    }
    select() { if (this.op !== 'select') this.devolver = true; return this; }
    insert(filas) { this.op = 'insert'; this.datos = [].concat(filas); return this; }
    update(obj) { this.op = 'update'; this.datos = obj; return this; }
    upsert(filas, opc) { this.op = 'upsert'; this.datos = [].concat(filas); this.conflicto = opc && opc.onConflict ? opc.onConflict.split(',') : null; return this; }
    delete() { this.op = 'delete'; return this; }
    eq(c, v) { this.filtros.push((r) => igual(r[c], v)); return this; }
    neq(c, v) { this.filtros.push((r) => !igual(r[c], v)); return this; }
    in(c, vs) { const s = new Set(vs.map(String)); this.filtros.push((r) => s.has(String(r[c]))); return this; }
    gte(c, v) { this.filtros.push((r) => r[c] >= v); return this; }
    lte(c, v) { this.filtros.push((r) => r[c] <= v); return this; }
    gt(c, v) { this.filtros.push((r) => r[c] > v); return this; }
    lt(c, v) { this.filtros.push((r) => r[c] < v); return this; }
    is(c, v) { this.filtros.push((r) => r[c] === v); return this; }
    order(c, opc) { this.orden.push([c, !opc || opc.ascending !== false]); return this; }
    range(a, b) { this.rango = [a, b]; return this; }
    limit(n) { this.lim = n; return this; }
    single() { this.modo = 'single'; return this; }
    maybeSingle() { this.modo = 'maybe'; return this; }
    then(ok, mal) { return espera().then(() => this.ejecutar()).then(ok, mal); }

    visibles() {
      const leer = LEER[this.tabla];
      return (this.fuente ? this.fuente() : db[this.tabla]).filter((r) => !leer || leer(r));
    }
    ordenar(filas) {
      if (!this.orden.length) return filas;
      return filas.slice().sort((a, b) => {
        for (const [c, asc] of this.orden) {
          const va = a[c], vb = b[c];
          if (va === vb) continue;
          if (va == null) return asc ? 1 : -1;
          if (vb == null) return asc ? -1 : 1;
          const r = va < vb ? -1 : 1;
          return asc ? r : -r;
        }
        return 0;
      });
    }
    resultado(filas) {
      let data = filas;
      if (this.modo === 'single') {
        if (data.length !== 1) return { data: null, error: err('JSON object requested, multiple (or no) rows returned', 'PGRST116') };
        data = data[0];
      } else if (this.modo === 'maybe') {
        if (data.length > 1) return { data: null, error: err('multiple rows returned', 'PGRST116') };
        data = data[0] || null;
      }
      return { data: clonar(data), error: null };
    }
    ejecutar() {
      if (this.error) return { data: null, error: this.error };
      if (this.op === 'select') {
        let filas = this.ordenar(this.visibles().filter((r) => this.filtros.every((f) => f(r))));
        if (this.rango) filas = filas.slice(this.rango[0], this.rango[1] + 1);
        if (this.lim != null) filas = filas.slice(0, this.lim);
        return this.resultado(filas);
      }
      const tabla = this.tabla, puede = ESCRIBIR[tabla] || (() => true);
      if (!yo()) return { data: null, error: err('permission denied for table ' + tabla, '42501') };
      if (this.op === 'insert' || this.op === 'upsert') {
        const hechas = [];
        for (const d of this.datos) {
          const existente = this.op === 'upsert' && db[tabla].find((r) => (this.conflicto || CLAVES[tabla] || ['id']).every((k) => igual(r[k], d[k])));
          if (existente) {
            const nueva = Object.assign({}, existente, clonar(d));
            if (!puede(existente, 'update') || !puede(nueva, 'update')) return { data: null, error: err('new row violates row-level security policy for table "' + tabla + '"', '42501') };
            const e = revisarRestricciones(tabla, nueva);
            if (e) return { data: null, error: e };
            if (tabla === 'malla') historial('update', clonar(existente), nueva);
            Object.assign(existente, clonar(d));
            hechas.push(existente);
            continue;
          }
          const fila = Object.assign((DEFECTOS[tabla] || (() => ({})))(), clonar(d));
          if (SERIAL.includes(tabla) && fila.id == null) fila.id = sigId[tabla]++;
          if (!puede(fila, 'insert')) return { data: null, error: err('new row violates row-level security policy for table "' + tabla + '"', '42501') };
          const e = revisarRestricciones(tabla, fila);
          if (e) return { data: null, error: e };
          if (db[tabla].some((r) => mismaClave(tabla, r, fila))) return { data: null, error: err('duplicate key value violates unique constraint', '23505') };
          if (tabla === 'tc_movimientos' && fila.estado !== 'pendiente') Object.assign(fila, { conciliado_por: uid(), conciliado_en: ahoraISO() });
          db[tabla].push(fila);
          if (tabla === 'malla') historial('insert', null, fila);
          if (tabla === 'solicitudes') avisoDemo(fila.id, false);
          hechas.push(fila);
        }
        if (hechas.length) avisarCambio(tabla);
        return this.devolver ? this.resultado(hechas) : { data: null, error: null };
      }
      const objetivo = this.visibles().filter((r) => this.filtros.every((f) => f(r)) && puede(r, this.op));
      if (this.op === 'update') {
        for (const r of objetivo) {
          const nueva = Object.assign({}, r, clonar(this.datos));
          if (!puede(nueva, 'update')) return { data: null, error: err('new row violates row-level security policy for table "' + tabla + '"', '42501') };
          const e = revisarRestricciones(tabla, nueva);
          if (e) return { data: null, error: e };
        }
        if (objetivo.length) avisarCambio(tabla);
        objetivo.forEach((r) => { const antes = clonar(r); Object.assign(r, clonar(this.datos)); if (tabla === 'grupos') Object.assign(r, { actualizado: ahoraISO(), actualizado_por: uid() }); if (tabla === 'malla') historial('update', antes, r); if (tabla === 'tc_movimientos' && antes.estado !== r.estado) Object.assign(r, r.estado === 'pendiente' ? { conciliado_por: null, conciliado_en: null } : { conciliado_por: uid(), conciliado_en: ahoraISO() }); });
        return this.devolver ? this.resultado(objetivo) : { data: null, error: null };
      }
      if (this.op === 'delete') {
        const quitar = new Set(objetivo);
        db[tabla] = db[tabla].filter((r) => !quitar.has(r));
        if (tabla === 'malla') objetivo.forEach((r) => historial('delete', r, null));
        cascada(tabla, objetivo);
        if (objetivo.length) avisarCambio(tabla);
        return this.devolver ? this.resultado(objetivo) : { data: null, error: null };
      }
      return { data: null, error: err('operación no soportada') };
    }
  }

  // ---------- RPC ----------
  const NOMBRES_PASO = { entrada: 'la entrada', salida_almuerzo: 'la salida a almorzar', regreso_almuerzo: 'el regreso de almuerzo', salida: 'la salida' };
  const RPC = {
    guardar_tarea_ventas({ p_url, p_token }) {
      if (!esAdmin()) throw err('Solo la administración puede conectar el botón.');
      const e = db.ventas_estado[0], url = String(p_url || '').trim(), token = String(p_token || '').trim();
      if (!url || !token) { e.boton_listo = false; return null; }
      if (!/^https:\/\/api\.anthropic\.com\/v1\/claude_code\/routines\/trig_[A-Za-z0-9]+\/fire$/.test(url)) throw err('La dirección no parece la «Fire URL» de la tarea (https://api.anthropic.com/v1/claude_code/routines/trig_…/fire).');
      if (!/^sk-ant-oat01-[A-Za-z0-9_-]{20,}$/.test(token)) throw err('El token no parece el de la tarea (empieza por sk-ant-oat01-).');
      e.boton_listo = true;
      return null;
    },
    // En la demostración, «la tarea» tarda 4 segundos y vuelve a mandar las mismas ventas
    pedir_actualizacion_ventas() {
      if (!esGerencia()) throw err('Solo la gerencia puede actualizar los informes.');
      const e = db.ventas_estado[0];
      if (!e.boton_listo) throw err('El botón aún no está conectado: la administración debe conectarlo en «Conexión con el gestor de reservas».');
      const ahora = Date.now(), pedido = e.solicitado ? new Date(e.solicitado).getTime() : 0;
      if (pedido && ahora - pedido < 600000 && (!e.sincronizado || new Date(e.sincronizado).getTime() < pedido)) return { estado: 'en_curso', solicitado: e.solicitado };
      if (pedido && ahora - pedido < 120000) return { estado: 'reciente', solicitado: e.solicitado };
      e.solicitado = ahoraISO(); e.solicitado_por = uid(); e.pedido_id = (e.pedido_id || 0) + 1;
      avisarCambio('ventas_estado');
      setTimeout(() => { e.sincronizado = ahoraISO(); avisarCambio('ventas_estado'); }, 4000);
      return { estado: 'pedido', solicitado: e.solicitado };
    },
    estado_pedido_ventas() {
      if (!esGerencia()) throw err('Solo la gerencia.');
      return db.ventas_estado[0].pedido_id ? { estado: 'aceptado', codigo: 200 } : { estado: 'sin_pedido' };
    },
    nueva_clave_ventas() {
      if (!esAdmin()) throw err('Solo la administración puede crear la clave de los informes.');
      const e = db.ventas_estado[0];
      if (e) e.clave_creada = ahoraISO();
      return Array.from({ length: 48 }, () => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('');
    },
    nueva_clave_calendario() {
      if (!esAdmin()) throw err('Solo la administración puede crear la clave del calendario.');
      return Array.from({ length: 48 }, () => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('');
    },
    marcar({ p_tipo, p_equipo }) {
      const p = yo();
      if (!p) throw err('Tu cuenta no está activa.');
      const hoy = fechaHoy();
      const ya = (t) => db.marcas.some((m) => m.persona_id === p.id && m.fecha === hoy && m.tipo === t);
      const sede = db.sedes.find((x) => x.id === p.sede_id);
      if (cfg('validar_ip') && cfg('validar_ip').activo && !(sede.ips_oficina || []).includes(IP_DEMO)) throw err('Solo puedes marcar desde la red de la oficina.');
      let eq = null;
      if (cfg('validar_equipo') && cfg('validar_equipo').activo) {
        eq = db.equipos.find((e) => e.activo && e.sede_id === p.sede_id && p_equipo && llavesEquipo[e.id] === p_equipo);
        if (!eq) throw err('Este equipo no está autorizado para marcar. Marca desde un computador de la oficina.');
        Object.assign(eq, { ultimo_uso: ahoraISO(), ultima_ip: IP_DEMO });
      }
      if ((p_tipo === 'salida_almuerzo' || p_tipo === 'salida') && !ya('entrada')) throw err('Primero marca la entrada.');
      if (p_tipo === 'regreso_almuerzo' && !ya('salida_almuerzo')) throw err('Primero marca la salida a almorzar.');
      if (ya(p_tipo)) throw err(`Ya marcaste ${NOMBRES_PASO[p_tipo]} hoy.`);
      const m = { id: db.marcas.length + 1, persona_id: p.id, fecha: hoy, tipo: p_tipo, hora: ahoraISO(), ip: IP_DEMO, equipo_id: eq ? eq.id : null, corregida_por: null };
      db.marcas.push(m);
      return m;
    },
    // ---------- Avisos por correo ----------
    estado_correo_salida() {
      if (!(esGerencia() || esAdmin())) throw err('Solo la gerencia ve esta configuración.');
      return { configurado: !!smtpDemo.usuario, usuario: smtpDemo.usuario || null, actualizado: smtpDemo.actualizado || null };
    },
    guardar_correo_salida({ p_usuario, p_clave, p_remitente }) {
      if (!esAdmin()) throw err('Solo la administración configura el correo de salida.');
      const u = String(p_usuario || '').trim().toLowerCase(), c = String(p_clave || '').replace(/\s/g, '');
      if (!u) { Object.assign(smtpDemo, { usuario: null, actualizado: null }); return null; }
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(u)) throw err('Escribe el correo de la cuenta que envía.');
      if (!/^[A-Za-z]{16}$/.test(c)) throw err('La contraseña de aplicación de Google tiene 16 letras (sin contar espacios).');
      Object.assign(smtpDemo, { usuario: u, remitente: p_remitente || '', actualizado: ahoraISO() });
      return null;
    },
    // ---------- Viáticos ----------
    solicitar_viatico({ p_destino, p_salida, p_regreso, p_monto, p_motivo, p_grupo }) {
      if (!yo()) throw err('Tu cuenta no está activa.');
      viaValidar(p_destino, p_salida, p_regreso);
      if (p_monto != null && !(+p_monto > 0)) throw err('El monto debe ser mayor que cero.');
      return viaNuevo({ persona_id: uid(), grupo_id: p_grupo || null, destino: String(p_destino).trim(), motivo: String(p_motivo || '').trim(), salida: p_salida, regreso: p_regreso, solicitado: p_monto == null ? null : +p_monto, presupuesto: null, estado: 'solicitado' });
    },
    asignar_viatico({ p_persona, p_destino, p_salida, p_regreso, p_presupuesto, p_motivo, p_grupo }) {
      if (!esGerencia()) throw err('Solo la gerencia asigna viáticos.');
      if (p_persona === uid()) throw err('No puedes asignarte viáticos a ti mismo: solicítalos y que otra persona de gerencia los apruebe.');
      if (!db.perfiles.some((x) => x.id === p_persona && x.activo)) throw err('Elige un funcionario activo.');
      viaValidar(p_destino, p_salida, p_regreso);
      if (!(+p_presupuesto > 0)) throw err('Asigna el presupuesto.');
      return viaNuevo({ persona_id: p_persona, grupo_id: p_grupo || null, destino: String(p_destino).trim(), motivo: String(p_motivo || '').trim(), salida: p_salida, regreso: p_regreso, solicitado: null, presupuesto: +p_presupuesto, estado: 'aprobado', aprobado_por: uid(), aprobado: ahoraISO() });
    },
    aprobar_viatico({ p_id, p_presupuesto, p_comentario }) {
      const v = viaRevisable(p_id, 'aprueba');
      if (v.estado !== 'solicitado') throw err('Este viático ya no está por aprobar.');
      if (!(+p_presupuesto > 0)) throw err('Asigna el presupuesto.');
      return Object.assign(v, { estado: 'aprobado', presupuesto: +p_presupuesto, comentario: String(p_comentario || '').trim(), aprobado_por: uid(), aprobado: ahoraISO(), actualizado: ahoraISO() });
    },
    rechazar_viatico({ p_id, p_comentario }) {
      const v = viaRevisable(p_id, 'rechaza');
      if (v.estado !== 'solicitado') throw err('Este viático ya no está por aprobar.');
      if (String(p_comentario || '').trim().length < 3) throw err('Escribe el motivo del rechazo.');
      return Object.assign(v, { estado: 'rechazado', comentario: String(p_comentario).trim(), revisado_por: uid(), revisado: ahoraISO(), actualizado: ahoraISO() });
    },
    enviar_legalizacion({ p_id }) {
      const v = db.viaticos.find((x) => x.id === p_id);
      if (!v || v.persona_id !== uid()) throw err('El viático no existe.');
      if (!['aprobado', 'devuelto'].includes(v.estado)) throw err('Este viático no está para legalizar.');
      if (!db.viatico_gastos.some((g) => g.viatico_id === p_id)) throw err('Registra al menos un gasto antes de enviar.');
      return Object.assign(v, { estado: 'en_revision', enviado: ahoraISO(), actualizado: ahoraISO() });
    },
    no_aceptar_gasto({ p_gasto, p_motivo }) {
      const g = db.viatico_gastos.find((x) => x.id === p_gasto);
      if (!g) throw err('El gasto no existe.');
      const v = viaRevisable(g.viatico_id, 'revisa');
      if (v.estado !== 'en_revision') throw err('La legalización no está en revisión.');
      const m = String(p_motivo || '').trim();
      if (m && m.length < 3) throw err('Escribe el motivo.');
      g.no_aceptado = m || null;
      return g;
    },
    revisar_legalizacion({ p_id, p_aprobar, p_comentario }) {
      const v = viaRevisable(p_id, 'revisa');
      if (v.estado !== 'en_revision') throw err('La legalización no está en revisión.');
      if (p_aprobar) {
        const total = db.viatico_gastos.filter((g) => g.viatico_id === p_id && !g.no_aceptado).reduce((a, g) => a + Number(g.valor), 0);
        return Object.assign(v, { estado: 'cerrado', legalizado: total, saldo: v.presupuesto - total, comentario: String(p_comentario || '').trim(), revisado_por: uid(), revisado: ahoraISO(), actualizado: ahoraISO() });
      }
      if (String(p_comentario || '').trim().length < 3) throw err('Escribe qué debe corregir.');
      return Object.assign(v, { estado: 'devuelto', comentario: String(p_comentario).trim(), revisado_por: uid(), revisado: ahoraISO(), actualizado: ahoraISO() });
    },
    anular_viatico({ p_id, p_motivo }) {
      const v = db.viaticos.find((x) => x.id === p_id);
      if (!v || !(v.persona_id === uid() || esGerencia())) throw err('El viático no existe.');
      if (esGerencia() && v.persona_id !== uid()) { if (['cerrado', 'anulado', 'rechazado'].includes(v.estado)) throw err('Este viático ya no se puede anular.'); }
      else if (v.estado !== 'solicitado') throw err('Solo puedes anular tu solicitud mientras no la aprueben.');
      return Object.assign(v, { estado: 'anulado', comentario: String(p_motivo || '').trim() || v.comentario, actualizado: ahoraISO() });
    },
    ajustar_jornada({ p_motivo, p_salida, p_autorizo }) {
      const p = yo();
      if (!p) throw err('Tu cuenta no está activa.');
      const hoy = fechaHoy(), temprano = (cfg('tolerancias') || {}).temprano_min ?? 30;
      if (String(p_motivo || '').trim().length < 3) throw err('Escribe el motivo.');
      const a = db.perfiles.find((x) => x.id === p_autorizo);
      if (!a || !a.activo || a.id === p.id || !(['gerente', 'directora', 'supervisor'].includes(a.rol) || a.es_admin)) throw err('Elige quién lo autorizó (gerencia, dirección o supervisión).');
      const me = mallaEfectiva(hoy, hoy).find((m) => m.persona_id === p.id);
      const t = me && db.turnos.find((x) => x.id === me.turno_id);
      if (!t || !t.entrada) throw err('Hoy no tienes un turno con horario.');
      const ent = db.marcas.find((m) => m.persona_id === p.id && m.fecha === hoy && m.tipo === 'entrada');
      if (!ent) throw err('Primero marca la entrada.');
      if (db.marcas.some((m) => m.persona_id === p.id && m.fecha === hoy && m.tipo === 'salida')) throw err('Ya marcaste la salida; el ajuste ya no se puede cambiar.');
      const entMin = minutoDe(ent.hora);
      if (entMin > toMin(t.entrada) - temprano) throw err(`Solo aplica si entraste al menos ${temprano} minutos antes de tu turno.`);
      if (p_salida && toMin(p_salida) <= entMin) throw err('La nueva hora de salida debe ser después de tu entrada.');
      const fila = { persona_id: p.id, fecha: hoy, motivo: String(p_motivo).trim(), salida: p_salida ? hhmmss(toMin(p_salida)) : null, autorizo: p_autorizo, creado: ahoraISO() };
      db.ajustes_jornada = db.ajustes_jornada.filter((x) => !(x.persona_id === p.id && x.fecha === hoy));
      db.ajustes_jornada.push(fila);
      return fila;
    },
    revisar_solicitud({ p_id, p_aprobar, p_comentario }) {
      const s = db.solicitudes.find((x) => x.id === p_id);
      if (!s) throw err('La solicitud no existe.');
      if (s.persona_id === uid()) throw err('No puedes revisar tu propia solicitud.');
      if (s.estado !== 'pendiente') throw err('Esta solicitud ya fue revisada.');
      const r = db.revisores.find((x) => x.persona_id === uid());
      const ok = esGerencia() || (r && r.nivel === 'aprobar' && r.tipos.includes(s.tipo) && (r.sede_id == null || r.sede_id === perfil(s.persona_id).sede_id));
      if (!ok) throw err('No tienes permiso para revisar esta solicitud.');
      Object.assign(s, { estado: p_aprobar ? 'aprobada' : 'rechazada', revisado_por: uid(), revisado_en: ahoraISO(), comentario: (p_comentario || '').trim() || null });
      return s;
    },
    aceptar_datos() { const p = yo(); if (p && !p.acepto_datos) p.acepto_datos = ahoraISO(); return null; },
    permisos_horas({ p_desde, p_hasta }) {
      const out = [];
      db.solicitudes.filter((s) => s.estado === 'aprobada' && s.hora_desde && s.desde <= p_hasta && s.hasta >= p_desde && (s.persona_id === uid() || lideraSede(perfil(s.persona_id).sede_id)))
        .forEach((s) => { for (let f = s.desde < p_desde ? p_desde : s.desde; f <= (s.hasta > p_hasta ? p_hasta : s.hasta); f = sumarDias(f, 1)) out.push({ persona_id: s.persona_id, fecha: f, hora_desde: s.hora_desde.length === 5 ? s.hora_desde + ':00' : s.hora_desde, hora_hasta: s.hora_hasta.length === 5 ? s.hora_hasta + ':00' : s.hora_hasta, solicitud_id: s.id }); });
      return out;
    },
    ausencias_aprobadas({ p_desde, p_hasta }) {
      return db.solicitudes.filter((s) => s.estado === 'aprobada' && !s.hora_desde && s.desde <= p_hasta && s.hasta >= p_desde && (s.persona_id === uid() || lideraSede(perfil(s.persona_id).sede_id)))
        .map((s) => ({ persona_id: s.persona_id, tipo: s.tipo, desde: s.desde, hasta: s.hasta }));
    },
    cerrar_extracto({ p_id }) {
      if (!esGerencia()) throw err('Solo la gerencia cierra conciliaciones.');
      const n = db.tc_movimientos.filter((m) => m.extracto_id === p_id && m.estado === 'pendiente').length;
      if (n) throw err(`Quedan ${n} movimientos por conciliar.`);
      const e = db.tc_extractos.find((x) => x.id === p_id && x.estado === 'abierto');
      if (!e) throw err('La conciliación no existe o ya está cerrada.');
      return Object.assign(e, { estado: 'cerrado', cerrado_por: uid(), cerrado_en: ahoraISO() });
    },
    reabrir_extracto({ p_id }) {
      if (!esGerencia()) throw err('Solo la gerencia reabre conciliaciones.');
      const e = db.tc_extractos.find((x) => x.id === p_id && x.estado === 'cerrado');
      if (!e) throw err('La conciliación no existe o no está cerrada.');
      return Object.assign(e, { estado: 'abierto', cerrado_por: null, cerrado_en: null });
    },
    mi_ip() { return esGerencia() ? IP_DEMO : null; },
    autorizar_equipo({ p_nombre, p_sede }) {
      if (!esGerencia()) throw err('Solo la gerencia autoriza computadores.');
      const sede = db.sedes.find((x) => x.id === p_sede);
      if (!sede) throw err('La sede no existe.');
      if ((sede.ips_oficina || []).length && !sede.ips_oficina.includes(IP_DEMO)) throw err('Autoriza el computador desde la red de la oficina.');
      const nombre = String(p_nombre || '').trim();
      if (!nombre || nombre.length > 60) throw err('new row for relation "equipos" violates check constraint', '23514');
      const e = { id: db.equipos.length + 1, sede_id: p_sede, nombre, activo: true, creado: ahoraISO(), creado_por: uid(), ultimo_uso: null, ultima_ip: IP_DEMO };
      db.equipos.push(e);
      llavesEquipo[e.id] = Array.from({ length: 4 }, () => Math.random().toString(16).slice(2, 18)).join('').padEnd(64, '0').slice(0, 64);
      return { id: e.id, llave: llavesEquipo[e.id] };
    },
    quitar_equipo({ p_id }) {
      if (!esGerencia()) throw err('Solo la gerencia quita computadores.');
      const e = db.equipos.find((x) => x.id === p_id);
      if (e) e.activo = false;
      return null;
    },
    fijar_ips_oficina({ p_sede, p_ips }) {
      if (!esGerencia()) throw err('Solo la gerencia cambia la IP de la oficina.');
      const sede = db.sedes.find((x) => x.id === p_sede);
      if (!sede) throw err('La sede no existe.');
      sede.ips_oficina = (p_ips || []).slice();
      return sede;
    },
    es_admin() { return esAdmin(); },
    puede_gestionar_cuentas() { return gestionaCuentas(); },
    malla_efectiva({ p_desde, p_hasta }) { return yo() ? mallaEfectiva(p_desde, p_hasta) : []; },
    generar_cuenta_cobro({ p_cliente, p_desde, p_hasta, p_ventas }) {
      let origen;
      if (esGerencia()) origen = 'caminos'; else if (miCliente() && miCliente() === p_cliente) origen = 'aliado'; else throw err('No puedes generar cuentas de cobro de este cliente.');
      const c = db.clientes_ext.find((x) => x.id === p_cliente);
      if (!c) throw err('Ese cliente no está en AppSheet.');
      if (!p_desde || !p_hasta || p_hasta < p_desde) throw err('Revisa el periodo: la fecha de corte no puede ser antes del inicio.');
      if (p_hasta > HOY) throw err('La fecha de corte no puede ser futura.');
      const ids = p_ventas || [];
      if (!ids.length) throw err('Elige al menos una venta.');
      const lineas = [];
      for (const id of ids) {
        const v = db.ventas_cliente.find((x) => x.id === id);
        if (!v) throw err('Alguna de las ventas elegidas no existe.');
        const cod = v.codigo || v.id;
        if (v.cliente_id !== p_cliente) throw err(`La venta ${cod} no es de este cliente.`);
        if (v.estado !== 'Facturado' || !String(v.factura).trim()) throw err(`La venta ${cod} no está facturada con número de factura.`);
        if (String(v.modalidad || c.modalidad || '').trim().toLowerCase() !== 'retorno') throw err(`La venta ${cod} no es de modalidad Retorno: no va en cuenta de cobro.`);
        if (!v.fecha_factura || v.fecha_factura < p_desde || v.fecha_factura > p_hasta) throw err(`La venta ${cod} no se facturó dentro del periodo.`);
        if (!(v.comision > 0)) throw err(`La venta ${cod} no tiene comisión.`);
        if (db.cuentas_cobro_ventas.some((x) => x.venta_id === v.id)) throw err(`La venta ${cod} ya está en otra cuenta de cobro.`);
        lineas.push({ venta: v.id, codigo: v.codigo, factura: v.factura, fecha_factura: v.fecha_factura, destino: v.destino, plan: v.plan, comision: v.comision });
      }
      const id = db.cuentas_cobro.reduce((m, k) => Math.max(m, k.id), 0) + 1;
      const total = lineas.reduce((s2, l) => s2 + l.comision, 0);
      const numero = `CC-${p_hasta.slice(0, 4)}${p_hasta.slice(5, 7)}-${String(id).padStart(4, '0')}`;
      const cli = {}; ['nombre', 'contacto', 'nit', 'direccion', 'ciudad', 'telefono', 'correo', 'banco', 'tipo_cuenta', 'numero_cuenta', 'titular_cuenta', 'documento_titular', 'modalidad'].forEach((k) => { cli[k] = c[k] || ''; });
      db.cuentas_cobro.push({ id, numero, cliente_id: p_cliente, desde: p_desde, hasta: p_hasta, total, ventas: lineas.length, estado: 'generada', origen, datos: { cliente: cli, lineas }, creada: ahoraISO(), creada_por: uid(), actualizada: ahoraISO() });
      lineas.forEach((l) => db.cuentas_cobro_ventas.push({ cuenta_id: id, venta_id: l.venta, comision: l.comision }));
      avisarCambio('cuentas_cobro');
      return { id, numero, total, ventas: lineas.length };
    },
    estado_cuenta_cobro({ p_id, p_estado }) {
      const k = db.cuentas_cobro.find((x) => x.id === p_id);
      if (!k) throw err('No existe esa cuenta de cobro.');
      if (!esGerencia() && (miCliente() !== k.cliente_id || p_estado !== 'anulada' || k.estado !== 'generada')) throw err('Solo puedes anular tus cuentas de cobro que aún no se han enviado.');
      if (k.estado === 'anulada') throw err('La cuenta de cobro ya está anulada.');
      if (k.estado === 'pagada' && p_estado !== 'pagada') throw err('Una cuenta de cobro pagada ya no cambia.');
      k.estado = p_estado; k.actualizada = ahoraISO();
      if (p_estado === 'anulada') db.cuentas_cobro_ventas = db.cuentas_cobro_ventas.filter((x) => x.cuenta_id !== p_id);
      avisarCambio('cuentas_cobro');
      return null;
    },
    mi_cuenta_cliente() {
      const c = db.cuentas_cliente.find((x) => x.usuario_id === uid());
      if (!c) return null;
      if (!c.activo) return { activo: false };
      c.ultimo_ingreso = ahoraISO();
      const x = db.clientes_ext.find((k) => k.id === c.cliente_id) || {};
      const e = db.ventas_estado[0] || {};
      return { activo: true, cliente_id: c.cliente_id, debe_cambiar: c.debe_cambiar, nombre: x.nombre || '', contacto: x.contacto || '', tipo: x.tipo || '',
        comision: x.pct_terrestre != null || x.part_ta != null, pct_terrestre: x.pct_terrestre, part_ta: x.part_ta, modalidad: x.modalidad || '', sincronizado: e.sincronizado || null };
    },
    clave_cliente_cambiada() { const c = db.cuentas_cliente.find((x) => x.usuario_id === uid()); if (c) c.debe_cambiar = false; return null; },
    activar_cuenta_cliente({ p_cliente, p_activo }) {
      if (!esAdmin()) throw err('Solo la administración maneja las cuentas de clientes.');
      const c = db.cuentas_cliente.find((x) => x.cliente_id === p_cliente);
      if (!c) throw err('Ese cliente aún no tiene cuenta.');
      c.activo = !!p_activo;
      return null;
    },
  };
  function rpc(nombre, args) {
    const q = new Consulta('rpc:' + nombre, null);
    q.ejecutar = function () {
      if (!sesion) return { data: null, error: err('permission denied for function ' + nombre, '42501') };
      if (!RPC[nombre]) return { data: null, error: err('función desconocida: ' + nombre, '42883') };
      let res;
      try { res = RPC[nombre](args || {}); } catch (e) { return { data: null, error: e }; }
      if (!Array.isArray(res)) return { data: clonar(res), error: null };
      this.fuente = () => res;
      return Consulta.prototype.ejecutar.call(this);
    };
    return q;
  }

  // ---------- Auth ----------
  const enlaces = {};
  const avisar = (evento) => oyentes.forEach((cb) => { try { cb(evento, sesion); } catch (e) { /* nada */ } });
  const usuarioPublico = (u) => ({ id: u.id, email: u.email, user_metadata: clonar(u.user_metadata) });
  const auth = {
    async getSession() { await espera(); return { data: { session: sesion ? clonar(sesion) : null }, error: null }; },
    async getUser() { await espera(); return { data: { user: sesion ? clonar(sesion.user) : null }, error: null }; },
    async signInWithPassword({ email, password }) {
      await espera();
      const u = usuarios.find((x) => x.email === String(email).toLowerCase());
      if (!u || u.password !== password) return { data: { user: null, session: null }, error: { name: 'AuthApiError', message: 'Invalid login credentials', status: 400 } };
      if (u.banned) return { data: { user: null, session: null }, error: { name: 'AuthApiError', message: 'User is banned', status: 400 } };
      sesion = { access_token: 'demo-' + u.id, user: usuarioPublico(u) };
      avisar('SIGNED_IN');
      return { data: { user: clonar(sesion.user), session: clonar(sesion) }, error: null };
    },
    async updateUser({ password, data }) {
      await espera();
      if (!sesion) return { data: { user: null }, error: { message: 'Auth session missing!' } };
      const u = usuarios.find((x) => x.id === uid());
      if (password) {
        if (password === u.password) return { data: { user: null }, error: { name: 'AuthApiError', message: 'New password should be different from the old password.' } };
        u.password = password;
      }
      if (data) u.user_metadata = Object.assign({}, u.user_metadata, data);
      sesion.user = usuarioPublico(u);
      avisar('USER_UPDATED');
      return { data: { user: clonar(sesion.user) }, error: null };
    },
    async signOut() { await espera(); sesion = null; avisar('SIGNED_OUT'); return { error: null }; },
    // Recuperar contraseña: como en Supabase, responde igual exista o no la cuenta,
    // y no deja pedir otro enlace para el mismo correo antes de 60 segundos.
    async resetPasswordForEmail(email) {
      await espera();
      const k = String(email).toLowerCase(), ahora = Date.now();
      if (enlaces[k] && ahora - enlaces[k] < 60000) return { data: null, error: { name: 'AuthApiError', message: 'For security purposes, you can only request this after 60 seconds.', status: 429 } };
      enlaces[k] = ahora;
      return { data: {}, error: null };
    },
    // Solo en la demostración: simula abrir el enlace que llegó al correo.
    async abrirEnlaceDemo(email) {
      await espera();
      const k = String(email).toLowerCase(), u = usuarios.find((x) => x.email === k);
      if (!u || u.banned || !enlaces[k]) return false;
      delete enlaces[k];
      sesion = { access_token: 'demo-' + u.id, user: usuarioPublico(u) };
      avisar('PASSWORD_RECOVERY');
      return true;
    },
    onAuthStateChange(cb) { oyentes.push(cb); return { data: { subscription: { unsubscribe() { const i = oyentes.indexOf(cb); if (i >= 0) oyentes.splice(i, 1); } } } }; },
  };

  // ---------- Storage ----------
  function storage(bucket) {
    return {
      async upload(ruta, archivo) {
        await espera();
        const id = Number(String(ruta).split('/')[0]);
        const ok = bucket === 'conciliacion' ? esGerencia() : bucket === 'comunicados' ? autorOGerencia(id) : bucket === 'viaticos' ? viaEditable(id) : solPendientePropia(id);
        if (!ok) return { data: null, error: err('new row violates row-level security policy', '42501') };
        archivos[bucket + '/' + ruta] = URL.createObjectURL(archivo);
        return { data: { path: ruta }, error: null };
      },
      async createSignedUrls(rutas) {
        await espera();
        return { data: rutas.map((r) => ({ path: r, signedUrl: archivos[bucket + '/' + r] || null, error: archivos[bucket + '/' + r] ? null : 'Object not found' })), error: null };
      },
      async remove(rutas) { await espera(); rutas.forEach((r) => { delete archivos[bucket + '/' + r]; }); return { data: rutas, error: null }; },
    };
  }

  // ---------- Edge Function crear-usuario ----------
  function errorFuncion(estado, mensaje) {
    return { data: null, error: { name: 'FunctionsHttpError', message: 'Edge Function returned a non-2xx status code', context: { status: estado, json: async () => ({ error: mensaje }) } } };
  }
  async function invocar(nombre, { body }) {
    await espera();
    if (nombre === 'crear-cliente') return invocarCliente(body || {});
    if (nombre === 'avisar-solicitud') {
      if (!sesion) return errorFuncion(401, 'Falta la sesión.');
      if (!(esAdmin() || esGerencia())) return errorFuncion(403, 'Solo la gerencia envía el correo de prueba.');
      const r = avisoDemo(null, true);
      return r.error ? errorFuncion(503, r.error) : { data: r, error: null };
    }
    if (nombre === 'enviar-informe-tarjeta') return invocarInforme(body || {});
    if (nombre !== 'crear-usuario') return errorFuncion(404, 'Función desconocida.');
    if (!sesion) return errorFuncion(401, 'Falta la sesión.');
    if (!gestionaCuentas()) return errorFuncion(403, 'No tienes permiso para administrar cuentas.');
    const b = body || {};
    const puedeTocar = (id) => {
      if (!id) return 'Falta la persona.';
      if (id === uid()) return 'No puedes cambiar tu propia cuenta desde aquí.';
      if (esAdmin()) return null;
      const p = perfil(id);
      return p.rol !== 'colaborador' || p.es_admin ? 'Solo la administración puede cambiar esta cuenta.' : null;
    };
    if (b.accion === 'crear') {
      const correo = String(b.correo || '').trim().toLowerCase();
      if (!correo.includes('@') || !String(b.nombre || '').trim()) return errorFuncion(400, 'Escribe el nombre y un correo válido.');
      if (!esAdmin() && b.rol !== 'colaborador') return errorFuncion(403, 'Las cuentas de supervisores, directoras y gerentes las crea la administración.');
      if (!b.contrasena || b.contrasena.length < 8) return errorFuncion(400, 'La contraseña debe tener 8 caracteres o más.');
      if (usuarios.some((u) => u.email === correo)) return errorFuncion(409, 'Ya existe una cuenta con ese correo.');
      const id = uuid();
      usuarios.push({ id, email: correo, password: b.contrasena, banned: false, user_metadata: { debe_cambiar_contrasena: true } });
      db.perfiles.push({ id, nombre: String(b.nombre).trim(), correo, area_id: b.area_id || null, sede_id: b.sede_id || 1, rol: b.rol || 'colaborador', es_admin: false, activo: true, acepto_datos: null, creado: ahoraISO() });
      return { data: { ok: true, id }, error: null };
    }
    if (b.accion === 'restablecer') {
      const no = puedeTocar(b.id);
      if (no) return errorFuncion(403, no);
      const u = usuarios.find((x) => x.id === b.id);
      u.password = b.contrasena;
      u.user_metadata = Object.assign({}, u.user_metadata, { debe_cambiar_contrasena: true });
      return { data: { ok: true }, error: null };
    }
    if (b.accion === 'desactivar' || b.accion === 'reactivar') {
      const no = puedeTocar(b.id);
      if (no) return errorFuncion(403, no);
      const activo = b.accion === 'reactivar';
      usuarios.find((x) => x.id === b.id).banned = !activo;
      perfil(b.id).activo = activo;
      return { data: { ok: true }, error: null };
    }
    return errorFuncion(400, 'Acción desconocida.');
  }

  // Edge Function enviar-informe-tarjeta: en la demostración no sale ningún correo;
  // se valida igual que en el servidor y se registra el envío.
  function invocarInforme(b) {
    if (!sesion) return errorFuncion(401, 'Falta la sesión.');
    if (!esGerencia()) return errorFuncion(403, 'Solo la gerencia envía el informe de la tarjeta.');
    const ext = db.tc_extractos.find((x) => x.id === Number(b.extracto_id));
    if (!ext) return errorFuncion(404, 'Ese extracto no existe.');
    if (!String(b.asunto || '').trim() || !String(b.html || '')) return errorFuncion(400, 'El informe está vacío.');
    const ultimo = db.tc_envios.filter((x) => x.extracto_id === ext.id && x.ok).sort((x, y) => (x.enviado_en < y.enviado_en ? 1 : -1))[0];
    if (ultimo && Date.now() - Date.parse(ultimo.enviado_en) < 60000) return errorFuncion(429, 'Este informe se acaba de enviar. Espera un minuto para reenviarlo.');
    const movs = db.tc_movimientos.filter((m) => m.extracto_id === ext.id);
    db.tc_envios.push({ id: db.tc_envios.reduce((n, x) => Math.max(n, x.id), 0) + 1, extracto_id: ext.id, enviado_por: uid(), enviado_en: ahoraISO(), destinatarios: INFORME_PARA.slice(),
      asunto: String(b.asunto).slice(0, 200), nota: String(b.nota || '').slice(0, 1000), estado_extracto: ext.estado,
      avance: movs.length ? Math.round((movs.filter((m) => m.estado !== 'pendiente').length / movs.length) * 100) : 0, ok: true, error: null });
    correosEnviados.push({ para: INFORME_PARA.slice(), asunto: b.asunto, html: b.html, texto: b.texto, adjunto: b.csv_nombre, csv: b.csv });
    return { data: { ok: true, destinatarios: INFORME_PARA.map((c) => ({ correo: c })) }, error: null };
  }

  // Edge Function crear-cliente (extranet)
  function invocarCliente(b) {
    if (!sesion) return errorFuncion(401, 'Falta la sesión.');
    if (!esAdmin()) return errorFuncion(403, 'Solo la administración maneja las cuentas de clientes.');
    const cli = db.clientes_ext.find((x) => x.id === b.cliente_id);
    if (!cli) return errorFuncion(404, 'Ese cliente no está en AppSheet (hoja CLIENTES).');
    const cuenta = db.cuentas_cliente.find((x) => x.cliente_id === cli.id);
    if (b.accion === 'crear') {
      if (cuenta) return errorFuncion(409, 'Este cliente ya tiene cuenta. Usa «Nueva contraseña».');
      const correo = String(cli.correo || '').trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(correo)) return errorFuncion(400, 'Este cliente no tiene un correo válido en AppSheet (hoja CLIENTES, columna Email). Agrégalo allá y actualiza los informes.');
      if (!b.contrasena || b.contrasena.length < 8) return errorFuncion(400, 'La contraseña debe tener 8 caracteres o más.');
      if (usuarios.some((u) => u.email === correo)) return errorFuncion(409, 'Ese correo ya tiene una cuenta (puede ser del equipo de Caminos). Usa otro correo en AppSheet.');
      const id = uuid();
      usuarios.push({ id, email: correo, password: b.contrasena, banned: false, user_metadata: { debe_cambiar_contrasena: true, extranet: true } });
      db.cuentas_cliente.push({ usuario_id: id, cliente_id: cli.id, correo, activo: true, debe_cambiar: true, creado: ahoraISO(), creado_por: uid(), ultimo_ingreso: null });
      return { data: { ok: true, correo }, error: null };
    }
    if (!cuenta) return errorFuncion(404, 'Este cliente aún no tiene cuenta.');
    const u = usuarios.find((x) => x.id === cuenta.usuario_id);
    if (b.accion === 'restablecer') {
      if (!b.contrasena || b.contrasena.length < 8) return errorFuncion(400, 'La contraseña debe tener 8 caracteres o más.');
      u.password = b.contrasena;
      cuenta.debe_cambiar = true;
      return { data: { ok: true, correo: cuenta.correo }, error: null };
    }
    if (b.accion === 'desactivar' || b.accion === 'reactivar') {
      cuenta.activo = b.accion === 'reactivar';
      u.banned = !cuenta.activo;
      return { data: { ok: true, correo: cuenta.correo }, error: null };
    }
    return errorFuncion(400, 'Acción desconocida.');
  }

  // ---------- API pública ----------
  window.supabase = {
    createClient() {
      return {
        auth,
        from: (tabla) => new Consulta(tabla, null),
        rpc,
        storage: { from: storage },
        functions: { invoke: invocar },
        channel: canal,
        removeChannel(c) { const i = canales.indexOf(c); if (i >= 0) canales.splice(i, 1); return Promise.resolve('ok'); },
      };
    },
  };
  window.SUPABASE_DEMO = {
    clave: CLAVE_DEMO,
    cuentas: GENTE.filter((g) => g.etiqueta).map((g) => ({ correo: g.correo, nombre: g.nombre, rol: g.etiqueta })),
    clientes: CLIENTES_DEMO.filter((c) => c.usuario).map((c) => ({ correo: c.correo, nombre: c.contacto, rol: c.tipo === 'Freelance' ? 'Aliado' : 'Cliente' })),
    db, // para pruebas automatizadas
    correos: correosEnviados, // informes «enviados» (no salen de la página)
  };
})();
