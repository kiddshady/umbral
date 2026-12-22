/* ═══════════════════════════════════════════════════════════════════════════
   Humo de Umbral: arranca el main.cjs DE VERDAD y recorre la app.

   Se corre con `npm run smoke` (necesita Electron). Usa una carpeta de datos
   temporal y otro puerto: nunca toca el inbox ni la bandeja reales, ni choca
   con la Umbral instalada. La ventana se queda fuera de pantalla.

   El camino es el real de punta a punta: la captura entra por POST /drop
   como desde el teléfono, el archivo para el celu entra como «Enviar a» (el
   evento second-instance), y la bajada es un GET /out/file?dl=1.

   La regla que lo guía es la de Onyx: **medí dónde CAE una cosa, no solo si
   existe.**
   ═══════════════════════════════════════════════════════════════════════════ */

const { app, BrowserWindow, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');

const ROOT = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'umbral-humo-'));
// Ni el 4747 de la instalada ni el 4790, que es de Wisp.
const PORT = 4757;
process.env.UMBRAL_DATA = DIR;
process.env.UMBRAL_PORT = String(PORT);
process.env.UMBRAL_SMOKE = '1';

const BG_MAIN = (fs.readFileSync(path.join(ROOT, 'main.cjs'), 'utf8')
  .match(/const BG = '(#[0-9a-f]{6})'/i)?.[1] || '').toLowerCase();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0; let fail = 0;
const ok = (n, c, x = '') => { if (c) { pass++; console.log(`  ok   ${n}`); } else { fail++; console.log(`  FALLA ${n} ${x}`); } };
const bail = (w, e) => { console.log(`ABORTADO ${w}`, e?.stack || e || ''); app.exit(3); };
process.on('unhandledRejection', (e) => bail('rechazo', e));
process.on('uncaughtException', (e) => bail('excepción', e));
setTimeout(() => bail('timeout de 240s'), 240000);

/* Un PNG de 4×3 de verdad (el servidor mira los magic bytes). */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAAFklEQVR4nGNgYGD4z8DAwMDAwMDAAAAEcQEBVtl8zQAAAABJRU5ErkJggg==', 'base64');

/* Desde la 0.4 el servidor pide la llave: el humo hace de celu ya vinculado
   y la lee de donde la guarda el main (vinculo.json en UMBRAL_DATA). */
const llave = () => JSON.parse(fs.readFileSync(path.join(DIR, 'vinculo.json'), 'utf8')).llave;

