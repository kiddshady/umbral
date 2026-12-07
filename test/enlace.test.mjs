/* ═══════════════════════════════════════════════════════════════════════════
   Test del enlace entre dos PCs (enlace.js): dos servidores de verdad, uno al
   lado del otro, que se vinculan con el código y se mandan archivos. Lo que
   más cuida es la separación: nada de esto abre lo del celu, ni al revés.
   ═══════════════════════════════════════════════════════════════════════════ */
import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const require = createRequire(import.meta.url);
const { createUmbralServer, cleanName } = require('../server.js');
const { createOutbox } = require('../outbox.js');
const { createPairing } = require('../pairing.js');
const { createEnlace } = require('../enlace.js');

let pass = 0; let fail = 0;
const ok = (n, c, x = '') => { if (c) { pass++; console.log(`  ok   ${n}`); } else { fail++; console.log(`  FALLA ${n} ${x}`); } };
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'umbral-enlace-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hasta = async (fn, ms = 20000) => { for (const t = Date.now(); Date.now() - t < ms; await sleep(20)) if (fn()) return true; return false; };
const codeDe = (p) => p.then(() => 'ok', (e) => e.code || e.message);

let vecinos = [];
async function pc(nombre, basePort) {
  const dir = path.join(DIR, nombre);
  const inboxDir = path.join(dir, 'inbox');
  fs.mkdirSync(inboxDir, { recursive: true });
  const o = { nombre, dir, inboxDir, datos: null, llegaron: [], port: 0 };
  o.pairing = await createPairing({ load: async () => null, save: async () => {} });
  o.outbox = createOutbox(path.join(dir, 'outbox'));
  await o.outbox.load();
  o.abrir = async () => {
    o.enlace = await createEnlace({ load: async () => o.datos, save: async (d) => { o.datos = d; }, inboxDir,
      llegandoDir: path.join(dir, 'llegando'), port: () => o.port, cleanName, nombre, ips: () => ['127.0.0.1'],
      buscarEn: () => vecinos, onFile: (n, desde) => o.llegaron.push([n, desde]) });
    const r = await createUmbralServer({ inboxDir, basePort, outbox: o.outbox, pairing: o.pairing, enlace: o.enlace });
    Object.assign(o, { server: r.server, port: r.port });
  };
  o.cerrar = () => new Promise((r) => { o.server.close(r); o.server.closeAllConnections(); });
  await o.abrir();
  return o;
}
const item = (o, i = 0) => o.enlace.get().items[i];
function pedir(port, method, ruta, { llave, body, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: ruta, agent: false,
      headers: { ...headers, ...(llave ? { authorization: `Bearer ${llave}` } : {}), ...(body ? { 'content-length': body.length } : {}) } },
    (res) => { let t = ''; res.on('data', (c) => { t += c; }); res.on('end', () => resolve({ status: res.statusCode, text: t })); });
    req.on('error', reject);
    req.end(body);
  });
}

const A = await pc('PC-A', 47610);
const B = await pc('PC-B', 47630);
vecinos = [{ host: '127.0.0.1', port: A.port }, { host: '127.0.0.1', port: B.port }];

console.log('\n1. Vincular');
ok('si ninguna muestra el código, no encuentra nada', (await codeDe(A.enlace.vincular('123456'))) === 'not-found');
let { code } = B.enlace.mostrarCodigo();
ok('un código equivocado no vincula', (await codeDe(A.enlace.vincular(code === '111111' ? '222222' : '111111'))) === 'bad-code' && !A.datos && !B.datos);
const celu = B.pairing.start();
ok('el código del celu no sirve para la otra PC', celu.code === code || (await codeDe(A.enlace.vincular(celu.code))) === 'bad-code');
ok('ni el de la otra PC para el celu', celu.code === code
  || (await pedir(B.port, 'POST', '/pair', { body: Buffer.from(JSON.stringify({ code })) })).status === 403);
const C = await pc('PC-C', 47650);
C.enlace.mostrarCodigo();
vecinos.push({ host: '127.0.0.1', port: C.port });
ok('con dos PCs mostrando código no elige al azar', (await codeDe(A.enlace.vincular(code))) === 'many');
vecinos.pop();
vecinos.push({ host: '127.0.0.1', port: B.port });   // la misma PC por dos direcciones es una sola
ok('con el código quedan vinculadas', (await codeDe(A.enlace.vincular(`${code.slice(0, 3)} ${code.slice(3)}`))) === 'ok');
vecinos.pop();
ok('las dos, con una sola vuelta', A.enlace.get().name === 'PC-B' && B.enlace.get().name === 'PC-A');
ok('con llaves cruzadas y distintas', A.datos.sale === B.datos.entra && A.datos.entra === B.datos.sale && A.datos.sale !== A.datos.entra);

