// Pruebas del aviso por correo de solicitudes nuevas, con el Supabase simulado.
// Uso: servir intranet/ en :8765 y correr  node pruebas/avisos.js
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://localhost:8765/pruebas/demo.html';

const fallos = [];
const ok = (c, msg) => { if (c) console.log('OK    ' + msg); else { console.log('FALLO ' + msg); fallos.push(msg); } };

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1300, height: 900 } });
  const errores = [];
  page.on('pageerror', (e) => errores.push(e.message));
  const esperar = () => page.waitForFunction(() => !document.querySelector('.cargando') && !document.querySelector('[aria-busy="true"]'));
  const avisa = (t) => page.waitForFunction((t) => [...document.querySelectorAll('.toast')].some((x) => x.textContent.includes(t)), t, { timeout: 4000 }).then(() => true).catch(() => false);
  async function entrar(correo) {
    if (await page.$('header.top')) { await page.click('[data-accion=menu]'); await page.click('.menu-pop [data-accion=salir]'); }
    else await page.goto(BASE);
    await page.waitForSelector('form[data-form=login]');
    await page.click(`[data-demo="${correo}"]`);
    await page.waitForSelector('header.top, [data-accion=aceptarDatos]');
    if (await page.$('[data-accion=aceptarDatos]')) await page.click('[data-accion=aceptarDatos]');
    await page.waitForSelector('header.top');
    await esperar();
  }
  async function irSolicitudes() {
    if (!(await page.$('header.top .subtabs [data-view="solicitudes"]'))) await page.click('header.top .tabs [data-vistas~="solicitudes"]');
    await esperar();
    if (await page.$('header.top .subtabs [data-view="solicitudes"]')) await page.click('header.top .subtabs [data-view="solicitudes"]');
    await page.waitForFunction(() => location.hash === '#solicitudes' && !document.querySelector('.cargando'));
  }
  const tarjeta = () => page.textContent('section.avisos').catch(() => '');

  // ---------- Gerencia configura ----------
  await entrar('andrea.rojas@caminos.example');
  await irSolicitudes();
  ok(!!(await page.$('section.avisos.plegado')), 'la gerencia ve «Avisos por correo» plegado en Solicitudes');
  ok(await page.evaluate(() => { const a = document.querySelector('section.avisos'); return !a.nextElementSibling; }), 'el panel queda al final de la pestaña');
  ok((await tarjeta()).includes('Encendido · Andrea'), 'plegado muestra el resumen: encendido y a quién le llega');
  await page.click('[data-accion=avisosPlegar]');
  ok(await page.isChecked('[data-avisodest="a0000000-0000-4000-8000-000000000001"]'), 'el director general viene marcado como destinatario');
  ok((await tarjeta()).includes('Falta configurar la cuenta que envía'), 'avisa que falta configurar el correo de salida');
  ok(await page.isDisabled('[data-accion=avisoPrueba]'), 'sin cuenta de salida, la prueba está desactivada');
  await page.fill('[data-smtp=usuario]', 'intranet@caminos.example');
  await page.fill('[data-smtp=clave]', 'corta');
  await page.click('form[data-form=smtp] button[type=submit]');
  ok(await avisa('16 letras'), 'rechaza una contraseña de aplicación que no tiene 16 letras');
  await page.fill('[data-smtp=clave]', 'abcd efgh ijkl mnop');
  await page.click('form[data-form=smtp] button[type=submit]');
  ok(await avisa('Cuenta de salida guardada'), 'guarda la cuenta que envía');
  await esperar();
  ok((await tarjeta()).includes('Los correos salen desde intranet@caminos.example'), 'muestra desde qué cuenta salen los correos (nunca la clave)');
  ok(!(await page.content()).includes('abcdefghijklmnop'), 'la clave no queda en la página');
  await page.click('[data-accion=avisoPrueba]');
  ok(await avisa('Correo de prueba enviado a Andrea Rojas'), 'envía un correo de prueba a los destinatarios');
  await esperar();
  ok((await page.textContent('.aviso-log')).includes('correo de prueba'), 'la prueba queda en «Últimos envíos»');
  await page.check('[data-avisodest="a0000000-0000-4000-8000-000000000002"]');
  ok(await avisa('Carolina Méndez recibirá los avisos'), 'agrega otro destinatario');
  await esperar();
  ok(await page.evaluate(() => window.SUPABASE_DEMO.db.configuracion.find((c) => c.clave === 'avisos_solicitudes').valor.destinatarios.length === 2), 'queda guardado en la configuración');
  await page.uncheck('[data-avisodest="a0000000-0000-4000-8000-000000000002"]');
  ok(await avisa('ya no recibirá'), 'lo quita');
  await esperar();
  await page.click('[data-accion=avisosActivo]');
  ok(await avisa('apagados'), 'se pueden apagar los avisos');
  await esperar();
  await page.click('[data-accion=avisosActivo]');
  ok(await avisa('encendidos'), 'y volver a encender');
  await esperar();

  // ---------- Una colaboradora pide un permiso ----------
  await entrar('daniela.castro@caminos.example');
  await irSolicitudes();
  ok(!(await page.$('section.avisos')), 'una colaboradora no ve la configuración de avisos');
  await page.click('[data-soltipo=permiso]');
  const fecha = new Date(Date.now() + 9 * 864e5).toISOString().slice(0, 10);
  await page.fill('form[data-form=sol] input[name=desde]', fecha);
  await page.fill('form[data-form=sol] input[name=hasta]', fecha);
  await page.fill('form[data-form=sol] textarea[name=motivo]', 'Diligencia personal');
  await page.click('form[data-form=sol] button[type=submit]');
  ok(await avisa('Solicitud enviada'), 'la colaboradora envía la solicitud');
  const aviso = await page.evaluate(() => window.SUPABASE_DEMO.db.avisos_correo.at(-1));
  ok(aviso && aviso.tipo === 'solicitud' && aviso.ok && aviso.destinatarios.join() === 'andrea.rojas@caminos.example', 'la solicitud nueva dispara el correo al director general');

  await entrar('carolina.mendez@caminos.example');
  await irSolicitudes();
  ok(!(await page.$('section.avisos')), 'la directora (sin gerencia) no ve la configuración de avisos');

  await entrar('andrea.rojas@caminos.example');
  await irSolicitudes();
  await page.click('[data-accion=avisosPlegar]');
  ok((await page.textContent('.aviso-log')).includes('solicitud nueva'), 'la gerencia ve el aviso enviado en el registro');

  // ---------- Orden de la pestaña para quien aprueba ----------
  const orden = await page.$$eval('main h2', (h) => h.map((x) => x.textContent.trim()));
  ok(orden[0].startsWith('Por aprobar') && orden.indexOf('Opcional y configuración') > 0, `quien aprueba ve primero las del equipo (${orden.slice(0, 3).join(' · ')})`);
  ok(!!(await page.$('table.sol-tabla [data-revisar$="|1"]')) && !!(await page.$('table.sol-tabla [data-revisar$="|0"]')), 'aprobar y rechazar están en la tabla');
  ok(!(await page.$('form[data-form=sol]')), 'el formulario propio no se muestra de entrada');
  await page.click('[data-accion=solMias]');
  ok(!!(await page.$('form[data-form=sol]')), '«Mis propias solicitudes» se abre si la necesita');
  await page.click('[data-accion=solMias]');

  // ---------- Enlace del botón del correo ----------
  await page.goto(BASE.replace(/#.*$/, '') + '#solicitudes');
  await page.waitForSelector('form[data-form=login]');
  await page.click('[data-demo="andrea.rojas@caminos.example"]');
  await page.waitForFunction(() => location.hash === '#solicitudes' && !document.querySelector('.cargando') && document.querySelector('.sol-sec'), null, { timeout: 8000 }).catch(() => {});
  ok((await page.evaluate(() => location.hash)) === '#solicitudes' && !!(await page.$('.sol-sec')), 'el botón del correo (…#solicitudes) lleva, después de iniciar sesión, directo a Solicitudes');

  // ---------- Celular ----------
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(200);
  const sw = await page.evaluate(() => document.documentElement.scrollWidth);
  ok(sw <= 390, `@390: sin desborde (${sw})`);

  ok(errores.length === 0, 'sin errores de página' + (errores.length ? ': ' + errores.join(' | ') : ''));
  await browser.close();
  console.log(fallos.length ? `\n${fallos.length} fallo(s)` : '\nTodo OK');
  process.exit(fallos.length ? 1 : 0);
})().catch((e) => { console.log('FALLO inesperado: ' + e.message); process.exit(1); });
