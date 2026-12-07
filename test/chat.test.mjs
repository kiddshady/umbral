/* ═══════════════════════════════════════════════════════════════════════════
   Test del chat entre dos PCs (chat.js sobre enlace.js): dos servidores de
   verdad. Lo que más cuida: que nada se pierda ni se duplique con la otra
   apagada, y que el celu no lo vea.
   ═══════════════════════════════════════════════════════════════════════════ */
import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { createUmbralServer, cleanName } = require('../server.js');
const { createOutbox } = require('../outbox.js');
const { createPairing } = require('../pairing.js');
const { createEnlace } = require('../enlace.js');
const { createChat } = require('../chat.js');

let pass = 0; let fail = 0;
const ok = (n, c, x = '') => { if (c) { pass++; console.log(`  ok   ${n}`); } else { fail++; console.log(`  FALLA ${n} ${x}`); } };
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'umbral-chat-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hasta = async (fn, ms = 12000) => { for (const t = Date.now(); Date.now() - t < ms; await sleep(20)) if (fn()) return true; return false; };
const codeDe = (p) => p.then(() => 'ok', (e) => e.code || e.message);

let vecinos = [];
async function pc(nombre, basePort, { conChat = true } = {}) {
  const dir = path.join(DIR, nombre);
  const inboxDir = path.join(dir, 'inbox');
  fs.mkdirSync(inboxDir, { recursive: true });
  const o = { nombre, datos: null, disco: null, guardados: 0, avisos: [], port: 0, conChat, reintento: 300 };
  o.pairing = await createPairing({ load: async () => null, save: async () => {} });
  o.outbox = createOutbox(path.join(dir, 'outbox'));
  await o.outbox.load();
  o.abrir = async () => {
    o.chat = o.conChat ? await createChat({ load: async () => (o.disco ? JSON.parse(o.disco) : null),
      save: async (d) => { if (o.sinDisco) throw new Error('disco'); o.disco = JSON.stringify(d); o.guardados++; },
      onMessages: (l, desde) => o.avisos.push([l.map((m) => m.text), desde]), reintento: o.reintento, latido: 400, respiro: 150 }) : null;
    o.enlace = await createEnlace({ load: async () => o.datos, save: async (d) => { o.datos = d; }, inboxDir,
      llegandoDir: path.join(dir, 'llegando'), port: () => o.port, cleanName, nombre, ips: () => ['127.0.0.1'], buscarEn: () => vecinos, chat: o.chat });
    const r = await createUmbralServer({ inboxDir, basePort, outbox: o.outbox, pairing: o.pairing, enlace: o.enlace });
    Object.assign(o, { server: r.server, port: r.port });
    o.chat?.conectar(o.enlace);
  };
  o.cerrar = () => new Promise((r) => { o.chat?.cerrar(); o.server.close(r); o.server.closeAllConnections(); });
  o.textos = () => o.chat.get().messages.map((m) => m.text);
  o.estados = () => o.chat.get().messages.filter((m) => m.mine).map((m) => m.state);
  o.id = (t) => o.chat.get().messages.find((m) => m.text === t)?.id;
  await o.abrir();
  return o;
}
function pedir(port, method, ruta, { llave, body } = {}) {
  return new Promise((resolve, reject) => {
    const datos = body == null ? null : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    const req = http.request({ host: '127.0.0.1', port, method, path: ruta, agent: false,
      headers: { ...(llave ? { authorization: `Bearer ${llave}` } : {}), ...(datos ? { 'content-length': datos.length } : {}) } },
    (res) => { let t = ''; res.on('data', (c) => { t += c; }); res.on('end', () => resolve({ status: res.statusCode, text: t })); });
    req.on('error', reject);
    req.end(datos);
  });
}
const unir = async (x, y) => { vecinos = [{ host: '127.0.0.1', port: y.port }]; return codeDe(x.enlace.vincular(y.enlace.mostrarCodigo().code)); };
const iguales = (x, y) => JSON.stringify(x.textos()) === JSON.stringify(y.textos());

const A = await pc('PC-A', 47710);
const B = await pc('PC-B', 47730);