console.log('\n2. Separado del celu');
for (const [n, m, r] of [['la bandeja', 'GET', '/out'], ['el Notepad', 'GET', '/notepad'], ['/drop', 'POST', '/drop']]) {
  ok(`la llave de la otra PC no abre ${n}`, (await pedir(B.port, m, r, { llave: A.datos.sale })).status === 401);
}
ok('la llave del celu no abre /pc', (await pedir(B.port, 'GET', '/pc/state', { llave: B.pairing.llave() })).status === 401);
ok('la llave del celu sigue abriendo su bandeja', (await pedir(B.port, 'GET', '/out', { llave: B.pairing.llave() })).status === 200);
ok('sin llave no se deja nada', (await pedir(B.port, 'POST', '/pc/drop', { body: Buffer.from('x') })).status === 401);

console.log('\n3. Archivos, ida y vuelta');
const src = (o, name, data) => { const f = path.join(o.dir, name); fs.writeFileSync(f, data); return { name, size: data.length, src: f }; };
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), Buffer.alloc(40)]);
A.enlace.agregar([src(A, 'informe ñandú.pdf', Buffer.from('hola B')), src(A, 'foto.png', PNG), src(A, 'vacio.txt', Buffer.alloc(0))]);
ok('A manda tres', await hasta(() => A.enlace.get().items.every((i) => i.state === 'done')), JSON.stringify(A.enlace.get().items));
ok('llegan con su nombre, también la imagen y el vacío', ['foto.png', 'informe ñandú.pdf', 'vacio.txt'].every((f) => fs.existsSync(path.join(B.inboxDir, f))), fs.readdirSync(B.inboxDir).join());
ok('y dicen de quién', B.llegaron.length === 3 && B.llegaron.every(([, d]) => d === 'PC-A'));
B.enlace.agregar([{ name: 'recorte.png', size: PNG.length, buf: PNG }]);
ok('B le manda a A (un recorte del portapapeles)', await hasta(() => item(B).state === 'done') && fs.readFileSync(path.join(A.inboxDir, 'recorte.png')).equals(PNG));
A.enlace.agregar([src(A, 'foto.png', PNG)]);
await hasta(() => item(A).state === 'done');
ok('el mismo nombre no pisa al anterior', fs.existsSync(path.join(B.inboxDir, 'foto (2).png')));
ok('nada pasa por la bandeja del celu', (await A.outbox.list()).length === 0 && (await B.outbox.list()).length === 0);
A.enlace.agregar([{ name: '..\\..\\fuera.txt', size: 6, src: path.join(A.dir, 'informe ñandú.pdf') }]);
await hasta(() => item(A).state === 'done');
ok('un nombre con ..\\ cae adentro de Recibidas', fs.existsSync(path.join(B.inboxDir, 'fuera.txt')));

console.log('\n4. Un archivo más grande que el tope del celu');
const grande = path.join(A.dir, 'grande.bin');
const bloque = crypto.randomBytes(1 << 20);
const fd = fs.openSync(grande, 'w');
for (let i = 0; i < 400; i++) { bloque.writeUInt32LE(i, 0); fs.writeSync(fd, bloque); }
fs.closeSync(fd);
const sha = async (f) => { const h = crypto.createHash('sha256'); for await (const c of fs.createReadStream(f)) h.update(c); return h.digest('hex'); };
const rss0 = process.memoryUsage().rss;
let rss = 0; let partes = 0; let asoma = false;
A.enlace.agregar([{ name: 'grande.bin', size: 400 << 20, src: grande }]);
await hasta(() => {
  rss = Math.max(rss, process.memoryUsage().rss);
  const i = item(A);
  if (i.state === 'sending' && i.sent > 0 && i.sent < i.size) { partes++; asoma ||= fs.existsSync(path.join(B.inboxDir, 'grande.bin')); }
  return i.state === 'done' || i.state === 'failed';
}, 60000);
ok('400 MB llegan iguales', item(A).state === 'done' && (await sha(grande)) === (await sha(path.join(B.inboxDir, 'grande.bin'))), JSON.stringify(item(A)));
ok('sin pasar enteros por la memoria', rss - rss0 < 200 * 1048576, `${Math.round((rss - rss0) / 1048576)} MB`);
ok('el progreso avanza y a medias no se ve en Recibidas', partes > 1 && !asoma, `${partes} ${asoma}`);

