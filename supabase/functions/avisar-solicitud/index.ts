// Edge Function «avisar-solicitud» · Intranet Caminos
// Envía un correo a los destinatarios configurados cada vez que alguien crea
// una solicitud (vacaciones, permiso o incapacidad), con un botón para entrar
// a la intranet y aprobarla.
// Se publica con "Verify JWT" APAGADO: la llama la base de datos (pg_net),
// que se identifica con la clave interna del vault (avisos_clave).
//
// POST, JSON:
//   { solicitud_id }      con el encabezado x-aviso-clave  → aviso real
//   { prueba: true }      con la sesión de la administración → correo de prueba
// Respuesta: { ok: true, destinatarios: [...] } o { error: '…' }
//
// Destinatarios y encendido: configuracion.avisos_solicitudes (los cambia la
// gerencia en la intranet). Correo de salida: secretos SMTP_USUARIO /
// SMTP_CLAVE de Edge Functions o, si no están, la cuenta que la administración
// guardó en la intranet (vault). Gmail / Google Workspace por el puerto 465.
// El aviso se ve con el nombre de quien pide («… (vía Intranet Caminos)») y
// «Responder» le llega a esa persona.

import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import nodemailer from 'npm:nodemailer@6.9.16';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const TIPOS: Record<string, string> = { vacaciones: 'Vacaciones', permiso: 'Permiso', incapacidad: 'Incapacidad' };
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