console.log('\n1. Ida y vuelta');
ok('sin vincular no se manda', (await codeDe(A.chat.mandar('hola'))) === 'not-linked' && !A.textos().length);
ok('vinculadas', (await unir(A, B)) === 'ok');
await A.chat.mandar('comprar yerba ñ 🧉\r\nsegundo renglón  \n');
ok('llega, con tildes, emoji y renglones', await hasta(() => B.textos()[0] === 'comprar yerba ñ 🧉\nsegundo renglón'), JSON.stringify(B.textos()));
ok('avisa de quién y queda sin leer', B.avisos.length === 1 && B.avisos[0][1] === 'PC-A' && B.chat.get().messages[0].unread === true);
ok('acá figura entregado', await hasta(() => A.estados()[0] === 'delivered'));
await B.chat.leer();
ok('leído', !B.chat.get().messages[0].unread && !JSON.parse(B.disco).mensajes[0].unread);
await B.chat.mandar('dale');
ok('y vuelve', await hasta(() => A.textos()[1] === 'dale'));
ok('en blanco no se manda', (await A.chat.mandar(' \n ')) === null && A.textos().length === 2);
ok('demasiado largo lo dice', (await codeDe(A.chat.mandar('x'.repeat(20001)))) === 'too-long');

console.log('\n2. Separado del celu');
ok('la llave del celu no abre el chat', (await pedir(B.port, 'POST', '/pc/chat', { llave: B.pairing.llave(), body: { send: [] } })).status === 401);
ok('sin llave tampoco', (await pedir(B.port, 'POST', '/pc/chat', { body: { send: [] } })).status === 401);
ok('y no toca la bandeja', (await B.outbox.list()).length === 0);
ok('un cuerpo roto no se da por entregado', (await pedir(B.port, 'POST', '/pc/chat', { llave: A.datos.sale, body: '{"send":[' })).status === 400);

console.log('\n3. La otra apagada');
await B.cerrar();
for (const t of ['uno', 'dos', 'tres']) await A.chat.mandar(t);
await sleep(900);
ok('quedan esperando', A.estados().filter((s) => s === 'waiting').length === 3);
await A.cerrar(); await A.abrir();
ok('también después de cerrar y abrir esta', A.estados().filter((s) => s === 'waiting').length === 3);
await B.abrir();
ok('se prende, y salen solos y en orden', await hasta(() => B.textos().slice(-3).join() === 'uno,dos,tres'), B.textos().join());
ok('en un solo aviso', B.avisos.at(-1)[0].length === 3, JSON.stringify(B.avisos));
ok('los dos historiales son iguales', await hasta(() => A.estados().every((s) => s === 'delivered')) && iguales(A, B));
A.reintento = 1e6;
await A.cerrar(); await A.abrir();
await B.cerrar();
await A.chat.mandar('cuatro');
await sleep(600);
await B.abrir();
ok('sin esperar el reintento: la que se prende avisa', await hasta(() => B.textos().at(-1) === 'cuatro', 5000));
const disparo = A.datos.hosts;
A.datos = { ...A.datos, hosts: ['127.0.0.9'] };
await A.cerrar(); await A.abrir();
ok('si cambió de dirección, la aprende cuando habla', await hasta(() => A.datos.hosts.includes('127.0.0.1'), 5000), JSON.stringify([disparo, A.datos.hosts]));

