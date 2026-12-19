// Permisos por horas y almuerzo medido por su duración, con el Supabase simulado y el reloj fijo
// en un lunes (Daniela: Turno 1, 7:00 a 16:30, almuerzo 12:00 a 13:00).
// Uso: servir intranet/ en :8765 y correr  node pruebas/permisos.js
const { chromium } = require('playwright');
const fs = require('fs');
const BASE = process.env.BASE || 'http://localhost:8765/pruebas/demo.html';
const fallos = [];
const ok = (c, msg) => { if (c) console.log('OK    ' + msg); else { console.log('FALLO ' + msg); fallos.push(msg); } };
const d = new Date();
d.setUTCDate(d.getUTCDate() + ((8 - d.getUTCDay()) % 7 || 7));
const LUNES = d.toISOString().slice(0, 10);
const a_las = (hhmm, f = LUNES) => new Date(`${f}T${hhmm}:00-05:00`);

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1300, height: 900 }, acceptDownloads: true });
  const errores = [];
  page.on('pageerror', (e) => errores.push(e.message));
  const esperar = () => page.waitForFunction(() => !document.querySelector('.cargando') && !document.querySelector('[aria-busy="true"]'));
  async function entrar(correo) {
    if (await page.$('header.top')) { await page.click('[data-accion=menu]'); await page.click('.menu-pop [data-accion=salir]'); }
    await page.waitForSelector('form[data-form=login]');
    await page.click(`[data-demo="${correo}"]`);
    await page.waitForSelector('header.top, [data-accion=aceptarDatos]');
    if (await page.$('[data-accion=aceptarDatos]')) await page.click('[data-accion=aceptarDatos]');
    await page.waitForSelector('header.top');
    await esperar();
  }
  async function irVista(v) {
    if (!(await page.$(`header.top .subtabs [data-view="${v}"]`))) await page.click(`header.top .tabs [data-vistas~="${v}"]`);
    await esperar();
    if (await page.$(`header.top .subtabs [data-view="${v}"]`)) await page.click(`header.top .subtabs [data-view="${v}"]`);
    await page.waitForFunction((v) => location.hash === '#' + v && !document.querySelector('.cargando'), v);
  }

  await page.clock.setFixedTime(a_las('15:05'));
  await page.goto(BASE);
  // Daniela hoy: permiso aprobado de 15:00 a 16:30 (sale antes) y almuerzo de 11:40 a 12:38 (antes de la hora del turno)
  await page.evaluate((f) => {
    const db = window.SUPABASE_DEMO.db, dan = 'a0000000-0000-4000-8000-000000000004';
    const iso = (h) => new Date(`${f}T${h}:00-05:00`).toISOString();
    if (!db.solicitudes.some((s) => s.id === 9001)) db.solicitudes.push({ id: 9001, persona_id: dan, tipo: 'permiso', desde: f, hasta: f, hora_desde: '15:00', hora_hasta: '16:30', motivo: 'Cita médica', estado: 'aprobada', revisado_por: 'a0000000-0000-4000-8000-000000000001', revisado_en: new Date().toISOString(), comentario: null, creado: new Date().toISOString() });
    db.marcas = db.marcas.filter((m) => !(m.persona_id === dan && m.fecha === f));
    [['entrada', '06:58'], ['salida_almuerzo', '11:40'], ['regreso_almuerzo', '12:38']].forEach(([tipo, h], i) => db.marcas.push({ id: 90000 + i, persona_id: dan, fecha: f, tipo, hora: iso(h), ip: null, corregida_por: null }));
  }, LUNES);

  await entrar('daniela.castro@caminos.example');
  const pase = await page.textContent('.pass');
  ok(pase.includes('Hoy tienes permiso aprobado de 15:00–16:30'), 'el pase muestra el permiso por horas aprobado');
  ok((await page.textContent('.route')).includes('15:00') && (await page.textContent('.route')).includes('ajustada'), 'la salida de hoy queda en 15:00 (ajustada por el permiso)');
  const chips = await page.$$eval('.legs .chip', (c) => c.map((x) => x.textContent));
  ok(chips.some((t) => t === 'Almuerzo 58 min') && !(await page.$('.legs .chip.warn')), `el almuerzo que empezó a las 11:40 cuenta 58 min, sin novedad (${chips.join(' | ')})`);
  const reg = await page.$$eval('.legs .leg', (l) => l.map((x) => x.textContent.replace(/\s+/g, ' ')).find((t) => t.includes('REG')));
  ok(reg.includes('12:40'), `el regreso esperado es una hora después de su salida real (12:40), no la del turno (${reg.trim()})`);
  await page.click('[data-marcar=salida]');
  await esperar();
  const chipSal = await page.$$eval('.legs .leg', (l) => l.map((x) => x.textContent).find((t) => t.includes('SAL')));
  ok(chipSal.includes('A tiempo') && !chipSal.includes('antes'), 'salir a las 15:05 con permiso desde las 15:00 no cuenta como salida antes');

  // La líder lo ve igual en Asistencia
  await page.clock.setFixedTime(a_las('15:20'));
  await entrar('carolina.mendez@caminos.example');
  await irVista('asistencia');
  const fila = await page.locator('table.asis tr', { hasText: 'Daniela Castro' }).textContent();
  ok(fila.includes('Permiso 15:00–16:30') && fila.includes('Al día'), 'en Asistencia sale «Permiso 15:00–16:30» y «Al día»');

  // Informe: un permiso por horas en un día pasado de Valentina (sale 2 h antes) no la castiga
  const dia = await page.evaluate((lun) => {
    const db = window.SUPABASE_DEMO.db, val = 'a0000000-0000-4000-8000-000000000006';
    const f = [7, 8, 9, 10, 11, 12, 13, 14].map((n) => new Date(Date.parse(lun + 'T12:00:00Z') - n * 864e5).toISOString().slice(0, 10))
      .find((x) => ['entrada', 'salida'].every((t) => db.marcas.some((m) => m.persona_id === val && m.fecha === x && m.tipo === t)) && new Date(x + 'T12:00:00Z').getUTCDay() >= 1 && new Date(x + 'T12:00:00Z').getUTCDay() <= 4 && !db.ajustes_jornada.some((a) => a.persona_id === val && a.fecha === x));
    const sal = db.marcas.find((m) => m.persona_id === val && m.fecha === f && m.tipo === 'salida');
    sal.hora = new Date(`${f}T14:30:00-05:00`).toISOString();
    db.solicitudes.push({ id: 9002, persona_id: val, tipo: 'permiso', desde: f, hasta: f, hora_desde: '14:30', hora_hasta: '16:30', motivo: 'Trámite', estado: 'aprobada', revisado_por: 'a0000000-0000-4000-8000-000000000001', revisado_en: new Date().toISOString(), comentario: null, creado: new Date().toISOString() });
    return f;
  }, LUNES);
  await entrar('andrea.rojas@caminos.example');
  await irVista('informes');
  await page.selectOption('select[data-inf=rango]', 'd30');
  await esperar();
  await page.waitForSelector('table.rep tbody tr');
  const [desc] = await Promise.all([page.waitForEvent('download'), page.click('[data-accion=exportarDetalle]')]);
  const linea = fs.readFileSync(await desc.path(), 'utf8').split('\r\n').find((l) => l.startsWith(dia) && l.includes('Valentina Ruiz'));
  ok(!!linea && linea.includes('Permiso 14:30–16:30') && !/Salió \d+ min antes/.test(linea) && linea.includes(';14:30;'), `informe: con permiso de 14:30 a 16:30, salir a las 14:30 no es «salida antes» (${linea ? linea.split(';').slice(-6).join(' | ') : 'sin fila'})`);

  ok(errores.length === 0, 'sin errores de página' + (errores.length ? ': ' + errores.join(' | ') : ''));
  await browser.close();
  console.log(fallos.length ? `\n${fallos.length} fallo(s)` : '\nTodo OK');
  process.exit(fallos.length ? 1 : 0);
})().catch((e) => { console.log('FALLO inesperado: ' + e.message); process.exit(1); });