const responder = (cuerpo: unknown, estado = 200) =>
  new Response(JSON.stringify(cuerpo), { status: estado, headers: { ...CORS, 'Content-Type': 'application/json' } });
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const dia = (iso: string) => new Date(iso + 'T12:00:00Z');
const fechaLarga = (iso: string) => { const d = dia(iso); return `${DIAS[d.getUTCDay()]} ${d.getUTCDate()} de ${MESES[d.getUTCMonth()]}`; };
const fechaCorta = (iso: string) => { const d = dia(iso); return `${d.getUTCDate()} ${MESES[d.getUTCMonth()].slice(0, 3)}`; };
const hhmm = (t: string | null) => (t ? `${Number(t.slice(0, 2))}:${t.slice(3, 5)}` : '');
function diasHabiles(desde: string, hasta: string) {
  let n = 0;
  for (let d = dia(desde); d <= dia(hasta); d.setUTCDate(d.getUTCDate() + 1)) if (d.getUTCDay() !== 0) n++;
  return n;
}
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Fila = { etiqueta: string; valor: string };
function plantilla(o: { titulo: string; intro: string; filas: Fila[]; boton: string; url: string; pie: string }) {
  const filas = o.filas.map((f) => `<tr><td style="padding:10px 14px;border-bottom:1px solid #EEE9E4;color:#7E859A;font-size:12px;letter-spacing:.08em;text-transform:uppercase;width:34%;vertical-align:top">${esc(f.etiqueta)}</td><td style="padding:10px 14px;border-bottom:1px solid #EEE9E4;color:#1F2024;font-size:15px">${f.valor}</td></tr>`).join('');
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;background:#F8F5F2;font-family:Poppins,Segoe UI,Arial,sans-serif;color:#3A3C42">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#F8F5F2;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#FFFFFF;border-radius:16px;overflow:hidden;border:1px solid #EEE9E4">
<tr><td style="background:#F25061;padding:18px 24px;color:#FFFFFF;font-size:13px;letter-spacing:.14em;text-transform:uppercase;font-weight:600">Intranet Caminos</td></tr>
<tr><td style="padding:24px 24px 8px"><h1 style="margin:0 0 8px;font-size:22px;line-height:1.25;color:#1F2024">${esc(o.titulo)}</h1><p style="margin:0;font-size:15px;line-height:1.5">${o.intro}</p></td></tr>
<tr><td style="padding:12px 24px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border:1px solid #EEE9E4;border-radius:12px;border-collapse:separate">${filas}</table></td></tr>
<tr><td align="center" style="padding:16px 24px 8px"><a href="${esc(o.url)}" style="display:inline-block;background:#F25061;color:#FFFFFF;text-decoration:none;font-weight:600;font-size:16px;padding:14px 28px;border-radius:12px">${esc(o.boton)}</a></td></tr>
<tr><td style="padding:8px 24px 24px;font-size:12.5px;line-height:1.5;color:#7E859A;text-align:center">${o.pie}</td></tr>
</table>
<p style="font-size:11.5px;color:#9AA0AE;margin:14px 0 0">Correo automático de la intranet de Agencia de Viajes Caminos. Si respondes, tu respuesta le llega a quien hizo la solicitud.</p>
</td></tr></table></body></html>`;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return responder({ error: 'Método no permitido.' }, 405);

  const url = Deno.env.get('SUPABASE_URL')!;
  const anon = Deno.env.get('SUPABASE_ANON_KEY')!;
  const sb = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return responder({ error: 'Datos inválidos.' }, 400); }

  // ¿Quién llama? La base (clave interna) o la administración (correo de prueba)
  const prueba = body.prueba === true;
  if (prueba) {
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    if (!token) return responder({ error: 'Falta la sesión.' }, 401);
    const comoUsuario = createClient(url, anon, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false } });
    const [{ data: admin }, { data: ger }] = await Promise.all([comoUsuario.rpc('es_admin'), comoUsuario.rpc('es_gerencia')]);
    if (admin !== true && ger !== true) return responder({ error: 'Solo la gerencia envía el correo de prueba.' }, 403);
  } else {
    const { data: valida } = await sb.rpc('aviso_clave_ok', { p_clave: req.headers.get('x-aviso-clave') ?? '' });
    if (valida !== true) return responder({ error: 'No autorizado.' }, 401);
  }

  // Configuración y destinatarios
  const { data: cfgFila } = await sb.from('configuracion').select('valor').eq('clave', 'avisos_solicitudes').maybeSingle();
  const cfg = (cfgFila?.valor ?? {}) as { activo?: boolean; destinatarios?: string[]; url?: string };
  if (!prueba && !cfg.activo) return responder({ ok: false, motivo: 'Avisos apagados.' });
  const ids = Array.isArray(cfg.destinatarios) ? cfg.destinatarios : [];
  const { data: dest } = ids.length
    ? await sb.from('perfiles').select('nombre, correo').in('id', ids).eq('activo', true)
    : { data: [] as { nombre: string; correo: string }[] };
  const para = (dest ?? []).filter((d) => d.correo);
  if (!para.length) return responder({ error: 'No hay destinatarios activos con correo.' }, 400);
  const intranet = String(cfg.url || 'https://directoroperaciones-bot.github.io/intranet-caminos/').replace(/#.*$/, '');

  // Correo de salida
  let usuario = Deno.env.get('SMTP_USUARIO') ?? '', clave = Deno.env.get('SMTP_CLAVE') ?? '', remitente = Deno.env.get('SMTP_REMITENTE') ?? '';
  if (!usuario || !clave) {
    const { data: s } = await sb.rpc('correo_salida');
    usuario = s?.usuario ?? ''; clave = s?.clave ?? ''; remitente = remitente || (s?.remitente ?? '');
  }
  const registrar = (solicitudId: number | null, ok: boolean, error: string | null) =>
    sb.from('avisos_correo').insert({ solicitud_id: solicitudId, tipo: prueba ? 'prueba' : 'solicitud', destinatarios: para.map((d) => d.correo), ok, error });

  let asunto: string, html: string, texto: string, solicitudId: number | null = null;
  let deNombre = '', responderA = '';  // quien pidió la solicitud: se ve como remitente y recibe las respuestas
  if (prueba) {
    asunto = 'Prueba: avisos de solicitudes de la intranet';
    html = plantilla({
      titulo: 'Los avisos por correo funcionan',
      intro: 'Este es un correo de prueba. Desde ahora, cada vez que alguien pida vacaciones, un permiso o reporte una incapacidad en la intranet, te llegará un correo como este con el botón para revisarla.',
      filas: [{ etiqueta: 'Destinatarios', valor: para.map((d) => esc(d.nombre)).join('<br>') }],
      boton: 'Abrir las solicitudes', url: intranet + '#solicitudes', pie: 'Si no has iniciado sesión, la intranet te pide tu correo y contraseña y luego te lleva a las solicitudes.',
    });
    texto = `Prueba de avisos de solicitudes de la intranet de Caminos.\nAbrir las solicitudes: ${intranet}#solicitudes`;
  } else {
    solicitudId = Number(body.solicitud_id);
    if (!Number.isInteger(solicitudId) || solicitudId <= 0) return responder({ error: 'Falta la solicitud.' }, 400);
    const { data: ya } = await sb.from('avisos_correo').select('id').eq('solicitud_id', solicitudId).eq('ok', true).limit(1);
    if (ya && ya.length) return responder({ ok: true, repetido: true });
    await espera(6000); // deja que suban los soportes, que se guardan justo después
    const { data: s } = await sb.from('solicitudes').select('*').eq('id', solicitudId).maybeSingle();
    if (!s) return responder({ error: 'La solicitud no existe.' }, 404);
    const [{ data: p }, { count: adjuntos }] = await Promise.all([
      sb.from('perfiles').select('nombre, correo, areas(nombre)').eq('id', s.persona_id).maybeSingle(),
      sb.from('solicitud_adjuntos').select('id', { count: 'exact', head: true }).eq('solicitud_id', solicitudId),
    ]);
    const nombre = p?.nombre ?? 'Un funcionario';
    deNombre = p?.nombre ?? '';
    responderA = p?.correo ?? '';
    const tipo = TIPOS[s.tipo] ?? s.tipo;
    const fechas = s.desde === s.hasta ? fechaLarga(s.desde) : `Del ${fechaLarga(s.desde)} al ${fechaLarga(s.hasta)}`;
    const duracion = s.hora_desde ? `De ${hhmm(s.hora_desde)} a ${hhmm(s.hora_hasta)}` : `${diasHabiles(s.desde, s.hasta)} ${diasHabiles(s.desde, s.hasta) === 1 ? 'día' : 'días'} (sin contar domingos)`;
    // deno-lint-ignore no-explicit-any
    const area = (p as any)?.areas?.nombre ?? '';
    asunto = `Solicitud de ${tipo.toLowerCase()} · ${nombre} · ${fechaCorta(s.desde)}`;
    const filas: Fila[] = [
      { etiqueta: 'Funcionario', valor: `<b>${esc(nombre)}</b>${area ? `<br><span style="color:#7E859A;font-size:13px">${esc(area)}</span>` : ''}` },
      { etiqueta: 'Tipo', valor: esc(tipo) },
      { etiqueta: 'Fechas', valor: esc(fechas) },
      { etiqueta: s.hora_desde ? 'Horario' : 'Duración', valor: esc(duracion) },
    ];
    if (s.motivo) filas.push({ etiqueta: 'Motivo', valor: esc(s.motivo) });
    filas.push({ etiqueta: 'Soportes', valor: adjuntos ? `${adjuntos} adjunto${adjuntos === 1 ? '' : 's'} en la intranet` : 'Sin adjuntos' });
    html = plantilla({
      titulo: `${nombre} pide ${tipo.toLowerCase() === 'incapacidad' ? 'registrar una incapacidad' : tipo.toLowerCase()}`,
      intro: 'Hay una solicitud nueva esperando tu revisión en la intranet.',
      filas, boton: 'Revisar y aprobar en la intranet', url: intranet + '#solicitudes',
      pie: 'El botón abre la pestaña Solicitudes, donde la apruebas o rechazas. Si no has iniciado sesión, la intranet te pide tu correo y contraseña primero.',
    });
    texto = `${nombre} pide ${tipo.toLowerCase()}.\nFechas: ${fechas}\n${s.hora_desde ? 'Horario' : 'Duración'}: ${duracion}\n${s.motivo ? `Motivo: ${s.motivo}\n` : ''}\nRevisar y aprobar: ${intranet}#solicitudes`;
  }

  if (!usuario || !clave) {
    await registrar(solicitudId, false, 'El correo de salida no está configurado.');
    return responder({ error: 'El correo de salida aún no está configurado. Guárdalo en la intranet (Solicitudes › Avisos por correo).' }, 503);
  }

  let error: string | null = null;
  try {
    const transporte = nodemailer.createTransport({
      host: Deno.env.get('SMTP_SERVIDOR') || 'smtp.gmail.com',
      port: Number(Deno.env.get('SMTP_PUERTO') || 465),
      secure: true,
      auth: { user: usuario, pass: clave },
    });
    await transporte.sendMail({
      // El correo sale de la cuenta configurada, pero se ve con el nombre de quien pide
      // («Andrea Rojas (vía Intranet Caminos)») y «Responder» le llega a esa persona.
      from: { name: deNombre ? `${deNombre} (vía ${remitente || 'Intranet Caminos'})` : (remitente || 'Intranet Caminos'), address: usuario },
      replyTo: responderA ? { name: deNombre, address: responderA } : undefined,
      to: para.map((d) => `${d.nombre} <${d.correo}>`).join(', '),
      subject: asunto,
      html,
      text: texto,
    });
  } catch (e) {
    error = String((e as Error)?.message || e).slice(0, 500);
  }
  await registrar(solicitudId, !error, error);
  if (error) return responder({ error: 'El servidor de correo no aceptó el envío. Revisa la cuenta y la contraseña de aplicación.', detalle: error }, 502);
  return responder({ ok: true, destinatarios: para.map((d) => d.nombre) });
});
