// Umbral — el enlace con la otra PC (1.1)
// Dos PCs con Umbral se mandan archivos, ida y vuelta. Es un puente aparte del
// celu a propósito: tiene sus propias llaves y sus propias rutas (/pc/*). La
// otra PC no puede ver la bandeja del celu ni el Notepad, lo que se le manda
// no pasa por esa bandeja, y «Forget devices» (la llave del celu) no lo corta.
//
// · Vincular: una PC muestra un código de 6 dígitos (2 min, un uso) y en la
//   otra se escribe. Esa la busca en la red, le manda el código con su llave
//   y recibe la de ella: con una sola vuelta quedan las dos vinculadas.
// · Cada lado guarda dos llaves: `entra` (la que la otra usa para dejar algo
//   acá) y `sale` (la que esta usa allá).
// · La laptop sale de casa y las direcciones cambian de dueño. Por eso, antes
//   de mandar nada, la otra PC demuestra que es ella: firma un número al azar
//   con la llave (GET /pc/hello). Recién ahí viajan la llave y el archivo.
// · Se prefiere la red local; si no contesta, la dirección de Tailscale.
// · El chat (chat.js) va por acá mismo: POST /pc/chat.
// · Los archivos van del disco a la red y de la red al disco, sin pasar
//   enteros por la memoria: no tienen el tope de 256 MB del celu.

const http = require('http');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { pipeline } = require('stream/promises');
const { Transform } = require('stream');
const { createPairing } = require('./pairing');
const { MAX_CUERPO } = require('./chat');

const QUIETO_MS = 60 * 1000;          // sin un byte en este rato, la transferencia se da por cortada
const AIRE = 200 * 1024 * 1024;       // lo que tiene que sobrar en el disco de allá
const MAX_JSON = 64 * 1024;

const nuevaLlave = () => crypto.randomBytes(24).toString('base64url');
const esLlave = (k) => typeof k === 'string' && /^[\w-]{32}$/.test(k);
const firma = (llave, n) => crypto.createHmac('sha256', llave).update(`umbral-pc:${n}`).digest('hex');

function igual(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}

const IPV4 = /^(?:\d{1,3}\.){3}\d{1,3}$/;
const esTailnet = (ip) => { const [a, b] = ip.split('.').map(Number); return a === 100 && b >= 64 && b <= 127; };
const limpiarHosts = (l) => [...new Set((Array.isArray(l) ? l : []).filter((h) => typeof h === 'string' && IPV4.test(h)))].slice(0, 12);
const limpiarPuerto = (p) => (Number.isInteger(p) && p > 0 && p < 65536 ? p : 4747);

function misIps() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const net of list || []) if (net.family === 'IPv4' && !net.internal) out.push(net.address);
  }
  // La de la casa primero, que es por donde va más rápido.
  return out.sort((a, b) => b.startsWith('192.168.') - a.startsWith('192.168.'));
}

/* Las direcciones donde puede haber otra PC: el /24 de cada red de esta. */
function vecinos() {
  const mias = misIps();
  const out = new Set();
  for (const ip of mias.filter((i) => !esTailnet(i) && !i.startsWith('169.254.'))) {
    const red = ip.slice(0, ip.lastIndexOf('.') + 1);
    for (let i = 1; i < 255; i++) out.add(red + i);
  }
  for (const ip of mias) out.delete(ip);
  return [...out];
}

class Falla extends Error {
  constructor(code, message = code) { super(message); this.code = code; }
}