console.log('\n4. Nada se duplica ni se pierde');
const id = 'ab'.repeat(12);
const m = { id, text: 'repetido', t: Date.now() };
await pedir(B.port, 'POST', '/pc/chat', { llave: A.datos.sale, body: { send: [m, m] } });
await pedir(B.port, 'POST', '/pc/chat', { llave: A.datos.sale, body: { send: [m] } });
ok('el mismo mensaje dos veces es uno', B.textos().filter((t) => t === 'repetido').length === 1);
B.sinDisco = true;
ok('si no se pudo guardar, no contesta que llegó', (await pedir(B.port, 'POST', '/pc/chat', { llave: A.datos.sale, body: { send: [{ ...m, id: 'cd'.repeat(12), text: 'al disco' }] } })).status === 500);
B.sinDisco = false;
await pedir(B.port, 'POST', '/pc/chat', { llave: A.datos.sale, body: { send: [{ ...m, id: 'cd'.repeat(12), text: 'al disco' }] } });
ok('y al reintentar queda guardado una vez', JSON.parse(B.disco).mensajes.filter((x) => x.text === 'al disco').length === 1);
await B.chat.borrar([id, 'cd'.repeat(12)]);
await hasta(() => !JSON.parse(B.disco).porBorrar.length);
await pedir(B.port, 'POST', '/pc/chat', { llave: A.datos.sale, body: { send: [m] } });
ok('un reenvío atrasado no revive lo borrado', !B.textos().includes('repetido'));
const largos = Array.from({ length: 60 }, (_, i) => `${i} ${'ñ'.repeat(19000)}`);
for (const t of largos) A.chat.mandar(t);
ok('60 mensajes enormes llegan todos, en orden', await hasta(() => B.textos().slice(-60).join() === largos.join(), 20000));
ok('y quedan iguales en las dos', await hasta(() => A.estados().every((s) => s === 'delivered')) && iguales(A, B));

console.log('\n5. Borrar');
const ids = A.chat.get().messages.filter((x) => x.text.length > 1000).map((x) => x.id);
await A.chat.borrar(ids);
ok('borrar acá borra allá', await hasta(() => B.textos().every((t) => t.length < 1000)) && iguales(A, B));
await B.chat.borrar([B.id('dos')]);
ok('y lo que escribió la otra, también', await hasta(() => !A.textos().includes('dos')));
await B.cerrar();
await A.chat.mandar('me arrepentí');
await A.chat.borrar([A.id('me arrepentí'), A.id('uno')]);
const antes = B.avisos.length;
await B.abrir();
ok('con la otra apagada, se borra cuando vuelve', await hasta(() => !B.textos().includes('uno')));
ok('y lo que no llegó a salir no llega nunca', !B.textos().includes('me arrepentí') && B.avisos.length === antes);

console.log('\n6. Los relojes');
const real = Date.now;
Date.now = () => real() - 3600e3;
await B.chat.mandar('desde un reloj atrasado');
Date.now = real;
ok('la respuesta va última en las dos', await hasta(() => A.textos().at(-1) === 'desde un reloj atrasado') && B.textos().at(-1) === 'desde un reloj atrasado');

console.log('\n7. La otra con una versión sin chat');
await B.cerrar();
B.conChat = false;
await B.abrir();
await A.chat.mandar('para cuando actualices');
ok('espera, y sabe por qué', await hasta(() => A.chat.get().old) && A.estados().at(-1) === 'waiting');
await B.cerrar();
B.conChat = true;
await B.abrir();
ok('al actualizarse, llega', await hasta(() => B.textos().at(-1) === 'para cuando actualices') && await hasta(() => !A.chat.get().old));

console.log('\n8. Desvincular');
await A.enlace.desvincular();
const n = A.textos().length;
ok('el historial queda en las dos', n > 0 && B.textos().length === n);
ok('y ya no se manda', (await codeDe(A.chat.mandar('x'))) === 'not-linked');
await unir(A, B);
await B.cerrar();
await A.chat.mandar('solo para B');
const dB = A.datos;
await A.enlace.desvincular();
await B.abrir();
B.datos = null; await B.cerrar(); await B.abrir();
const C = await pc('PC-C', 47750);
ok('vincular otra PC', !!dB && (await unir(A, C)) === 'ok');
await A.chat.mandar('hola C');
ok('a la nueva no le llega lo que era para la anterior', await hasta(() => C.textos().length > 0) && C.textos().join() === 'hola C', C.textos().join());
ok('y acá figura como no enviado', A.chat.get().messages.find((x) => x.text === 'solo para B').state === 'unsent');

console.log('\n9. Sin tormentas');
const g = A.guardados + C.guardados;
await sleep(1500);
ok('en reposo no se escribe el disco', A.guardados + C.guardados === g, `${A.guardados + C.guardados - g}`);

for (const o of [A, B, C]) await o.cerrar();
fs.rmSync(DIR, { recursive: true, force: true });
console.log(`\n═══ ${pass} ok · ${fail} fallas ═══\n`);
process.exit(fail ? 1 : 0);