function request(method, p, body, { sinLlave = false, type = 'image/png', extra = {} } = {}) {
  return new Promise((resolve, reject) => {
    const headers = body ? { 'content-type': type, 'content-length': body.length, ...extra } : { ...extra };
    if (!sinLlave) headers.authorization = `Bearer ${llave()}`;
    const req = http.request({ host: '127.0.0.1', port: PORT, method, path: p, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

// Con la ventana tapada o la pantalla apagada Chromium deja de dibujar, y las
// animaciones que el humo espera no terminan nunca.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-renderer-backgrounding');

// El main real: servidor, IPC y la ventana, con lo de arriba en el entorno.
require(path.join(ROOT, 'main.cjs'));

app.whenReady().then(async () => {
  let win = null;
  for (let i = 0; i < 100 && !win; i++) { win = BrowserWindow.getAllWindows()[0] || null; if (!win) await sleep(50); }
  if (!win) return bail('la ventana no apareció');
  const errores = [];
  win.webContents.on('console-message', (e) => { if (e.level >= 2 || e.level === 'warning' || e.level === 'error') errores.push(`${e.level}: ${e.message}`); });
  await new Promise((r) => (win.webContents.isLoading() ? win.webContents.once('did-finish-load', r) : r()));
  await sleep(1800);

  const js = (c) => win.webContents.executeJavaScript(c);
  const click = (sel) => js(`(() => { const el = document.querySelector(${JSON.stringify(sel)});
    if (!el) return false; el.click(); return true; })()`);
  // Un click real es pointerdown → pointerup → click: varios overlays se cierran en pointerdown.
  const tap = (sel) => js(`(() => { const el = document.querySelector(${JSON.stringify(sel)});
    if (!el) return false;
    el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true }));
    el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, composed: true }));
    el.click(); return true; })()`);
  const key = (keyCode) => {
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode });
  };
  const rect = (sel) => js(`(() => { const el = document.querySelector(${JSON.stringify(sel)});
    if (!el) return null; const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height, vw: innerWidth, vh: innerHeight }; })()`);
  const dentro = (r) => !!r && r.w > 0 && r.h > 0 && r.x >= 0 && r.y >= 0 && r.x + r.w <= r.vw && r.y + r.h <= r.vh;
  const cards = () => js(`document.querySelectorAll('#grid > .ub-card:not([data-state=closing])').length`);

  console.log('\n1. Arranque');
  ok('el splash se fue', !(await js(`!!document.getElementById('boot-splash')`)));
  ok('el shell de Opal está montado', await js(`!!document.querySelector('.op-titlebar') && !!document.querySelector('.op-rail') && !!document.querySelector('.op-fog') && !!document.getElementById('view')`));
  ok('los <i data-icon> se reemplazaron por SVG', !(await js(`!!document.querySelector('i[data-icon]')`)));
  const vista = await rect('#view');
  const rail = await rect('.op-rail');
  ok('el rail y la vista son hojas separadas por aire', !!vista && !!rail && rail.x > 0 && vista.x > rail.x + rail.w && vista.x + vista.w < vista.vw, JSON.stringify({ rail, vista }));
  ok('las dos hojas son vidrio y la galería no', await js(`['.op-rail', '#view'].every((s) => getComputedStyle(document.querySelector(s)).backdropFilter.includes('blur'))`));
  ok('el rail marca Recibidas', (await js(`document.querySelector('.op-navitem.is-active')?.dataset.view`)) === 'recibidas');
  ok('la vista inicial es Recibidas y está vacía', await js(`!!document.querySelector('#view .ub-empty')`));
  const addr = await js(`document.getElementById('addr').textContent`);
  ok('la dirección del servidor se ve', new RegExp(`^http://[\\d.]+:${PORT}$`).test(addr), addr);
  ok('el contador nace vacío y se llena sin destellar',
    await js(`document.getElementById('n-in').textContent === '0' && !document.querySelector('.op-rail .op-ticked')`));
  ok('las herramientas de la bandeja no están en Recibidas', await js(`!document.getElementById('btn-add') && !document.getElementById('btn-sweep')`));
  ok('el encabezado dice qué vista es', (await js(`document.querySelector('#view .op-viewhead__title')?.textContent`)) === 'Received');
  ok('el botón de purga está apagado y dice por qué',
    await js(`(() => { const b = document.getElementById('btn-nuke'); return b.disabled && b.dataset.tip === 'Nothing to delete'; })()`));
  ok(`la ventana tiene el color de los tokens (${BG_MAIN})`, win.getBackgroundColor().toLowerCase().startsWith(BG_MAIN), win.getBackgroundColor());

  console.log('\n2. Una captura llega por la red');
  const drop = await request('POST', '/drop', PNG);
  ok('POST /drop la acepta', drop.status === 200, `${drop.status} ${drop.body}`);
  await sleep(900);
  ok('aparece una tarjeta en la galería', (await cards()) === 1);
  ok('el contador sube a 1', (await js(`document.getElementById('n-in').textContent`)) === '1');
  const toast = await rect('.op-toast');
  ok('el toast cae adentro de la ventana', dentro(toast), JSON.stringify(toast));
  ok('y lleva la miniatura en vez del ícono', await js(`!!document.querySelector('.op-toast .ub-toast-thumb')`));
  const card = await rect('#grid > .ub-card');
  ok('la tarjeta cae adentro de la vista', dentro(card), JSON.stringify(card));
  ok('la tarjeta es relleno de luz, sin blur propio', await js(`getComputedStyle(document.querySelector('#grid > .ub-card')).backdropFilter === 'none'`));
  ok('la purga se enciende', await js(`!document.getElementById('btn-nuke').disabled`));

  console.log('\n3. Menú contextual y visor');
  await js(`(() => { const c = document.querySelector('#grid > .ub-card'); const r = c.getBoundingClientRect();
    c.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 20, clientY: r.top + 20 })); })()`);
  await sleep(300);
  const menu = await rect('.op-menu');
  ok('el menú abre adentro de la ventana', dentro(menu), JSON.stringify(menu));
  ok('nace en el cursor', !!menu && Math.abs(menu.x - (card.x + 20)) < 12 && Math.abs(menu.y - (card.y + 20)) < 12, JSON.stringify({ menu, card }));
  ok('trae Copiar, Exportar y Eliminar', (await js(`[...document.querySelectorAll('.op-menu .op-menuitem')].map(b => b.textContent.trim()).join('|')`)) === 'Copy|Export|Delete');
  key('Escape');
  await sleep(400);
  ok('Escape lo cierra', !(await js(`!!document.querySelector('.op-menu')`)));

  await tap('#grid > .ub-card');
  await sleep(450);
  const lb = await rect('.ub-lightbox img');
  ok('el click abre el visor con la foto adentro de la ventana', dentro(lb), JSON.stringify(lb));
  key('Escape');
  await sleep(500);
  ok('Escape cierra el visor (y sale animado del DOM)', !(await js(`!!document.querySelector('.ub-lightbox')`)));

  console.log('\n4. Para el celu');
  await tap('.op-navitem[data-view="celu"]');
  await sleep(600);
  ok('el rail lleva a la bandeja vacía', await js(`!!document.querySelector('#view .ub-empty') && document.querySelector('.op-navitem.is-active').dataset.view === 'celu'`));
  ok('las herramientas de la bandeja aparecen', await js(`!!document.getElementById('btn-add') && !!document.getElementById('btn-sweep')`));
  ok('barrer está apagado y dice por qué', await js(`(() => { const b = document.getElementById('btn-sweep'); return b.disabled && /nothing downloaded yet/.test(b.dataset.tip); })()`));

  const archivo = path.join(DIR, 'notas de prueba ñ.txt');
  fs.writeFileSync(archivo, 'hola celu');
  app.emit('second-instance', {}, ['umbral.exe', archivo]);   // lo que hace «Enviar a → Umbral»
  await sleep(1000);
  ok('el archivo entra a la bandeja como ficha', (await cards()) === 1 && await js(`!!document.querySelector('#grid .ub-card--file .ub-file__name')`));
  ok('el nombre llega entero (con la ñ)', (await js(`document.querySelector('#grid .ub-file__name')?.textContent`)) === 'notas de prueba ñ.txt');
  ok('la píldora dice Esperando y el contador se enciende',
    await js(`document.querySelector('#grid .ub-pill').textContent.trim() === 'Waiting' && document.getElementById('n-out').classList.contains('is-hot')`));

  const bajada = await request('GET', `/out/file/${encodeURIComponent('notas de prueba ñ.txt')}?dl=1`);
  ok('el celu lo baja', bajada.status === 200 && bajada.body.toString() === 'hola celu', String(bajada.status));
  await sleep(900);
  const pill = await js(`(() => { const c = document.querySelector('#grid .ub-card'); const p = c?.querySelector(':scope > .ub-pill');
    const nuevo = p && [...p.childNodes].filter((n) => !(n.classList?.contains('op-swap-out'))).map((n) => n.textContent).join('').trim();
    return { clase: c?.classList.contains('is-delivered'), nuevo }; })()`);
  ok('la tarjeta pasa a bajada', pill.clase && pill.nuevo === 'Downloaded', JSON.stringify(pill));
  ok('el contador se apaga y barrer se enciende',
    await js(`!document.getElementById('n-out').classList.contains('is-hot') && !document.getElementById('btn-sweep').disabled`));
  await tap('#btn-sweep');
  await sleep(900);
  ok('barrer la saca y vuelve el vacío', (await cards()) === 0 && await js(`!!document.querySelector('#view .ub-empty')`));

  console.log('\n5. QR');
  await tap('#btn-qr');
  await sleep(400);
  const qr = await rect('.ub-qr');
  const btnQr = await rect('#btn-qr');
  ok('el QR abre adentro de la ventana, arriba de su botón', dentro(qr) && qr.y + qr.h <= btnQr.y, JSON.stringify({ qr, btnQr }));
  ok('trae la imagen del código', await js(`!!document.querySelector('.ub-qr img[src^="data:image/png"]')`));

  // 0.4: la vinculación de la app del celu, de punta a punta por HTTP.
  const pedir = (code) => request('POST', '/pair', Buffer.from(JSON.stringify({ code, device: 'Humo' })), { sinLlave: true, type: 'application/json' });
  const codigo = async () => (await js(`document.querySelector('.ub-qr .ub-pair__code')?.textContent || ''`)).replace(/\D/g, '');
  ok('sin llave, el servidor no entrega la bandeja', (await request('GET', '/out', null, { sinLlave: true })).status === 401);
  const qrReposo = await rect('.ub-qr');
  const huecoReposo = await js(`(() => {
    const box = document.querySelector('.ub-qr .ub-qr__pair');
    const idle = box.querySelector('.ub-pair__idle').getBoundingClientRect();
    return Math.round((box.getBoundingClientRect().bottom - idle.bottom) * 10) / 10;
  })()`);
  await tap('.ub-qr [data-pair="start"]');
  await sleep(700);
  const cod = await codigo();
  ok('el botón muestra un código de 6 dígitos', /^\d{6}$/.test(cod), cod);
  ok('…con su vencimiento', /^Expires in [12]:\d\d$/.test(await js(`document.querySelector('.ub-qr .ub-pair__left')?.textContent.trim()`)));
  const qrAlto = await rect('.ub-qr');
  // El cartel no le guarda el lugar al código (dejaba un hueco debajo del
  // botón, oct 2026): crece hacia arriba, apoyado por abajo, y sigue adentro.
  ok('en reposo la celda mide el botón, sin hueco abajo', huecoReposo < 1, String(huecoReposo));
  ok('con el código el cartel crece hacia arriba y sigue adentro de la ventana', dentro(qrAlto) && qrAlto.h > qrReposo.h + 20
    && Math.abs((qrAlto.y + qrAlto.h) - (qrReposo.y + qrReposo.h)) < 0.5, JSON.stringify({ antes: qrReposo, despues: qrAlto }));
  const canje = await pedir(cod);
  ok('el celu canjea el código por la llave', canje.status === 200 && JSON.parse(canje.body).key === llave(), `${canje.status} ${canje.body}`);
  await sleep(800);
  ok('la app avisa que se vinculó', await js(`[...document.querySelectorAll('.op-toast')].some((t) => /Device paired/.test(t.textContent))`));
  ok('…y el cartel vuelve al botón con la confirmación',
    await js(`document.querySelector('.ub-qr .ub-pair__con').hidden && !document.querySelector('.ub-qr .ub-pair__idle').hidden
      && /device is paired/.test(document.querySelector('.ub-qr .ub-pair__nota').textContent)`));

  await tap('.ub-qr [data-pair="start"]');
  await sleep(700);
  const cod2 = await codigo();
  await tap('#view');
  await sleep(400);
  ok('un click afuera lo cierra', !(await js(`!!document.querySelector('.ub-qr')`)));
  ok('…y el código que mostraba deja de servir', /^\d{6}$/.test(cod2) && (await pedir(cod2)).status === 409, cod2);

  console.log('\n6. Purga');
  await tap('.op-navitem[data-view="recibidas"]');
  await sleep(600);
  ok('volver a Recibidas muestra la captura', (await cards()) === 1);
  await tap('#btn-nuke');
  await sleep(500);
  ok('pide confirmación con un modal propio', await js(`!!document.querySelector('.op-modal')`));
  ok('el foco arranca en Cancelar', await js(`document.activeElement?.textContent.trim() === 'Cancel'`));
  const modal = await rect('.op-modal');
  ok('el modal cae adentro de la ventana', dentro(modal), JSON.stringify(modal));
  key('Escape');
  await sleep(500);
  ok('Escape cancela y la captura sigue', (await cards()) === 1 && fs.readdirSync(path.join(DIR, 'inbox')).length === 1);
  await tap('#btn-nuke');
  await sleep(500);
  await tap('.op-modal .op-btn--danger-solid');
  await sleep(1200);
  ok('confirmar la borra de la galería y del disco', (await cards()) === 0 && fs.readdirSync(path.join(DIR, 'inbox')).length === 0);
  ok('y vuelve el vacío', await js(`!!document.querySelector('#view .ub-empty')`));

  console.log('\n6-ter. Un PDF del celu (0.5)');
  const PDF = Buffer.from('%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n');
  const pdf = await request('POST', '/drop', PDF, { type: 'application/pdf', extra: { 'x-umbral-name': encodeURIComponent('Apunte de Tecnia ñ.pdf') } });
  ok('POST /drop acepta un PDF', pdf.status === 200, `${pdf.status} ${pdf.body}`);
  await sleep(900);
  ok('entra a Recibidas como ficha, con su nombre', (await cards()) === 1
    && (await js(`document.querySelector('#grid .ub-card--file .ub-file__name')?.textContent`)) === 'Apunte de Tecnia ñ.pdf');
  ok('la ficha dice PDF', (await js(`document.querySelector('#grid .ub-file__ext')?.textContent`)) === 'PDF');
  ok('el toast dice «Archivo recibido», sin miniatura',
    await js(`[...document.querySelectorAll('.op-toast')].some((t) => /File received/.test(t.textContent) && !t.querySelector('.ub-toast-thumb'))`));
  await js(`(() => { const c = document.querySelector('#grid > .ub-card'); const r = c.getBoundingClientRect();
    c.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 20, clientY: r.top + 20 })); })()`);
  await sleep(300);
  ok('su menú trae Abrir, Copiar, Exportar y Eliminar',
    (await js(`[...document.querySelectorAll('.op-menu .op-menuitem')].map(b => b.textContent.trim()).join('|')`)) === 'Open|Copy|Export|Delete');
  key('Escape');
  await sleep(400);
  await tap('#grid > .ub-card');
  await sleep(450);
  ok('el click no abre el visor: lo abre con su programa',
    !(await js(`!!document.querySelector('.ub-lightbox')`)) && (global.__umbralAbiertos || []).at(-1) === 'Apunte de Tecnia ñ.pdf',
    JSON.stringify(global.__umbralAbiertos));
  ok('el botón de la carpeta dice «lo recibido»', (await js(`document.getElementById('btn-folder').dataset.tip`)) === 'Open the Received folder');

  console.log('\n6-bis. La tarjeta de actualización');
  // Lo que manda updater.js: el humo no busca en GitHub, le pasa los estados.
  const estado = (s) => win.webContents.send('update:state', { current: '0.2.5', version: '0.3.0', name: 'Umbral 0.3.0 — entra a la familia Opal', bytes: 104857600, pct: 0, manual: false, ...s });
  estado({ phase: 'available' });
  await sleep(500);
  const upd = await rect('.ub-upd');
  ok('una versión nueva aparece abajo a la izquierda de la hoja, adentro de la ventana', dentro(upd) && upd.x > rail.x + rail.w && upd.x < rail.x + rail.w + 60, JSON.stringify({ upd, rail }));
  ok('dice qué trae y cuánto pesa', (await js(`document.querySelector('.ub-upd__sub').textContent`)) === 'Entra a la familia Opal · 100 MB');
  ok('con Descargar como primario', await js(`document.querySelector('.ub-upd .op-btn--primary')?.textContent === 'Download'`));
  /* Oct 2026, el arreglo del About de NTX: la tarjeta no cambia de alto ni de
     lugar entre fases, en ningún cuadro, y la cruz no se va: se apaga. */
  const muestras = async () => js(`(async () => {
    const el = document.querySelector('.ub-upd');
    const out = [];
    for (let i = 0; i < 16; i++) { await new Promise((r) => setTimeout(r, 25)); const r = el.getBoundingClientRect(); out.push([Math.round(r.top * 10) / 10, Math.round(r.height * 10) / 10]); }
    return out;
  })()`);
  estado({ phase: 'downloading', pct: 0.42 });
  const aBajando = await muestras();
  const cruzBajando = await js(`(() => { const x = document.querySelector('.ub-upd__x'); return { esta: !!x, op: +getComputedStyle(x).opacity, clic: getComputedStyle(x).pointerEvents }; })()`);
  ok('de disponible a bajando la tarjeta no cambia de alto ni de lugar en ningún cuadro',
    aBajando.every(([t, h]) => Math.abs(t - upd.y) < 0.6 && Math.abs(h - upd.h) < 0.6), JSON.stringify({ upd, aBajando }));
  ok('mientras baja la cruz está pero apagada', cruzBajando.esta && cruzBajando.op === 0 && cruzBajando.clic === 'none', JSON.stringify(cruzBajando));
  await sleep(200);
  ok('bajando lleva su barra', (await js(`getComputedStyle(document.querySelector('.ub-upd .op-meter__fill')).getPropertyValue('--op-pct').trim()`)) === '42.0%');
  estado({ phase: 'downloading', pct: 0.5 });
  /* El número corre (roll) y no destella: con valor() destellaba en cada aviso
     y, con varios por segundo, el % se prendía y apagaba sin parar. */
  const corre = await js(`(async () => {
    const sub = document.querySelector('.ub-upd__sub');
    const vistos = [];
    let destello = false;
    for (let i = 0; i < 12; i++) {
      await new Promise((r) => requestAnimationFrame(r));
      vistos.push(parseInt(sub.textContent, 10));
      destello = destello || sub.classList.contains('op-ticked');
    }
    return { vistos, destello };
  })()`);
  ok('el % corre hasta el nuevo, sin destello', !corre.destello && corre.vistos.some((n) => n > 42 && n < 50)
    && corre.vistos.every((n, i, a) => !i || n >= a[i - 1]), JSON.stringify(corre));
  await sleep(500);
  ok('y el número cambia en el lugar', (await js(`document.querySelector('.ub-upd__sub').textContent`)) === '50 %'
    && (await js(`document.querySelectorAll('.ub-upd').length`)) === 1);
  estado({ phase: 'ready' });
  const aLista = await muestras();
  ok('de bajando a lista tampoco', aLista.every(([t, h]) => Math.abs(t - upd.y) < 0.6 && Math.abs(h - upd.h) < 0.6), JSON.stringify({ upd, aLista }));
  await sleep(200);
  ok('lista: ofrece reiniciar', await js(`[...document.querySelectorAll('.ub-upd .op-btn')].some(b => b.textContent === 'Restart')`));
  await tap('.ub-upd [data-upd="close"]');
  await sleep(500);
  ok('la cruz la cierra', !(await js(`!!document.querySelector('.ub-upd')`)));
  estado({ phase: 'current' });
  await sleep(300);
  ok('«al día» sin pedirlo no aparece', !(await js(`!!document.querySelector('.ub-upd')`)));

  console.log('\n7. Las reglas de oro');
  const glifos = await js(`(() => {
    const malo = /[\\u2190-\\u21FF\\u2300-\\u23FF\\u25A0-\\u27BF\\u2B00-\\u2BFF\\uFE0F\\u{1F300}-\\u{1FAFF}]/u;
    const out = []; const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let n; while ((n = w.nextNode())) if (malo.test(n.nodeValue)) out.push(n.nodeValue.trim().slice(0, 40));
    return out;
  })()`);
  ok('cero emojis y glifos unicode en la UI', glifos.length === 0, JSON.stringify(glifos));
  ok('cero title= nativo', (await js(`document.querySelectorAll('[title]').length`)) === 0);
  /* Ningún botón de solo ícono con el SVG corrido o desbordando (el padding
     de fábrica de Chromium; ver «Un botón nuevo declara SU padding»). */
  const corridos = await js(`[...document.querySelectorAll('.op-iconbtn, .op-wincontrol')].map((b) => {
    const s = b.querySelector('svg'); if (!s) return null; const a = b.getBoundingClientRect(); const r = s.getBoundingClientRect();
    if (a.width < 2) return null;
    const dx = Math.abs((r.left + r.width / 2) - (a.left + a.width / 2)); const dy = Math.abs((r.top + r.height / 2) - (a.top + a.height / 2));
    return dx > .5 || dy > .5 ? b.id + ' ' + dx.toFixed(1) + ',' + dy.toFixed(1) : null; }).filter(Boolean)`);
  ok('los íconos de los botones están centrados', corridos.length === 0, JSON.stringify(corridos));

  /* ── Ningún anillo de foco se corta (el 9-bis de Onyx) ── */
  const AUDITAR_ANILLOS = `((scope) => {
  if (!document.getElementById('aud-notr')) document.head.insertAdjacentHTML('beforeend', '<style id="aud-notr">*,*::before{transition:none!important}</style>');
  // Cuánto sale el anillo REAL por fuera del elemento: se lo enfoca como con
  // teclado y se leen sus sombras de afuera y su outline.
  const extent = (el) => {
    el.focus({ focusVisible: true, preventScroll: true });
    const s = getComputedStyle(el);
    let m = 0;
    for (const part of s.boxShadow.split(/,(?![^(]*\\))/)) {
      if (part.includes('inset') || part.trim() === 'none') continue;
      const nums = part.replace(/rgba?\\([^)]*\\)|oklch\\([^)]*\\)/g, '').match(/-?[\\d.]+px/g) || [];
      const [x = 0, y = 0, blur = 0, spread = 0] = nums.map(parseFloat);
      if (blur > 0) continue;   // una sombra difusa (elevación, brillo) no es el anillo
      m = Math.max(m, spread + Math.max(Math.abs(x), Math.abs(y)));
    }
    if (s.outlineStyle !== 'none' && !/rgba\\(0, 0, 0, 0\\)/.test(s.outlineColor)) m = Math.max(m, parseFloat(s.outlineWidth) + parseFloat(s.outlineOffset));
    el.blur();
    return m;
  };
  const SEL = 'a[href],button:not([disabled]):not([tabindex="-1"]),input:not([disabled]):not([type=hidden]),select,textarea,[tabindex]:not([tabindex="-1"]),[contenteditable="true"]';
  const name = (el) => {
    const id = el.id ? '#' + el.id : '';
    const cls = [...el.classList].slice(0, 2).map((c) => '.' + c).join('');
    const txt = (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 24);
    return el.tagName.toLowerCase() + id + cls + (txt ? ' «' + txt + '»' : '');
  };
  const out = [];
  for (const el of scope.querySelectorAll(SEL)) {
    if (el.closest('[inert],[hidden],[aria-hidden="true"]')) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none') continue;
    el.scrollIntoView({ block: 'center', inline: 'center' });
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    const R = extent(el);
    if (R <= 0.5) continue;
    const boxes = [{ who: 'ventana', l: 0, t: 0, r: innerWidth, b: innerHeight }];
    for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
      const s = getComputedStyle(a);
      if (s.overflowX !== 'visible' || s.overflowY !== 'visible' || s.clipPath !== 'none' || /paint|strict|content/.test(s.contain)) {
        const ar = a.getBoundingClientRect();
        const l = ar.left + a.clientLeft; const t = ar.top + a.clientTop;
        boxes.push({ who: name(a), l, t, r: l + a.clientWidth, b: t + a.clientHeight });
      }
    }
    const e = 0.5;
    // ¿Roza el canto de una superficie (card, panel, modal)? Un fondo o una
    // sombra con radio: el anillo se pisa con su borde aunque nada lo recorte.
    for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
      const s = getComputedStyle(a);
      const surf = (s.backgroundColor !== 'rgba(0, 0, 0, 0)' || s.boxShadow !== 'none') && parseFloat(s.borderTopLeftRadius) > 0;
      if (!surf) continue;
      const ar = a.getBoundingClientRect();
      const g = [r.left - ar.left, r.top - ar.top, ar.right - r.right, ar.bottom - r.bottom];
      if (g.some((x) => x < -e)) continue;
      const lados = ['izq', 'arriba', 'der', 'abajo'].filter((_, i) => g[i] < R - e).map((n, i) => n);
      const det = g.map((x, i) => ['izq', 'arriba', 'der', 'abajo'][i] + ' ' + x.toFixed(1)).filter((_, i) => g[i] < R - e);
      if (det.length) { out.push(name(el) + '  roza ' + name(a) + '  [' + det.join(', ') + ']'); break; }
    }
    for (const bx of boxes) {
      const inside = r.left >= bx.l - e && r.top >= bx.t - e && r.right <= bx.r + e && r.bottom <= bx.b + e;
      if (!inside) break;   // el elemento mismo ya está recortado: no es culpa del anillo
      const lados = [];
      if (r.left - R < bx.l - e) lados.push('izq ' + (r.left - bx.l).toFixed(1));
      if (r.top - R < bx.t - e) lados.push('arriba ' + (r.top - bx.t).toFixed(1));
      if (r.right + R > bx.r + e) lados.push('der ' + (bx.r - r.right).toFixed(1));
      if (r.bottom + R > bx.b + e) lados.push('abajo ' + (bx.b - r.bottom).toFixed(1));
      if (lados.length) { out.push(name(el) + '  ← ' + bx.who + '  [' + lados.join(', ') + ']'); break; }
    }
  }
  document.querySelectorAll('.op-scroll, .op-main, [class*="scroll"]').forEach((s) => { s.scrollTop = 0; s.scrollLeft = 0; });
  // Las transiciones vuelven: sin esto quedaban apagadas para todo el resto
  // del humo, y el hover, el disabled y los anillos cambiaban de golpe (Fran
  // lo veía como botones que saltaban). Opal ya lo hacía.
  document.getElementById('aud-notr')?.remove();
  return out;
})(document)`;
  win.focus();
  win.webContents.focus();
  await sleep(150);
  ok('la ventana tiene el foco (si no, no hay anillos que medir)', await js('document.hasFocus()'));
  await request('POST', '/drop', PNG);
  await sleep(900);

  // Antes de la auditoría de anillos, que apaga las transiciones para medir.
  console.log('\n7-bis. Notepad');
  await tap('.op-navitem[data-view="notepad"]');
  await sleep(700);
  const b0 = await js(`(() => {
    const ta = document.getElementById('note'), r = ta.getBoundingClientRect();
    const titulo = document.querySelector('#view .op-viewhead__title').getBoundingClientRect();
    const hoja = document.getElementById('view').getBoundingClientRect();
    const foot = document.querySelector('.ub-note__foot').getBoundingClientRect();
    return { focus: document.activeElement === ta, h: r.height, left: r.left - hoja.left, seg: titulo.left - hoja.left, right: hoja.right - r.right,
      footBottom: hoja.bottom - foot.bottom, copyOff: document.getElementById('note-copy').disabled,
      sizeHidden: !document.getElementById('thumb-size'), nukeHidden: !document.getElementById('btn-nuke'),
      folderTip: document.getElementById('btn-folder').dataset.tip,
      info: document.getElementById('note-info').textContent };
  })()`);
  ok('el campo tiene el foco al entrar', b0.focus);
  ok('el campo llena la vista (alto > 400 px)', b0.h > 400, `alto ${b0.h}`);
  ok('arranca en la misma columna que su título', Math.abs(b0.left - b0.seg) < 1, `${b0.left} vs ${b0.seg}`);
  ok('la sangría derecha es la misma que la izquierda', Math.abs(b0.right - b0.left) < 1, `${b0.right} vs ${b0.left}`);
  ok('el pie queda dentro de la hoja', b0.footBottom >= 8, `${b0.footBottom} px`);
  ok('vacío: Copiar todo apagado y dice que lo ven el celu y CC', b0.copyOff && /syncs with your phone/.test(b0.info), b0.info);
  ok('sin miniaturas ni purga', b0.sizeHidden && b0.nukeHidden);
  ok('la carpeta queda, para mostrar el .txt', /notepad\.txt/.test(b0.folderTip), b0.folderTip);
  const fondo = () => js(`getComputedStyle(document.getElementById('note')).backgroundColor`);
  const conFoco = await fondo();
  await js(`document.getElementById('note').blur()`);
  await sleep(400);
  const sinFoco = await fondo();
  ok('el fondo es el mismo con foco y sin foco', conFoco === sinFoco, `${conFoco} vs ${sinFoco}`);
  await js(`document.getElementById('note').focus()`);

  const TXT = 'git push origin main\nhttps://ejemplo.com/ñandú';
  await js(`(() => { const ta = document.getElementById('note'); ta.value = ${JSON.stringify(TXT)};
    ta.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await sleep(450);
  const info = await js(`document.getElementById('note-info').textContent`);
  ok('cuenta caracteres y líneas', /2 lines/.test(info), info);
  // Una tecla más: el conteo cambia en su lugar, sin destello.
  await js(`(() => { const ta = document.getElementById('note'); ta.value += '!';
    ta.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await sleep(60);
  const tecla = await js(`(() => { const el = document.getElementById('note-info');
    return { ticked: el.classList.contains('op-ticked'), info: el.textContent }; })()`);
  ok('el conteo cambia sin destellar', !tecla.ticked && /2 lines/.test(tecla.info), JSON.stringify(tecla));
  await js(`(() => { const ta = document.getElementById('note'); ta.value = ${JSON.stringify(TXT)};
    ta.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await sleep(450);

  // El cursor de bloque: de luz con aureola, parado sobre la letra que tapa.
  const cursorEn = async (a, b = a) => {
    await js(`document.getElementById('note').setSelectionRange(${a}, ${b})`);
    await sleep(120);
    return js(`(() => { const ta = document.getElementById('note'), c = document.querySelector('.ub-cursor');
      const r = c.getBoundingClientRect(), t = ta.getBoundingClientRect(), antes = getComputedStyle(c, '::before');
      return { caret: getComputedStyle(ta).caretColor, x: r.left - t.left, y: r.top - t.top, w: r.width,
        letra: c.textContent, oculto: c.classList.contains('is-oculto'), quieto: c.classList.contains('is-quieto'),
        late: c.classList.contains('is-latiendo'), sombra: antes.boxShadow, fondo: antes.backgroundColor,
        pad: parseFloat(getComputedStyle(ta).paddingLeft), lh: parseFloat(getComputedStyle(ta).lineHeight) }; })()`);
  };
  const c0 = await cursorEn(0);
  ok('el cursor nativo es transparente', /rgba\(0, 0, 0, 0\)|transparent/.test(c0.caret), c0.caret);
  ok('el bloque arranca sobre la primera letra', c0.letra === 'g' && !c0.oculto && Math.abs(c0.x - c0.pad) < 1, JSON.stringify(c0));
  ok('parpadea con foco', c0.late && !c0.quieto, JSON.stringify(c0));
  ok('es de luz y con aureola', /240, 243, 247/.test(c0.fondo) && /240, 243, 247.*7px|7px.*240, 243, 247/.test(c0.sombra), `${c0.fondo} · ${c0.sombra}`);
  const c4 = await cursorEn(4);
  ok('cuatro letras más allá, cuatro anchos más allá', c4.letra === 'p' && Math.abs(c4.x - (c0.x + 4 * c0.w)) < 1.5, `${c4.x} vs ${c0.x + 4 * c0.w}`);
  const c21 = await cursorEn(21);
  ok('en el segundo renglón baja un renglón', c21.letra === 'h' && Math.abs(c21.y - c0.y - c0.lh) < 1 && Math.abs(c21.x - c0.x) < 1, JSON.stringify(c21));
  const cFin = await cursorEn(TXT.length);
  ok('al final no tapa ninguna letra', cFin.letra === '' && !cFin.oculto, JSON.stringify(cFin));
  const cSel = await cursorEn(0, 5);
  ok('con una selección el bloque se esconde', cSel.oculto);
  await js(`document.getElementById('note').blur()`);
  await sleep(120);
  const cBlur = await js(`document.querySelector('.ub-cursor').className`);
  ok('sin foco queda quieto', /is-quieto/.test(cBlur), cBlur);
  await js(`(() => { const ta = document.getElementById('note'); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); })()`);

  // Los números de línea: uno por renglón escrito, a la altura de su renglón.
  const numeros = async (texto, pos) => {
    if (texto !== undefined) {
      await js(`(() => { const ta = document.getElementById('note'); ta.value = ${JSON.stringify(texto)};
        ta.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    }
    if (pos !== undefined) await js(`document.getElementById('note').setSelectionRange(${pos}, ${pos})`);
    await sleep(150);
    return js(`(() => { const ta = document.getElementById('note'), t = ta.getBoundingClientRect();
      const ns = [...document.querySelectorAll('.ub-lineas__n')];
      const col = document.querySelector('.ub-lineas').getBoundingClientRect();
      return { n: ns.map((e) => e.textContent), y: ns.map((e) => e.getBoundingClientRect().top - t.top),
        actual: ns.findIndex((e) => e.classList.contains('is-actual')), colDer: col.right - t.left,
        pad: parseFloat(getComputedStyle(ta).paddingLeft), lh: parseFloat(getComputedStyle(ta).lineHeight) }; })()`);
  };
  const n0 = await numeros(undefined, 21);
  ok('un número por renglón', n0.n.join() === '1,2', n0.n.join());
  ok('cada número a la altura de su renglón', Math.abs(n0.y[0] - c0.y) < 1 && Math.abs(n0.y[1] - c21.y) < 1, `${n0.y} vs ${c0.y},${c21.y}`);
  ok('el del renglón del cursor se marca', n0.actual === 1, String(n0.actual));
  ok('la columna no pisa el texto', n0.colDer < n0.pad, `${n0.colDer} vs ${n0.pad}`);
  const largo = 'corto\n' + 'palabra '.repeat(120) + '\nfin';
  const n1 = await numeros(largo, 0);
  ok('un renglón que se parte lleva un solo número', n1.n.join() === '1,2,3' && n1.y[2] - n1.y[1] >= 2 * n1.lh - 1, JSON.stringify(n1.y));
  ok('el actual sigue al cursor', n1.actual === 0, String(n1.actual));
  const n2 = await numeros(Array.from({ length: 120 }, (_, i) => `l${i}`).join('\n'), 0);
  // Desde oct 2026 la columna nace con lugar para tres dígitos: al pasar los
  // 99 renglones el texto no se corre (antes saltaba 1ch a la derecha).
  ok('con 100 renglones o más, la columna no cambia y el texto no se corre', n2.n.length === 120 && n2.pad === n0.pad && n2.colDer < n2.pad, `${n2.pad} vs ${n0.pad}`);
  await js(`document.getElementById('note').scrollTop = 200`);
  await sleep(100);
  const n3 = await numeros();
  ok('los números acompañan el scroll', Math.abs((n2.y[0] - n3.y[0]) - 200) < 1, `${n2.y[0]} → ${n3.y[0]}`);
  await numeros(TXT, TXT.length);

  await tap('#note-copy');
  await sleep(250);
  ok('Copiar todo manda el texto entero', global.__umbralCopiado === TXT, JSON.stringify(global.__umbralCopiado));

  await tap('.op-navitem[data-view="celu"]');
  await sleep(600);
  await tap('.op-navitem[data-view="notepad"]');
  await sleep(600);
  ok('el texto sobrevive a cambiar de vista', (await js(`document.getElementById('note').value`)) === TXT);

  await tap('#note-clear');
  await sleep(70);
  const medio = await js(`(() => { const ta = document.getElementById('note');
    return { limpiando: ta.classList.contains('is-limpiando'), alfa: getComputedStyle(ta).color }; })()`);
  ok('al limpiar, el texto se funde (a mitad de camino no es ni opaco ni invisible)',
    medio.limpiando && /\/ 0\.\d|, 0\.\d+\)/.test(medio.alfa), medio.alfa);
  await sleep(700);   // con la máquina cargada, el temporizador de 180 ms llega tarde
  ok('Limpiar deja el campo vacío', (await js(`document.getElementById('note').value`)) === '');
  ok('el toast trae Deshacer', await tap('.op-toast__action'));
  await sleep(300);
  ok('Deshacer devuelve el texto', (await js(`document.getElementById('note').value`)) === TXT);

  // La letra: Ctrl + / Ctrl - / Ctrl 0, sin tocar el zoom de la ventana.
  const ctrl = (keyCode) => {
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers: ['control'] });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers: ['control'] });
  };
  const letra = () => js(`(() => { const ta = document.getElementById('note');
    return { fs: getComputedStyle(ta).fontSize, info: document.getElementById('note-info').textContent }; })()`);
  ok('la letra arranca en 12 px', (await letra()).fs === '12px', (await letra()).fs);
  ctrl('Plus'); ctrl('Plus'); ctrl('Plus');
  await sleep(400);
  const l1 = await letra();
  ok('Ctrl + agranda de a un píxel', l1.fs === '15px', l1.fs);
  ok('y abajo dice el tamaño', /Font size 15 px/.test(l1.info), l1.info);
  ok('la ventana no se hizo zoom', win.webContents.getZoomLevel() === 0, String(win.webContents.getZoomLevel()));
  ctrl('-');
  await sleep(500);
  ok('Ctrl - achica', (await letra()).fs === '14px', (await letra()).fs);
  let guardada = null;
  for (let i = 0; i < 20 && guardada !== 14; i++) { await sleep(100); guardada = (await js(`window.opal.settings.get()`)).notepadLetra; }
  ok('queda guardada para la próxima', guardada === 14, String(guardada));
  await sleep(1800);
  ok('después vuelve el conteo', /2 lines/.test((await letra()).info), (await letra()).info);
  ctrl('0');
  await sleep(400);
  ok('Ctrl 0 vuelve a 12 px', (await letra()).fs === '12px', (await letra()).fs);
  ok('la ventana sigue sin zoom', win.webContents.getZoomLevel() === 0, String(win.webContents.getZoomLevel()));

  // Ctrl+K corta el renglón, como en nano; seguidos se juntan, y Ctrl+Z lo deshace.
  const valor = () => js(`document.getElementById('note').value`);
  await js(`(() => { const ta = document.getElementById('note'); ta.focus(); ta.value = 'uno\\ndos\\ntres';
    ta.dispatchEvent(new Event('input', { bubbles: true })); ta.setSelectionRange(5, 5); })()`);
  await sleep(100);
  ctrl('K');
  await sleep(150);
  ok('Ctrl+K saca el renglón del cursor', (await valor()) === 'uno\ntres', JSON.stringify(await valor()));
  ok('y lo deja en el portapapeles', global.__umbralCopiado === 'dos\n', JSON.stringify(global.__umbralCopiado));
  ctrl('K');
  await sleep(150);
  ok('el último renglón se lleva el salto de antes', (await valor()) === 'uno', JSON.stringify(await valor()));
  ok('dos Ctrl+K seguidos se juntan', global.__umbralCopiado === 'dos\ntres\n', JSON.stringify(global.__umbralCopiado));
  ok('abajo dice cuántas', /2 lines cut/.test(await js(`document.getElementById('note-info').textContent`)));
  ctrl('Z');
  await sleep(150);
  ok('Ctrl+Z la devuelve', (await valor()) === 'uno\ntres', JSON.stringify(await valor()));
  await js(`(() => { const ta = document.getElementById('note'); ta.setSelectionRange(1, 6); })()`);
  ctrl('K');
  await sleep(150);
  ok('con una selección corta todos los renglones que toca', (await valor()) === '' && global.__umbralCopiado === 'uno\ntres\n', JSON.stringify(global.__umbralCopiado));
  // Ctrl+F: busca sin mayúsculas ni tildes, marca la actual, Enter sigue y Esc la deja seleccionada.
  const BUSCA = 'Canción uno\nla cancion dos\notra CANCIÓN\n' + Array.from({ length: 80 }, (_, i) => `relleno ${i}`).join('\n') + '\nla última canción';
  await js(`(() => { const ta = document.getElementById('note'); ta.focus(); ta.value = ${JSON.stringify(BUSCA)};
    ta.dispatchEvent(new Event('input', { bubbles: true })); ta.setSelectionRange(0, 0); ta.scrollTop = 0; })()`);
  await sleep(150);
  ctrl('F');
  await sleep(300);
  const pulsar = (keyCode, modifiers = []) => {
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
  };
  const buscando = () => js(`(() => { const b = document.querySelector('.ub-buscar:not([data-state="closing"])');
    const tira = document.querySelector('.ub-hallazgos__tira:not([data-state="closing"])');
    const ms = tira ? [...tira.querySelectorAll('.ub-hallazgo')] : [];
    const act = ms.find((m) => m.classList.contains('is-actual'));
    const ta = document.getElementById('note');
    return { abierta: !!b, foco: document.activeElement?.className || '',
      n: b ? [...b.querySelectorAll('.ub-buscar__n > :not(.op-swap-out)')].map((e) => e.textContent).join('') || b.querySelector('.ub-buscar__n').textContent : '',
      marcas: ms.map((m) => m.textContent), actual: ms.indexOf(act), scroll: ta.scrollTop,
      actualY: act ? act.getBoundingClientRect().top - ta.getBoundingClientRect().top : null, alto: ta.clientHeight,
      tinta: act ? getComputedStyle(act).backgroundColor : '' }; })()`);
  const escribir = async (texto) => {
    await js(`(() => { const i = document.querySelector('.ub-buscar__q'); i.value = ${JSON.stringify(texto)};
      i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(450);
  };
  let f = await buscando();
  ok('Ctrl+F abre la barra con el foco adentro', f.abierta && /ub-buscar__q/.test(f.foco), JSON.stringify(f));
  await escribir('cancion');
  f = await buscando();
  ok('encuentra sin mayúsculas ni tildes', f.marcas.join('|') === 'Canción|cancion|CANCIÓN|canción', f.marcas.join('|'));
  ok('la actual es la primera desde el cursor', f.actual === 0 && f.n === '1 of 4', `${f.actual} · ${f.n}`);
  ok('la actual va en luz entera', /240, 243, 247/.test(f.tinta) && !/, 0\.\d/.test(f.tinta), f.tinta);
  // La marca cae sobre su palabra: la segunda («cancion» de «la cancion») empieza 3 letras adentro del renglón 2.
  const geo = await js(`(() => { const ta = document.getElementById('note'), t = ta.getBoundingClientRect(), cs = getComputedStyle(ta);
    const ms = [...document.querySelectorAll('.ub-hallazgos__tira:not([data-state]) .ub-hallazgo')].map((m) => m.getBoundingClientRect());
    return { x0: ms[0].left - t.left, x1: ms[1].left - t.left, y0: ms[0].top - t.top, y1: ms[1].top - t.top,
      pad: parseFloat(cs.paddingLeft), lh: parseFloat(cs.lineHeight), w: ms[0].width / 7 }; })()`);
  ok('cada marca cae sobre su palabra', Math.abs(geo.x0 - geo.pad) < 1 && Math.abs(geo.x1 - (geo.pad + 3 * geo.w)) < 1.5
    && Math.abs(geo.y1 - geo.y0 - geo.lh) < 1, JSON.stringify(geo));
  pulsar('Enter');
  await sleep(200);
  f = await buscando();
  ok('Enter va a la siguiente', f.actual === 1 && f.n === '2 of 4', `${f.actual} · ${f.n}`);
  pulsar('Enter', ['shift']);
  pulsar('Enter', ['shift']);
  await sleep(700);
  f = await buscando();
  ok('Shift+Enter vuelve, y de la primera da la vuelta a la última', f.actual === 3 && f.n === '4 of 4', `${f.actual} · ${f.n}`);
  ok('y el campo se corre para que se vea', f.scroll > 0 && f.actualY >= 0 && f.actualY < f.alto, JSON.stringify(f));
  pulsar('F3');
  await sleep(700);
  f = await buscando();
  ok('F3 sigue buscando', f.actual === 0, String(f.actual));
  await escribir('canciónx');
  f = await buscando();
  ok('sin nada: «Sin resultados» y las flechas apagadas', f.marcas.length === 0 && f.n === 'No results'
    && (await js(`[...document.querySelectorAll('.ub-buscar [data-ir]')].every((b) => b.disabled)`)), f.n);
  await escribir('dos');
  f = await buscando();
  ok('una sola', f.marcas.join() === 'dos' && f.n === '1 of 1', `${f.marcas} · ${f.n}`);
  const cortesB = await js(AUDITAR_ANILLOS);
  ok('ningún anillo de la barra se corta', cortesB.length === 0, '\n      ' + cortesB.join('\n      '));
  await js(`document.querySelector('.ub-buscar__q').focus()`);
  pulsar('Escape');
  await sleep(400);
  const cerrada = await js(`(() => { const ta = document.getElementById('note');
    return { barra: !!document.querySelector('.ub-buscar'), marcas: document.querySelectorAll('.ub-hallazgo').length,
      foco: document.activeElement === ta, sel: ta.value.slice(ta.selectionStart, ta.selectionEnd) }; })()`);
  ok('Esc cierra la barra y se lleva las marcas', !cerrada.barra && cerrada.marcas === 0, JSON.stringify(cerrada));
  ok('y deja seleccionada la que estaba marcada', cerrada.foco && cerrada.sel === 'dos', JSON.stringify(cerrada));
  ctrl('F');
  await sleep(300);
  ok('al abrir de nuevo, busca lo seleccionado', (await js(`document.querySelector('.ub-buscar__q').value`)) === 'dos');
  // Con la barra abierta, lo que se escribe en el campo mueve las marcas.
  await js(`(() => { const ta = document.getElementById('note'); ta.value = 'dos ' + ta.value;
    ta.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await sleep(200);
  ok('lo escrito en el campo se busca en vivo', (await buscando()).marcas.length === 2);
  await tap('[data-cerrar]');
  await sleep(400);
  ok('la cruz también cierra', !(await js(`!!document.querySelector('.ub-buscar')`)));

  await js(`(() => { const ta = document.getElementById('note'); ta.value = ${JSON.stringify(TXT)};
    ta.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await sleep(1800);   // que se vaya el aviso del Ctrl+K

  // El .txt y el celu: lo de acá llega al disco y al servidor; lo del celu, al campo.
  const TXTF = path.join(DIR, 'notepad.txt');
  let enDisco = '';
  for (let i = 0; i < 30 && enDisco !== TXT; i++) { await sleep(100); try { enDisco = fs.readFileSync(TXTF, 'utf8'); } catch { /* todavía no */ } }
  ok('lo escrito queda en notepad.txt', enDisco === TXT, JSON.stringify(enDisco));
  const g = JSON.parse((await request('GET', '/notepad')).body.toString('utf8'));
  ok('el celu lo lee por GET /notepad', g.text === TXT, JSON.stringify(g));
  await js(`(() => { const ta = document.getElementById('note'); ta.focus(); ta.setSelectionRange(3, 3); })()`);
  const DEL_CELU = 'ok ' + TXT;
  const put = await request('PUT', '/notepad', Buffer.from(JSON.stringify({ text: DEL_CELU, base: g.hash })), { type: 'application/json' });
  ok('PUT del celu con la versión actual: 200', put.status === 200, String(put.status));
  await sleep(250);
  const r1 = await js(`(() => { const ta = document.getElementById('note');
    return { v: ta.value, sel: ta.selectionStart, remoto: ta.classList.contains('is-remoto'), info: document.getElementById('note-info').textContent }; })()`);
  ok('lo del celu entra en el campo sin tocar nada', r1.v === DEL_CELU, JSON.stringify(r1.v));
  ok('el cursor se corre con el texto que se agregó antes', r1.sel === 6, `cursor en ${r1.sel}`);
  ok('el canto avisa que vino de afuera', r1.remoto);
  ok('y abajo dice desde dónde', /on your phone/.test(r1.info), r1.info);
  const vieja = await request('PUT', '/notepad', Buffer.from(JSON.stringify({ text: 'pisado', base: g.hash })), { type: 'application/json' });
  ok('PUT con una versión vieja: 409 y no pisa', vieja.status === 409 && (await js(`document.getElementById('note').value`)) === DEL_CELU, String(vieja.status));

  // CC escribe con el mod: el .txt y, al lado, la marca con su hash. Antes,
  // que termine de guardarse lo del celu (400 ms): un guardado pendiente
  // escribe encima, y el mod lo detecta (ver S:\tools\Notepad).
  await sleep(700);
  const { hashOf, CC_MARK } = require(path.join(ROOT, 'notepad.js'));
  const DE_CC = 'nota de CC\n' + DEL_CELU;
  fs.writeFileSync(path.join(DIR, CC_MARK), hashOf(DE_CC));
  fs.writeFileSync(TXTF, DE_CC);
  let rcc = null;
  for (let i = 0; i < 40 && rcc?.v !== DE_CC; i++) {
    await sleep(100);
    rcc = await js(`(() => ({ v: document.getElementById('note').value, info: document.getElementById('note-info').textContent }))()`);
  }
  ok('lo que escribe CC entra en el campo', rcc?.v === DE_CC, JSON.stringify(rcc));
  ok('y abajo dice que fue CC', /by Claude Code/.test(rcc?.info), rcc?.info);

  for (const v of ['recibidas', 'celu', 'notepad', 'pc', 'chat']) {
    await tap(`.op-navitem[data-view="${v}"]`);
    await sleep(700);
    const cortes = await js(AUDITAR_ANILLOS);
    ok(`${v}: ningún anillo de foco se corta ni roza un canto`, cortes.length === 0, '\n      ' + cortes.join('\n      '));
  }

  // Ctrl 1 a 5: cada vista, también con el foco adentro del Notepad.
  for (const [tecla, v] of [['1', 'recibidas'], ['2', 'celu'], ['3', 'notepad'], ['4', 'pc'], ['5', 'chat'], ['2', 'celu'], ['1', 'recibidas']]) {
    ctrl(tecla);
    await sleep(600);
    const vista = await js(`document.querySelector('.op-navitem.is-active')?.dataset.view`);
    ok(`Ctrl ${tecla} va a ${v}`, vista === v, String(vista));
  }
  ctrl('6');
  await sleep(300);
  ok('Ctrl 6 no hace nada', (await js(`document.querySelector('.op-navitem.is-active')?.dataset.view`)) === 'recibidas');

  // /notepad del mod corre `Umbral.exe --notepad`: la ventana va al Notepad.
  app.emit('second-instance', {}, ['umbral.exe', '--notepad']);
  await sleep(700);
  ok('--notepad abre la vista del Notepad', (await js(`document.querySelector('.op-navitem.is-active')?.dataset.view`)) === 'notepad');

  /* Casillas fijas (oct 2026): la carpeta está en el mismo píxel en las tres
     vistas, y lo que Recibidas y Para el celu comparten (el tamaño y la purga)
     también. Antes la carpeta cambiaba de punta al ir y volver del Notepad. */
  const casillas = {};
  for (const v of ['pc', 'recibidas', 'celu', 'notepad']) {
    await tap(`.op-navitem[data-view="${v}"]`);
    await sleep(700);
    casillas[v] = await js(`(() => { const r = (id) => { const e = document.getElementById(id); if (!e) return null; const b = e.getBoundingClientRect(); return [Math.round(b.left * 10) / 10, Math.round(b.top * 10) / 10]; };
      return { carpeta: r('btn-folder'), tamano: r('thumb-size'), purga: r('btn-nuke') }; })()`);
  }
  const igual = (a, b) => a && b && a[0] === b[0] && a[1] === b[1];
  ok('la carpeta queda en el mismo lugar en las cuatro vistas',
    igual(casillas.pc.carpeta, casillas.celu.carpeta) && igual(casillas.recibidas.carpeta, casillas.celu.carpeta) && igual(casillas.celu.carpeta, casillas.notepad.carpeta), JSON.stringify(casillas));
  ok('el tamaño y la purga, en el mismo lugar en Recibidas y Para el celu',
    igual(casillas.recibidas.tamano, casillas.celu.tamano) && igual(casillas.recibidas.purga, casillas.celu.purga), JSON.stringify(casillas));
  ok('…con el foco en el campo', await js(`document.activeElement?.id === 'note'`));

  console.log('\n7-ter. La otra PC (1.1)');
  /* Una segunda Umbral de verdad (servidor y enlace) en el mismo proceso. */
  const { createUmbralServer, cleanName } = require(path.join(ROOT, 'server.js'));
  const { createEnlace } = require(path.join(ROOT, 'enlace.js'));
  const { createPairing } = require(path.join(ROOT, 'pairing.js'));
  const { createChat } = require(path.join(ROOT, 'chat.js'));
  const foto = async (n) => { if (process.env.UMBRAL_FOTOS) fs.writeFileSync(path.join(process.env.UMBRAL_FOTOS, `${n}.png`), (await win.webContents.capturePage()).toPNG()); };
  const vistaPc = () => js(`document.getElementById('view').innerText`);
  const DIR2 = path.join(DIR, 'otra');
  fs.mkdirSync(path.join(DIR2, 'inbox'), { recursive: true });
  let puerto2 = 0; let datos2 = null;
  const chat2 = await createChat({ load: async () => null, save: async () => {}, reintento: 400, respiro: 200 });
  const enlace2 = await createEnlace({ load: async () => null, save: async (d) => { datos2 = d; }, inboxDir: path.join(DIR2, 'inbox'),
    llegandoDir: path.join(DIR2, 'llegando'), port: () => puerto2, cleanName, nombre: 'LAPTOP', ips: () => ['127.0.0.1'],
    buscarEn: () => [{ host: '127.0.0.1', port: PORT }], chat: chat2 });
  const abrir2 = async () => createUmbralServer({ inboxDir: path.join(DIR2, 'inbox'), basePort: 4777, enlace: enlace2,
    pairing: await createPairing({ load: async () => null, save: async () => {} }) });
  let dos = await abrir2();
  puerto2 = dos.port;
  chat2.conectar(enlace2);
  global.__umbralVecinos = [{ host: '127.0.0.1', port: puerto2 }];

  await tap('.op-navitem[data-view="pc"]');
  await sleep(700);
  ok('sin vincular, la vista dice cómo', /Link your other PC/.test(await vistaPc()));
  ok('y agregar está apagado y dice por qué', await js(`(() => { const b = document.getElementById('btn-pc-add'); return b.disabled && /link your other PC first/.test(b.dataset.tip); })()`));
  await foto('1-vincular');
  await tap('[data-pc="enter"]');
  await sleep(400);
  ok('el campo del código toma el foco', await js(`document.activeElement?.id === 'pc-input'`));
  const ponerCodigo = (c) => js(`(() => { const i = document.getElementById('pc-input'); i.value = ${JSON.stringify(c)}; document.getElementById('pc-go').click(); })()`);
  await ponerCodigo('123456');
  await sleep(900);
  ok('si nadie muestra código, lo dice', /No PC showing a code/.test(await vistaPc()), await vistaPc());
  await foto('2-codigo-error');
  ok('el cartel cae adentro de la ventana', dentro(await rect('#pc-form')), JSON.stringify(await rect('#pc-form')));
  await tap('#pc-form [data-pc="back"]');
  await sleep(300);
  await tap('[data-pc="show"]');
  await sleep(500);
  const codPc = (await js(`document.getElementById('pc-code').textContent`)).replace(/\D/g, '');
  ok('muestra un código de 6 dígitos con su vencimiento', /^\d{6}$/.test(codPc) && /Expires in/.test(await js(`document.getElementById('pc-left').textContent`)));
  await foto('3-codigo');
  await tap('.op-navitem[data-view="celu"]');
  await sleep(600);
  ok('al irse de la vista el código deja de servir', (await enlace2.vincular(codPc).then(() => 'ok', (e) => e.code)) === 'not-found' && !datos2);
  await tap('.op-navitem[data-view="pc"]');
  await sleep(700);
  await tap('[data-pc="enter"]');
  await sleep(300);
  await ponerCodigo(enlace2.mostrarCodigo().code);
  await sleep(1500);
  ok('con el código quedan vinculadas y la vista cambia', /LAPTOP/.test(await vistaPc()) && /Connected/.test(await vistaPc()) && !!datos2, await vistaPc());
  ok('las llaves van a su propio archivo y la del celu no cambió', fs.existsSync(path.join(DIR, 'enlace.json')) && (await request('GET', '/out')).status === 200);
  await foto('4-vinculada');

  const enCelu = async () => JSON.parse((await request('GET', '/out')).body).items.length;
  const antesCelu = await enCelu();
  const paraPc = path.join(DIR, 'apunte ñ.pdf');
  fs.writeFileSync(paraPc, 'hola laptop');
  app.emit('second-instance', {}, ['umbral.exe', '--pc', paraPc]);   // «Enviar a → Umbral (other PC)»
  await sleep(1500);
  ok('--pc manda el archivo', fs.existsSync(path.join(DIR2, 'inbox', 'apunte ñ.pdf')) && /Sent at/.test(await vistaPc()), await vistaPc());
  ok('y en la bandeja del celu no aparece', (await enCelu()) === antesCelu);

  const velo = async (v) => {
    await tap(`.op-navitem[data-view="${v}"]`);
    await sleep(600);
    const t = await js(`(() => { const dt = new DataTransfer(); dt.items.add(new File(['x'], 'x.txt'));
      document.body.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt }));
      const t = document.querySelector('.ub-veil__title')?.textContent;
      document.body.dispatchEvent(new DragEvent('dragleave', { bubbles: true, cancelable: true, dataTransfer: dt })); return t; })()`);
    await sleep(600);
    return [t, await js(`document.querySelector('.op-navitem.is-active').dataset.view`)].join(' | ');
  };
  const vPc = await velo('pc');
  ok('arrastrar con la otra PC a la vista va a ella', vPc === 'Drop to send to LAPTOP | pc', vPc);
  const vCelu = await velo('recibidas');
  ok('arrastrar desde Recibidas sigue yendo al celu', vCelu === 'Drop to send to your phone | celu', vCelu);

  const deAlla = path.join(DIR2, 'de allá.txt');
  fs.writeFileSync(deAlla, 'hola');
  enlace2.agregar([{ name: 'de allá.txt', size: 4, src: deAlla }]);
  await tap('.op-navitem[data-view="recibidas"]');
  await sleep(1300);
  ok('lo que manda ella entra en Recibidas', await js(`[...document.querySelectorAll('#grid .ub-file__name')].some((n) => n.textContent === 'de allá.txt')`));
  ok('y el aviso dice de quién', await js(`[...document.querySelectorAll('.op-toast')].some((t) => /received from LAPTOP/.test(t.textContent))`));

  await new Promise((r2) => { dos.server.close(r2); dos.server.closeAllConnections(); });
  const pesado = path.join(DIR, 'pesado.bin');
  fs.writeFileSync(pesado, Buffer.alloc(1024));
  app.emit('second-instance', {}, ['umbral.exe', '--pc', pesado]);
  for (let i = 0; i < 60 && !/isn't reachable/.test(await vistaPc()); i++) await sleep(150);
  await sleep(400);
  ok('apagada: el envío falla, lo dice y deja reintentar', /isn't reachable/.test(await vistaPc()) && /Not reachable right now/.test(await vistaPc()) && await js(`!!document.querySelector('[data-envio="retry"]')`), await vistaPc());
  ok('la pista de anillos sigue sana con la lista', (await js(AUDITAR_ANILLOS)).length === 0, JSON.stringify(await js(AUDITAR_ANILLOS)));
  await foto('5-lista');
  dos = await abrir2();
  await tap('[data-envio="retry"]');
  for (let i = 0; i < 40 && !fs.existsSync(path.join(DIR2, 'inbox', 'pesado.bin')); i++) await sleep(150);
  await sleep(700);
  ok('vuelve, y Retry lo manda', fs.existsSync(path.join(DIR2, 'inbox', 'pesado.bin')) && /Connected/.test(await vistaPc()), await vistaPc());
  const grande = path.join(DIR, 'video largo.mp4');
  fs.writeFileSync(grande, Buffer.alloc(700 << 20));
  app.emit('second-instance', {}, ['umbral.exe', '--pc', grande]);
  let visto = null;
  for (let i = 0; i < 100 && !visto; i++) {
    visto = await js(`(() => { const e = document.querySelector('.ub-envio[data-estado="sending"]'); const t = e?.querySelector('.ub-envio__sub').textContent || '';
      return / of /.test(t) && parseFloat(e.querySelector('.op-meter__fill').style.getPropertyValue('--op-pct')) > 5 ? { t, n: document.getElementById('n-pc').textContent } : null; })()`);
    if (!visto) await sleep(20);
  }
  await foto('6-mandando');
  ok('un archivo pesado muestra su avance y el rail lo cuenta', !!visto && visto.n === '1', JSON.stringify(visto));
  for (let i = 0; i < 200 && await js(`!!document.querySelector('.ub-envio[data-estado="sending"]')`); i++) await sleep(100);
  await sleep(500);
  ok('y llega entero', fs.statSync(path.join(DIR2, 'inbox', 'video largo.mp4'), { throwIfNoEntry: false })?.size === 700 << 20);
  await tap('#btn-pc-sweep');
  await sleep(900);
  ok('limpiar vacía la lista', /Nothing sent yet/.test(await vistaPc()));

  console.log('\n7-quater. El Chat (1.2)');
  const espera = async (fn, n = 60) => { for (let i = 0; i < n; i++) { if (await fn()) return true; await sleep(100); } return false; };
  const textos2 = () => chat2.get().messages.map((m) => m.text);
  const globos = () => js(`[...document.querySelectorAll('#chat-lista > .ub-msg:not([data-state=closing]) .ub-msg__text')].map((n) => n.textContent)`);
  const alFondo = () => js(`(() => { const s = document.getElementById('chat-scroll'); return s.scrollHeight - s.scrollTop - s.clientHeight < 3; })()`);
  const redactar = async (t) => { await js(`(() => { const i = document.getElementById('composer-input'); i.value = ${JSON.stringify(t)}; i.dispatchEvent(new Event('input')); i.focus(); })()`); };
  ok('fuera del chat el compositor está plegado y sin foco', await js(`document.getElementById('composer').inert && document.querySelector('.op-composer__in').offsetHeight < 2`));

  await chat2.mandar('acordate del cable');
  ok('llega estando en otra vista: el rail lo cuenta', await espera(() => js(`document.getElementById('n-chat').textContent === '1'`)));
  ok('y avisa, con el nombre de la otra', (await espera(() => global.__umbralAvisos?.length || js(`/Message from LAPTOP/.test(document.getElementById('op-layer').textContent)`))));
  win.webContents.focus(); win.focus();
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: '5', modifiers: ['control'] });
  await sleep(900);
  ok('Ctrl+5 va al Chat', /Messages with LAPTOP/.test(await vistaPc()) && (await globos()).join() === 'acordate del cable', await vistaPc());
  ok('el compositor se desplegó, adentro de la ventana, y tiene el foco', dentro(await rect('.op-composer__box')) && await js(`document.activeElement.id === 'composer-input'`), JSON.stringify(await rect('.op-composer__box')));
  await js(`document.hasFocus = () => true; window.dispatchEvent(new Event('focus'))`);
  ok('al verlo queda leído', await espera(() => js(`document.getElementById('n-chat').textContent === ''`)));

  await redactar('mirá https://example.com/a_(b)?x=1&y=2. <b>ojo</b>');
  key('Return');
  ok('Enter manda', await espera(() => textos2().length === 2) && textos2()[1].startsWith('mirá https'), textos2().join('|'));
  ok('y vacía el campo', await js(`document.getElementById('composer-input').value === ''`));
  ok('el HTML se ve como texto', (await globos())[1] === 'mirá https://example.com/a_(b)?x=1&y=2. <b>ojo</b>', (await globos()).join('|'));
  ok('el estado pasa a entregado', await espera(() => js(`/Delivered/.test(document.querySelector('.ub-msg--mio .ub-msg__estado').textContent)`)));
  await click('.ub-msg__text a');
  ok('el link se abre afuera, sin el punto', await espera(() => global.__umbralLinks?.length) && global.__umbralLinks[0] === 'https://example.com/a_(b)?x=1&y=2', String(global.__umbralLinks));
  await tap('.ub-msg--mio [data-msg="copy"]');
  await sleep(300);
  ok('copiar copia el mensaje entero y el botón lo dice', /^mirá https.*ojo<\/b>$/.test(global.__umbralCopiado) && await js(`document.querySelector('.ub-msg--mio [data-msg="copy"]').classList.contains('is-b')`));
  await redactar('uno\ndos\ntres');
  await sleep(400);
  const altoCaja = (await rect('.op-composer__box')).h;
  ok('el campo crece con los renglones y el chat sigue al final', altoCaja > 70 && await alFondo(), String(altoCaja));
  await tap('.op-navitem[data-view="pc"]');
  await sleep(700);
  ok('al salir se pliega y deja de tomar el foco', await js(`document.getElementById('composer').inert && document.querySelector('.op-composer__in').offsetHeight < 2`));
  await tap('.op-navitem[data-view="chat"]');
  await sleep(700);
  ok('y al volver está lo que se estaba escribiendo', await js(`document.getElementById('composer-input').value === 'uno\\ndos\\ntres'`));
  await redactar('x'.repeat(20001));
  key('Return');
  await sleep(500);
  ok('uno demasiado largo no se pierde', await js(`document.getElementById('composer-input').value.length === 20001 && /20,000/.test(document.getElementById('op-layer').textContent)`));
  await redactar('');

  await new Promise((r2) => { dos.server.close(r2); dos.server.closeAllConnections(); });
  await redactar('para cuando la prendas');
  key('Return');
  await sleep(1500);
  ok('con la otra apagada queda esperando y lo dice', /Waiting for LAPTOP/.test(await vistaPc()), await vistaPc());
  await js(`document.querySelectorAll('.op-toast [data-close]').forEach((b) => b.click())`);
  await js(`document.querySelectorAll('.ub-msg__acts')[1].style.opacity = 1`);
  await sleep(500);
  await foto('7-chat-esperando');
  dos = await abrir2();
  ok('se prende, y sale solo', await espera(() => textos2().includes('para cuando la prendas'), 100) && await espera(async () => !/Waiting/.test(await vistaPc())));

  for (let i = 0; i < 25; i++) await chat2.mandar(`nota ${i}`);
  await espera(async () => (await globos()).includes('nota 24'));
  await sleep(900);
  ok('con muchos, queda al final', await alFondo());
  ok('el último no lo tapa el compositor', await js(`(() => { const u = [...document.querySelectorAll('.ub-msg')].at(-1).getBoundingClientRect(); return u.bottom <= document.querySelector('.op-composer__box').getBoundingClientRect().top; })()`));
  await js(`document.getElementById('chat-scroll').scrollTop = 0`);
  await sleep(200);
  await chat2.mandar('llega mientras leo arriba');
  await sleep(900);
  ok('leyendo arriba, uno nuevo no mueve el lugar', await js(`document.getElementById('chat-scroll').scrollTop === 0`));
  await redactar('mío');
  key('Return');
  await sleep(1200);
  ok('pero lo que escribo yo se ve', await alFondo() && (await globos()).at(-1) === 'mío');
  await foto('8-chat');

  /* Borrar no hace saltar nada (1.3). En el cuadro del click todo sigue donde
     se veía, y el alto del scroll ya es el final: antes bajaba recién cuando
     el borrado salía del DOM, y ahí la lista caía de golpe. */
  for (const [cual, n] of [['el último', 1], ['uno del medio', 3]]) {
    const q = await js(`(async () => {
      const sc = document.getElementById('chat-scroll');
      const vivos = () => [...document.querySelectorAll('#chat-lista > .ub-msg:not([data-state=closing])')];
      const b = vivos().at(-${n}); const tops = new Map(vivos().filter((m) => m.getBoundingClientRect().bottom > sc.getBoundingClientRect().top).map((m) => [m, m.getBoundingClientRect().top]));   // lo de afuera no se anima
      b.querySelector('[data-msg="remove"]').click();
      const corrido = Math.max(...[...tops].map(([m, t]) => Math.abs(m.getBoundingClientRect().top - t)));
      const sh = sc.scrollHeight;
      await new Promise((r) => setTimeout(r, 700));
      return { corrido, sh, despues: sc.scrollHeight, fondo: Math.round(sc.scrollHeight - sc.scrollTop - sc.clientHeight), fuera: !b.isConnected };
    })()`);
    ok(`borrar ${cual} con el chat al final no hace saltar nada`, q.corrido < 1 && q.sh === q.despues && q.fondo < 2 && q.fuera, JSON.stringify(q));
  }
  ok('el encabezado cuenta los dos, sin toast', await js(`/2 messages deleted/.test(document.getElementById('chat-undo').textContent) && !document.getElementById('chat-undo').hidden && ![...document.querySelectorAll('.op-toast__action')].some((b) => b.textContent.trim() === 'Undo')`));
  await js(`document.getElementById('btn-chat-undo').click()`);
  await sleep(600);
  ok('y deshacer devuelve los dos', (await globos()).at(-1) === 'mío' && (await globos()).length === textos2().length && await js(`document.getElementById('chat-undo').hidden`));
  for (let i = 0; i < 5; i++) await chat2.mandar(`ráfaga ${i}`);
  await espera(async () => (await globos()).includes('ráfaga 4'));
  await sleep(900);
  ok('varios mensajes juntos dejan el chat al final', await js(`(() => { const s = document.getElementById('chat-scroll'); return s.scrollHeight - s.scrollTop - s.clientHeight < 2; })()`));
  await redactar('mío');
  key('Return');
  await espera(() => textos2().filter((t) => t === 'mío').length === 2);
  await chat2.borrar([chat2.get().messages.find((m) => m.text === 'mío').id]);
  await espera(async () => (await globos()).filter((t) => t === 'mío').length === 1);
  await sleep(500);

  const ultimoBorrar = `document.querySelector('#chat-lista > .ub-msg:last-child [data-msg="remove"]').click()`;
  await js(ultimoBorrar);
  await sleep(500);
  ok('borrar lo saca y allá todavía está', !(await globos()).includes('mío') && textos2().includes('mío'));
  await foto('9-chat-borrado');
  await js(`document.getElementById('btn-chat-undo').click()`);
  await sleep(700);
  ok('deshacer lo devuelve', (await globos()).at(-1) === 'mío' && textos2().includes('mío'));
  await js(ultimoBorrar);
  ok('sin deshacer, se borra en las dos', await espera(() => !textos2().includes('mío'), 90));
  ok('la pista de anillos sigue sana con el chat', (await js(AUDITAR_ANILLOS)).length === 0, JSON.stringify(await js(AUDITAR_ANILLOS)));
  const vChat = await velo('chat');
  ok('arrastrar un archivo al chat va a la otra PC', vChat === 'Drop to send to LAPTOP | chat', vChat);
  ok('y en la bandeja del celu no aparece nada', (await enCelu()) === antesCelu);
  await tap('#btn-chat-nuke');
  await sleep(500);
  await js(`[...document.querySelectorAll('.op-modal button')].find((b) => b.textContent.trim() === 'Delete').click()`);
  ok('borrar todo vacía las dos', await espera(() => !textos2().length) && await espera(async () => /No messages yet/.test(await vistaPc())));
  await sleep(500);
  await foto('10-chat-vacio');
  await tap('.op-navitem[data-view="pc"]');
  await sleep(700);

  await tap('#pc-unlink');
  await sleep(500);
  await js(`[...document.querySelectorAll('.op-modal button')].find((b) => b.textContent.trim() === 'Unlink').click()`);
  await sleep(1500);
  ok('desvincular acá desvincula las dos', /Link your other PC/.test(await vistaPc()) && !datos2 && !fs.existsSync(path.join(DIR, 'enlace.json')), await vistaPc());
  ok('y el celu sigue vinculado', (await request('GET', '/out')).status === 200);
  await tap('.op-navitem[data-view="chat"]');
  await sleep(700);
  ok('sin vincular, el Chat dice qué falta y no deja escribir', /Link your other PC/.test(await vistaPc()) && await js(`document.getElementById('composer').inert`));
  await foto('11-chat-sin-vincular');
  chat2.cerrar();
  dos.server.close();

  console.log('\n7-quater. Galería: columnas, borrar al final y purga con apuro (1.3)');
  await tap('.op-navitem[data-view="recibidas"]');
  await sleep(700);
  const alta = nativeImage.createFromBitmap(Buffer.alloc(300 * 450 * 4, 160), { width: 300, height: 450 }).toPNG();
  const habia = await cards();
  for (let i = 0; i < 7; i++) { await request('POST', '/drop', alta, { type: 'image/png' }); await sleep(60); }
  await espera(async () => (await cards()) === habia + 7);
  await sleep(900);
  const pasos = await js(`(async () => {
    const s = document.getElementById('thumb-size'); const out = [];
    for (let v = 0; v <= Number(s.max); v++) {
      s.value = v; s.dispatchEvent(new Event('input'));
      await new Promise((r) => setTimeout(r, 400));
      out.push(getComputedStyle(document.getElementById('grid')).gridTemplateColumns.split(' ').length);
    }
    s.value = s.max - 1; s.dispatchEvent(new Event('input'));
    return out;
  })()`);
  ok('cada paso del slider es una columna menos', pasos.length > 2 && pasos.every((c, i) => !i || c === pasos[i - 1] - 1), pasos.join());
  await sleep(500);
  ok('la galería queda en línea con el encabezado', await js(`(() => { const g = document.getElementById('grid').getBoundingClientRect(); const h = document.querySelector('.op-viewhead'); const r = h.getBoundingClientRect(); const c = getComputedStyle(h); return Math.abs(g.right - (r.right - parseFloat(c.paddingRight))) < 1 && Math.abs(g.left - (r.left + parseFloat(c.paddingLeft))) < 1; })()`));
  await js(`document.querySelector('#view .op-scroll').scrollTop = 1e6`);
  await sleep(400);
  await js(`[...document.querySelectorAll('#grid > .ub-card')].at(-1).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 300, clientY: 300 }))`);
  await sleep(400);
  const alFinal = await js(`(async () => {
    const sc = document.querySelector('#view .op-scroll'); const u = [...document.querySelectorAll('#grid > .ub-card')].at(-1); const top = u.getBoundingClientRect().top;
    [...document.querySelectorAll('.op-menuitem')].find((b) => b.textContent.trim() === 'Delete').click();
    for (let i = 0; i < 60 && u.dataset.state !== 'closing'; i++) await new Promise(requestAnimationFrame);
    const q = { corrido: Math.abs(u.getBoundingClientRect().top - top), sh: sc.scrollHeight };
    await new Promise((r) => setTimeout(r, 700));
    return { ...q, despues: sc.scrollHeight, fuera: !u.isConnected };
  })()`);
  ok('borrar la última con la galería al final no salta', alFinal.corrido < 1 && alFinal.sh === alFinal.despues && alFinal.fuera, JSON.stringify(alFinal));
  await tap('#btn-nuke');
  await sleep(500);
  await js(`(() => { document.querySelector('.op-modal .op-btn--danger-solid').click(); setTimeout(() => document.querySelector('[data-view="notepad"]').click(), 120); })()`);
  await sleep(1200);
  ok('purgar e irse enseguida al Notepad no rompe nada', await js(`!!document.getElementById('note')`) && fs.readdirSync(path.join(DIR, 'inbox')).length === 0);

  const anilloFin = await js(`(async () => {
    const [a, b] = document.querySelectorAll('.op-navitem'); const z = (ms) => new Promise((r) => setTimeout(r, ms));
    a.focus({ focusVisible: false }); await z(400); b.focus({ focusVisible: false });
    const vistos = new Set(); const t = performance.now();
    while (performance.now() - t < 220) { await new Promise(requestAnimationFrame); vistos.add(getComputedStyle(a).outlineColor); }
    b.blur(); return [...vistos]; })()`);
  ok('con el mouse, al irse el foco no destella ningún anillo', anilloFin.length > 0 && anilloFin.every((c) => c === 'rgba(0, 0, 0, 0)'), anilloFin.slice(0, 4).join(' '));

  // La PC cambia de red con la ventana abierta: la dirección se pone al día sola.
  const netsReales = os.networkInterfaces;
  const red = (address) => [{ family: 'IPv4', internal: false, address }];
  os.networkInterfaces = () => ({ 'VMware Network Adapter': red('192.168.99.1'), 'Wi-Fi': red('10.1.2.3') });
  await js(`window.umbral.serverInfo()`);
  await sleep(900);
  const dir = await js(`document.getElementById('addr').textContent`);
  ok('al cambiar de red cambia la dirección, y no elige la virtual', dir === `http://10.1.2.3:${PORT}`, dir);
  os.networkInterfaces = netsReales;

  console.log('\n8. Consola');
  ok('sin errores ni advertencias del renderer', errores.length === 0, '\n      ' + errores.join('\n      '));

  console.log(`\n═══ ${pass} ok · ${fail} fallas ═══`);
  try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { /* el lock de Windows: queda en temp */ }
  app.exit(fail ? 1 : 0);
});