/* Un pedido corto con JSON de ida y de vuelta. */
function pedir(host, port, method, ruta, { body, llave, ms = 1500 } = {}) {
  return new Promise((resolve, reject) => {
    const datos = body ? Buffer.from(JSON.stringify(body)) : null;
    const req = http.request({ host, port, method, path: ruta, agent: false, headers: {
      ...(datos ? { 'content-type': 'application/json', 'content-length': datos.length } : {}),
      ...(llave ? { authorization: `Bearer ${llave}` } : {}),
    } }, (res) => {
      const partes = [];
      let total = 0;
      res.on('data', (c) => { total += c.length; if (total > MAX_JSON) req.destroy(new Falla('too-big')); else partes.push(c); });
      res.on('error', reject);
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(Buffer.concat(partes).toString('utf8')); } catch { /* no es Umbral */ }
        resolve({ status: res.statusCode, json });
      });
    });
    // El plazo es del pedido entero: un equipo que acepta y no contesta no lo estira.
    const reloj = setTimeout(() => req.destroy(new Falla('timeout')), ms);
    req.on('close', () => clearTimeout(reloj));
    req.on('error', reject);
    req.end(datos);
  });
}

/* El archivo toma su nombre definitivo recién entero, y sin pisar a nadie:
   link() falla si el nombre ya existe. */