console.log('\n5. Cancelar, cortes y reintentar');
fs.rmSync(path.join(B.inboxDir, 'grande.bin'));
A.enlace.agregar([{ name: 'grande.bin', size: 400 << 20, src: grande }]);
await hasta(() => item(A).sent > 0);
A.enlace.cancelar(item(A).id);
ok('se cancela a mitad de camino', await hasta(() => item(A).state === 'canceled'));
ok('y allá no queda nada a medias', await hasta(() => fs.readdirSync(path.join(B.dir, 'llegando')).length === 0) && !fs.existsSync(path.join(B.inboxDir, 'grande.bin')));
A.enlace.reintentar(item(A).id);
await hasta(() => item(A).sent > 0);
await B.cerrar();
ok('si la otra se apaga en el medio, falla y lo dice', await hasta(() => item(A).state === 'failed') && ['cut', 'offline'].includes(item(A).error), JSON.stringify(item(A)));
A.enlace.reintentar(item(A).id);
ok('apagada: no está a mano', await hasta(() => item(A).state === 'failed' && item(A).error === 'offline') && A.enlace.get().status === 'lejos', JSON.stringify(item(A)));
await B.abrir();   // vuelve a prenderse, con lo guardado en disco
A.enlace.reintentar(item(A).id);
ok('vuelve a prenderse, y Retry lo manda', await hasta(() => item(A).state === 'done', 60000), JSON.stringify(item(A)));
A.enlace.agregar([{ name: 'ya-no.txt', size: 3, src: path.join(A.dir, 'ya-no.txt') }]);
ok('un archivo que ya no está lo dice', await hasta(() => item(A).state === 'failed') && item(A).error === 'gone');

console.log('\n6. Que sea ella');
const pedidos = [];
const impostor = http.createServer((req, res) => {
  pedidos.push(`${req.url.split('?')[0]} ${req.headers.authorization || ''}`.trim());
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ ok: true, app: 'umbral', name: 'PC-B', proof: 'a'.repeat(64) }));
});
await B.cerrar();
await new Promise((r) => impostor.listen(B.port, '127.0.0.1', r));
A.enlace.agregar([src(A, 'secreto.txt', Buffer.from('x'))]);
await hasta(() => item(A).state === 'failed');
ok('a una que no tiene la llave no se le manda nada', item(A).error === 'unlinked' && pedidos.length > 0 && pedidos.every((p) => p === '/pc/hello'), pedidos.join(' · '));
await new Promise((r) => { impostor.close(r); impostor.closeAllConnections(); });
await B.abrir();

console.log('\n7. Cambia de dirección');
A.datos.hosts = ['127.0.0.9'];
A.datos.port = B.port;
await A.cerrar(); await A.abrir();
await B.cerrar();
const tapon = http.createServer((q, r) => r.end()).listen(B.port, '0.0.0.0');
await new Promise((r) => tapon.once('listening', r));
await B.abrir();   // 47630 está tomado: escucha en el siguiente
vecinos = [{ host: '127.0.0.1', port: B.port }];
A.enlace.agregar([src(A, 'mudanza.txt', Buffer.from('m'))]);
ok('la encuentra recorriendo la red y se acuerda', await hasta(() => item(A).state === 'done') && A.datos.hosts.includes('127.0.0.1') && A.datos.port === B.port, JSON.stringify([item(A), A.datos?.hosts]));
tapon.close();

console.log('\n8. Olvidar el celu y desvincular');
await B.pairing.revoke();
A.enlace.agregar([src(A, 'sigue.txt', Buffer.from('s'))]);
ok('«Forget devices» no corta el enlace', await hasta(() => item(A).state === 'done'));
const vieja = A.datos.sale;
await A.enlace.desvincular();
ok('desvincular en una desvincula las dos', !A.datos && !B.datos && !A.enlace.get().linked && !B.enlace.get().linked);
ok('y la llave vieja no sirve más', (await pedir(B.port, 'GET', '/pc/state', { llave: vieja })).status === 401);
ok('el celu sigue entrando', (await pedir(B.port, 'GET', '/out', { llave: B.pairing.llave() })).status === 200);

for (const o of [A, B, C]) await o.cerrar();
fs.rmSync(DIR, { recursive: true, force: true });
console.log(`\n═══ ${pass} ok · ${fail} fallas ═══\n`);
process.exit(fail ? 1 : 0);