async function ponerNombre(tmp, dir, wanted) {
  const ext = path.extname(wanted);
  const base = wanted.slice(0, wanted.length - ext.length);
  for (let i = 1; i < 1000; i++) {
    const name = i === 1 ? wanted : `${base} (${i})${ext}`;
    const dest = path.join(dir, name);
    try {
      await fsp.link(tmp, dest).catch(async (err) => {
        if (err.code === 'EEXIST') throw err;
        await fsp.copyFile(tmp, dest, fs.constants.COPYFILE_EXCL);   // un disco sin enlaces (exFAT)
      });
      await fsp.rm(tmp, { force: true });
      return name;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
  }
  throw new Falla('no-name');
}

/**
 * `load()`/`save(datos|null)`: lo vinculado, en disco. `llegandoDir`: donde se
 * escribe lo que está llegando, en el mismo disco que `inboxDir`.
 * `port()`: el puerto de esta PC. `onChange()`: cambió algo que se ve.
 * `onFile(name, desde)`: llegó un archivo. `buscarEn()`, `ips()` y `nombre`
 * son inyectables para los tests. `chat`: el de chat.js, si lo hay.
 */
async function createEnlace({ load, save, inboxDir, llegandoDir, port, cleanName, onChange, onFile,
  puertoBusqueda = 4747, buscarEn = () => vecinos().map((host) => ({ host, port: puertoBusqueda })),
  ips = misIps, nombre = os.hostname(), chat = null }) {
  // El código es el mismo mecanismo que el del celu, en una instancia propia:
  // el código del celu no sirve acá, ni al revés.
  const codigo = await createPairing({ load: async () => null, save: async () => {} });
  const corrida = crypto.randomBytes(8).toString('hex');   // para no contar dos veces a la misma PC
  let codigoHasta = 0;
  let otra = await load().catch(() => null);               // { name, hosts, port, entra, sale }
  if (otra && !(esLlave(otra.entra) && esLlave(otra.sale))) otra = null;

  // Lo que quedó a medias si la app se cerró en el medio.
  await fsp.rm(llegandoDir, { recursive: true, force: true }).catch(() => {});
  await fsp.mkdir(llegandoDir, { recursive: true });

  const cambio = () => onChange?.();
  const codigoVivo = () => Date.now() < codigoHasta;

  async function guardar(datos) {
    // Primero el disco: si no se pudo, la memoria sigue diciendo lo mismo que él.
    await save(datos);
    otra = datos;
    cambio();
  }

  // ------------------------------------------------------------ la otra PC

  let estado = 'buscando';   // buscando | conectada | lejos | desvinculada
  const ponerEstado = (e) => { if (e !== estado) { estado = e; cambio(); } };

  /* ¿Quién contesta en esa dirección? 'ella', 'otra' (una Umbral con el mismo
     nombre que ya no tiene nuestra llave) o null. */
  async function quienEs(host, puerto, con, ms) {
    const n = crypto.randomBytes(16).toString('hex');
    try {
      const { status, json } = await pedir(host, puerto, 'GET', `/pc/hello?n=${n}`, { ms });
      if (status !== 200 || json?.app !== 'umbral') return null;
      if (igual(json.proof, firma(con.sale, n))) return 'ella';
      return json.name === con.name ? 'otra' : null;
    } catch { return null; }
  }

  /* La primera dirección que demuestre ser ella, en el orden de la lista. */
  async function primera(hosts, con, ms) {
    const quien = await Promise.all(hosts.map((h) => quienEs(h, con.port, con, ms)));
    const i = quien.indexOf('ella');
    return { host: i === -1 ? null : hosts[i], otra: quien.includes('otra') };
  }

  /* Encuentra a la otra PC. `aFondo` recorre también la red entera, por si
     cambió de dirección y no hay Tailscale. Devuelve { host, port, free } */
  async function ubicar({ aFondo = false } = {}) {
    const con = otra;
    if (!con) throw new Falla('not-linked');
    const locales = con.hosts.filter((h) => !esTailnet(h));
    const orden = [...locales, ...con.hosts.filter(esTailnet)];
    let { host, otra: cambiada } = await primera(orden, con, 2500);
    let puerto = con.port;

    if (!host && aFondo) {
      const r = await barrer(buscarEn(), async (d) => {
        const q = await quienEs(d.host, d.port, con, 900);
        if (q === 'otra') cambiada = true;
        return q === 'ella' ? d : null;
      }, { basta: 1 });
      if (r[0]) { host = r[0].host; puerto = r[0].port; }
    }
    // ¿Sigue siendo el mismo vínculo? Por la llave: las direcciones pueden cambiar en el medio.
    const otroVinculo = () => otra?.sale !== con.sale;
    if (otroVinculo()) throw new Falla('not-linked');
    if (!host) {
      ponerEstado(cambiada ? 'desvinculada' : 'lejos');
      throw new Falla(cambiada ? 'unlinked' : 'offline');
    }

    // Ya demostró ser ella: se le preguntan sus direcciones de hoy.
    const r = await pedir(host, puerto, 'GET', '/pc/state', { llave: con.sale, ms: 4000 }).catch(() => null);
    if (otroVinculo()) throw new Falla('not-linked');
    if (!r || r.status !== 200) { ponerEstado('lejos'); throw new Falla('offline'); }
    const hosts = limpiarHosts([...(r.json.hosts || []), host]);
    const datos = { ...con, name: String(r.json.name || con.name).slice(0, 60), hosts, port: puerto };
    if (JSON.stringify(datos) !== JSON.stringify(con)) await guardar(datos);
    // Contestó por Tailscale y tiene una dirección local nueva: si anda, mejor por ahí.
    if (esTailnet(host)) {
      const nuevas = hosts.filter((h) => !esTailnet(h) && !locales.includes(h));
      if (nuevas.length) host = (await primera(nuevas, datos, 1200)).host || host;
    }
    ponerEstado('conectada');
    return { host, port: puerto, free: Number(r.json.free) || null };
  }

  /* Un pedido para la otra PC, ya encontrada. Lo usa el chat. */
  async function pedirle(ruta, body, { aFondo = false } = {}) {
    const d = await ubicar({ aFondo });
    if (!otra) throw new Falla('not-linked');
    const r = await pedir(d.host, d.port, 'POST', ruta, { llave: otra.sale, body, ms: 20000 })
      .catch(() => { throw new Falla('offline'); });
    if (r.status !== 200) throw new Falla({ 401: 'unlinked', 404: 'old' }[r.status] || 'failed');
    return r.json;
  }

  let revisando = null;
  const revisar = () => (revisando ??= ubicar().then(() => {}, () => {}).finally(() => { revisando = null; }));

  async function barrer(lista, fn, { basta = Infinity, aLaVez = 96 } = {}) {
    const hallados = [];
    let i = 0;
    await Promise.all(Array.from({ length: Math.min(aLaVez, lista.length) }, async () => {
      while (i < lista.length && hallados.length < basta) {
        const r = await fn(lista[i++]);
        if (r) hallados.push(r);
      }
    }));
    return hallados;
  }

  // --------------------------------------------------------------- vincular

  function mostrarCodigo() {
    const c = codigo.start();
    codigoHasta = c.expires;
    return c;
  }
  function cancelarCodigo() { codigo.cancel(); codigoHasta = 0; }

  /* El código que muestra la otra. Si en la red hay más de una PC mostrando
     código no se elige al azar: el código y la llave irían a cualquiera. */
  async function vincular(code) {
    const digitos = String(code || '').replace(/\D/g, '');
    if (digitos.length !== 6) throw new Falla('bad-code');
    const vistos = await barrer(buscarEn(), async (d) => {
      const r = await pedir(d.host, d.port, 'GET', '/pc/hello', { ms: 1200 }).catch(() => null);
      return r?.status === 200 && r.json?.app === 'umbral' && r.json.code && r.json.run !== corrida
        ? { ...d, run: r.json.run } : null;
    });
    const pcs = [...new Map(vistos.map((v) => [v.run, v])).values()];
    if (!pcs.length) throw new Falla('not-found');
    if (pcs.length > 1) throw new Falla('many');

    const [pc] = pcs;
    const entra = nuevaLlave();
    const r = await pedir(pc.host, pc.port, 'POST', '/pc/link', { ms: 6000,
      body: { code: digitos, name: nombre, key: entra, hosts: ips(), port: port() } })
      .catch(() => { throw new Falla('offline'); });
    if (r.status !== 200 || !esLlave(r.json?.key)) throw new Falla(r.json?.error === 'bad-code' ? 'bad-code' : 'no-code');
    estado = 'conectada';
    await guardar({ name: String(r.json.name || pc.host).slice(0, 60), port: pc.port, entra, sale: r.json.key,
      hosts: limpiarHosts([pc.host, ...(r.json.hosts || [])]) });
    await chat?.vincular(otra.name);
    return { name: otra.name };
  }

  /* Se le avisa a la otra si está a mano; si no, queda para su próximo intento. */
  async function desvincular() {
    const con = otra;
    if (!con) return;
    cancelarTodo();
    await guardar(null);
    const { host } = await primera(con.hosts, con, 1500);
    if (host) await pedir(host, con.port, 'POST', '/pc/unlink', { llave: con.sale }).catch(() => {});
  }

  // ---------------------------------------------------------------- mandar
  // De a uno, en el orden en que se agregaron. Lo que falla queda en la lista
  // con Retry: nada sale solo más tarde.

  let envios = [];   // { id, name, size, src|buf, state, sent, error, t }
  let seq = 0;
  let corriendo = null;   // { it, req, cancelado }

  const ver = ({ id, name, size, state, sent, error, t }) => ({ id, name, size, state, sent, error, t });

  function agregar(lista) {
    if (!otra) throw new Falla('not-linked');
    for (const { name, size, src, buf } of lista) {
      envios.unshift({ id: ++seq, name, size, src, buf, state: 'queued', sent: 0, error: null, t: Date.now() });
    }
    cambio();
    seguir();
  }

  async function seguir() {
    if (corriendo) return;
    const it = envios.findLast((e) => e.state === 'queued');
    if (!it) return;
    const tanda = corriendo = { it, req: null, cancelado: false };
    Object.assign(it, { state: 'sending', sent: 0, error: null });
    cambio();
    try {
      await mandar(tanda);
      Object.assign(it, { state: 'done', sent: it.size, t: Date.now(), buf: null });
    } catch (err) {
      it.state = tanda.cancelado ? 'canceled' : 'failed';
      it.error = tanda.cancelado ? null : err.code || 'failed';
    }
    corriendo = null;
    cambio();
    seguir();
  }

  async function mandar(tanda) {
    const { it } = tanda;
    const destino = await ubicar({ aFondo: true });
    if (tanda.cancelado) throw new Falla('canceled');
    // El tamaño de ahora: pudo cambiar mientras esperaba su turno.
    if (it.src) {
      const st = await fsp.stat(it.src).catch(() => null);
      if (!st?.isFile()) throw new Falla('gone');
      it.size = st.size;
    }
    if (destino.free != null && it.size + AIRE > destino.free) throw new Falla('no-space');
    if (tanda.cancelado || !otra) throw new Falla('canceled');

    const req = tanda.req = http.request({ host: destino.host, port: destino.port, method: 'POST', path: '/pc/drop',
      agent: false, headers: {
        authorization: `Bearer ${otra.sale}`,
        'content-type': 'application/octet-stream',
        'content-length': it.size,
        'x-umbral-name': encodeURIComponent(it.name),
      } });
    req.setTimeout(QUIETO_MS, () => req.destroy(new Falla('offline')));
    const respuesta = new Promise((resolve, reject) => {
      req.on('error', reject);
      req.on('response', (res) => {
        res.resume();
        res.on('error', reject);
        res.on('end', () => (res.statusCode === 200 ? resolve() : reject(new Falla(res.statusCode === 401 ? 'unlinked' : 'failed'))));
      });
    });
    respuesta.catch(() => {});   // si corta la subida, el error es el de abajo
    const contar = new Transform({ transform(c, _e, cb) { it.sent += c.length; cambio(); cb(null, c); } });
    try {
      if (it.size === 0) req.end();
      // `end`: si el archivo creció recién, va lo que se anunció y nada más.
      else if (it.src) await pipeline(fs.createReadStream(it.src, { end: it.size - 1, highWaterMark: 256 * 1024 }), contar, req);
      else await pipeline(async function* () { yield it.buf; }, contar, req);
      await respuesta;
    } catch (err) {
      req.destroy();
      if (err instanceof Falla) throw err;
      throw new Falla(['EBUSY', 'EPERM', 'EACCES', 'ENOENT'].includes(err.code) ? 'unreadable' : 'cut', err.message);
    }
  }

  function cancelar(id) {
    const it = envios.find((e) => e.id === id);
    if (!it) return;
    if (corriendo?.it === it) { corriendo.cancelado = true; corriendo.req?.destroy(); }
    else if (it.state === 'queued') { it.state = 'canceled'; cambio(); }
  }

  function cancelarTodo() { for (const e of envios) cancelar(e.id); envios = []; }

  function reintentar(id) {
    const it = envios.find((e) => e.id === id);
    if (!it || !['failed', 'canceled'].includes(it.state)) return;
    Object.assign(it, { state: 'queued', sent: 0, error: null });
    cambio();
    seguir();
  }

  const activo = (e) => e.state === 'queued' || e.state === 'sending';
  function quitar(id) {
    envios = envios.filter((e) => activo(e) || (id != null && e.id !== id));
    cambio();
  }

  // --------------------------------------------------------------- recibir

  const json = (res, code, obj) => {
    res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', connection: 'close' });
    res.end(JSON.stringify(obj));
  };

  async function leerJson(req, max = MAX_JSON) {
    const partes = [];
    let total = 0;
    for await (const c of req) {
      total += c.length;
      if (total > max) throw new Falla('too-big');
      partes.push(c);
    }
    try { return JSON.parse(Buffer.concat(partes).toString('utf8')) || {}; } catch { return {}; }
  }

  async function recibir(req, res) {
    const largo = Number(req.headers['content-length']);
    if (!Number.isSafeInteger(largo) || largo < 0) return json(res, 411, { ok: false, error: 'length' });
    let wanted = '';
    try { wanted = decodeURIComponent(req.headers['x-umbral-name'] || ''); } catch { /* nombre roto */ }
    const tmp = path.join(llegandoDir, `${crypto.randomBytes(8).toString('hex')}.parte`);
    req.setTimeout(QUIETO_MS, () => req.destroy());
    try {
      await pipeline(req, fs.createWriteStream(tmp, { flags: 'wx' }));
      if ((await fsp.stat(tmp)).size !== largo) throw new Falla('cut');
      const name = await ponerNombre(tmp, inboxDir, cleanName(wanted) || 'file.bin');
      const ahora = new Date();
      await fsp.utimes(path.join(inboxDir, name), ahora, ahora).catch(() => {});
      json(res, 200, { ok: true, name });
      onFile?.(name, otra?.name || '');
    } catch (err) {
      await fsp.rm(tmp, { force: true }).catch(() => {});
      if (!res.headersSent && !res.destroyed) json(res, 500, { ok: false, error: err.code || 'failed' });
    }
  }

  async function espacio() {
    try { const s = await fsp.statfs(inboxDir); return s.bavail * s.bsize; } catch { return null; }
  }

  /* Todo lo de /pc/*. La llave del celu acá no abre nada. */
  async function atender(req, res, url) {
    const p = url.pathname;
    if (req.method === 'GET' && p === '/pc/hello') {
      const n = url.searchParams.get('n') || '';
      return json(res, 200, { ok: true, app: 'umbral', name: nombre, run: corrida, code: codigoVivo(),
        ...(otra && /^[0-9a-f]{32}$/.test(n) ? { proof: firma(otra.entra, n) } : {}) });
    }
    if (req.method === 'POST' && p === '/pc/link') {
      const b = await leerJson(req);
      if (!esLlave(b.key)) return json(res, 400, { ok: false, error: 'bad-body' });
      const r = codigo.redeem(b.code);
      if (!r.ok) {
        // Cinco errores anulan el código: deja de anunciarse.
        if (r.error === 'no-pairing') codigoHasta = 0;
        return json(res, r.error === 'bad-code' ? 403 : 409, { ok: false, error: r.error });
      }
      codigoHasta = 0;
      const entra = nuevaLlave();
      const desde = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
      cancelarTodo();
      estado = 'conectada';
      await guardar({ name: String(b.name || desde).slice(0, 60), port: limpiarPuerto(b.port), entra, sale: b.key,
        hosts: limpiarHosts([desde, ...(Array.isArray(b.hosts) ? b.hosts : [])]) });
      json(res, 200, { ok: true, key: entra, name: nombre, hosts: ips() });
      return chat?.vincular(otra.name);
    }

    // De acá para abajo, solo la PC vinculada.
    const m = /^Bearer\s+(\S+)/i.exec(req.headers.authorization || '');
    if (!otra || !igual(m?.[1], otra.entra)) return json(res, 401, { ok: false, error: 'unauthorized' });

    // Está prendida, y en esta dirección: si tiene mensajes esperando, salen.
    const aca = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
    if (IPV4.test(aca) && !otra.hosts.includes(aca)) await guardar({ ...otra, hosts: limpiarHosts([aca, ...otra.hosts]) });
    if (p !== '/pc/unlink') chat?.despertar();

    if (req.method === 'POST' && p === '/pc/chat' && chat) {
      const de = otra.name;
      const b = await leerJson(req, MAX_CUERPO);
      // Un cuerpo roto no se contesta con un «ok»: allá lo darían por entregado.
      if (!Array.isArray(b.send)) return json(res, 400, { ok: false, error: 'bad-body' });
      await chat.recibir(b, de);
      return json(res, 200, { ok: true });
    }
    if (req.method === 'GET' && p === '/pc/state') return json(res, 200, { ok: true, name: nombre, hosts: ips(), free: await espacio() });
    if (req.method === 'POST' && p === '/pc/drop') return recibir(req, res);
    if (req.method === 'POST' && p === '/pc/unlink') {
      cancelarTodo();
      await guardar(null);
      return json(res, 200, { ok: true });
    }
    return json(res, 404, { ok: false, error: 'not-found' });
  }

  return {
    atender,
    get: () => ({ linked: !!otra, name: otra?.name || '', status: estado, items: envios.map(ver) }),
    mostrarCodigo, cancelarCodigo, vincular, desvincular, revisar,
    agregar, cancelar, reintentar, quitar,
    pedir: pedirle, vinculada: () => !!otra,   // para chat.conectar(), con el servidor ya escuchando
    ocupado: () => envios.some(activo),
  };
}

module.exports = { createEnlace };
