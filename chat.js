// Umbral — el chat con la otra PC (1.2)
// Notas, links y recordatorios de una PC a la otra, por el enlace de enlace.js.
// El celu no lo ve: no tiene ni ruta ni llave para llegar acá.
//
// · Las dos guardan el historial entero (chat.json). Lo escrito con la otra
//   apagada queda esperando y sale solo cuando aparece: al revés que los
//   archivos, dejarle algo a una PC apagada es justamente el uso.
// · Cada mensaje lleva un id al azar: si la respuesta se pierde y se manda de
//   nuevo, no se duplica.
// · Borrar borra en las dos. De lo borrado se recuerda el id un tiempo, para
//   que un reenvío atrasado no lo traiga de vuelta.
// · El orden es la hora de quien escribió. Si el reloj de una atrasa, su
//   respuesta igual va después de lo que contesta (ver `horaNueva`).
// · Lo recibido se escribe en el disco antes de contestar que llegó.

const crypto = require('crypto');

const MAX_TEXTO = 20000;
const MAX_TANDA = 200 * 1024;         // lo que va en un pedido (allá se aceptan hasta MAX_CUERPO)
const MAX_CUERPO = 1024 * 1024;
const REINTENTO_MS = 15 * 1000;       // con algo esperando
const LATIDO_MS = 60 * 1000;          // sin nada: para que la otra sepa que esta está prendida
const RESPIRO_MS = 2000;              // entre dos intentos que dispara la otra

const esId = (id) => typeof id === 'string' && /^[0-9a-f]{24}$/.test(id);
const limpiar = (t) => String(t ?? '').replace(/\r\n?/g, '\n').replace(/^\s*\n/, '').trimEnd();

/**
 * `load()`/`save(datos)`: el historial, en disco. `onChange()`: cambió algo que
 * se ve. `onMessages(nuevos, desde)`: llegaron mensajes.
 * Después hay que darle el enlace con `conectar({ pedir, revisar, vinculada })`.
 */
async function createChat({ load, save, onChange, onMessages, reintento = REINTENTO_MS, latido = LATIDO_MS, respiro = RESPIRO_MS }) {
  const d = (await load()) || {};
  let mensajes = (Array.isArray(d.mensajes) ? d.mensajes : []).filter((m) => esId(m?.id) && typeof m.text === 'string');
  let porBorrar = (d.porBorrar || []).filter(esId);   // borrados acá, falta avisarle a la otra
  let borrados = (d.borrados || []).filter(esId);
  let con = d.con || '';                              // con qué PC es lo que está esperando
  let vieja = false;                                  // la otra tiene una Umbral sin chat
  let enlace = null;

  const guardar = () => save({ mensajes, porBorrar, borrados, con });
  const cambio = () => onChange?.();
  const ordenar = () => mensajes.sort((a, b) => a.t - b.t || (a.id < b.id ? -1 : 1));
  const horaNueva = () => Math.max(Date.now(), (mensajes.at(-1)?.t || 0) + 1);
  const esperando = () => mensajes.filter((m) => m.mine && m.state === 'waiting');
  const pendiente = () => porBorrar.length > 0 || esperando().length > 0;

  function sacar(ids) {
    const fuera = new Set(ids);
    const n = mensajes.length;
    mensajes = mensajes.filter((m) => !fuera.has(m.id));
    borrados = [...new Set([...borrados, ...ids])].slice(-2000);
    return n !== mensajes.length;
  }

  // ---------------------------------------------------------------- de acá

  async function mandar(text) {
    const t = limpiar(text);
    if (!t) return null;
    if (t.length > MAX_TEXTO) throw Object.assign(new Error('too-long'), { code: 'too-long' });
    if (!enlace?.vinculada()) throw Object.assign(new Error('not-linked'), { code: 'not-linked' });
    const m = { id: crypto.randomBytes(12).toString('hex'), text: t, t: horaNueva(), mine: true, state: 'waiting' };
    mensajes.push(m);
    cambio();
    await guardar();
    entregar({ aFondo: true });
    return m.id;
  }

  async function borrar(ids) {
    const estan = new Set(mensajes.map((m) => m.id));
    const fuera = (ids || []).filter((id) => estan.has(id));
    if (!fuera.length) return;
    sacar(fuera);
    porBorrar.push(...fuera);
    cambio();
    await guardar();
    entregar();
  }

  async function leer() {
    const sin = mensajes.filter((m) => m.unread);
    if (!sin.length) return;
    for (const m of sin) delete m.unread;
    cambio();
    await guardar();
  }

  // --------------------------------------------------------------- entregar

  let enCurso = false;
  let otraVez = null;   // lo pidieron mientras se entregaba
  let ultimo = 0;

  async function entregar({ aFondo = false } = {}) {
    if (!enlace?.vinculada() || !pendiente()) return;
    if (enCurso) { otraVez = { aFondo: aFondo || !!otraVez?.aFondo }; return; }
    enCurso = true;
    ultimo = Date.now();
    let bien = true;
    try {
      while (pendiente() && enlace.vinculada()) {
        const send = [];
        let peso = 0;
        for (const { id, text, t } of esperando()) {
          peso += Buffer.byteLength(JSON.stringify(text)) + 80;
          if (send.length && (peso > MAX_TANDA || send.length >= 500)) break;
          send.push({ id, text, t });
        }
        const del = porBorrar.slice(0, 2000);
        await enlace.pedir('/pc/chat', { send, del }, { aFondo });
        const idos = new Set(send.map((m) => m.id));
        const avisados = new Set(del);
        for (const m of mensajes) if (m.mine && idos.has(m.id)) m.state = 'delivered';
        porBorrar = porBorrar.filter((id) => !avisados.has(id));
        vieja = false;
        cambio();
        await guardar();
      }
    } catch (err) {
      bien = false;
      const v = err.code === 'old';
      if (v !== vieja) { vieja = v; cambio(); }
    }
    enCurso = false;
    const o = otraVez;
    otraVez = null;
    // Si falló, se reintenta enseguida solo si en el medio se escribió algo más.
    if (o && (bien || o.aFondo)) entregar(o);
  }

  /* La otra acaba de hablar: está prendida. El respiro corta un ida y vuelta
     sin fin si las dos tienen algo que no logran entregar. */
  let despertador = null;
  function despertar() {
    if (despertador || !pendiente()) return;
    despertador = setTimeout(() => { despertador = null; entregar(); }, Math.max(0, ultimo + respiro - Date.now()));
    despertador.unref?.();
  }

  // ---------------------------------------------------------------- de allá

  /* Lo que manda la otra (POST /pc/chat). Contesta recién con todo guardado. */
  async function recibir(b, desde) {
    const del = (Array.isArray(b.del) ? b.del : []).filter(esId);
    const ya = new Set([...mensajes.map((m) => m.id), ...borrados, ...del]);
    const nuevos = [];
    for (const m of Array.isArray(b.send) ? b.send : []) {
      if (!esId(m?.id) || ya.has(m.id) || typeof m.text !== 'string') continue;
      const text = limpiar(m.text).slice(0, MAX_TEXTO);
      if (!text) continue;
      ya.add(m.id);
      // Una hora disparatada (más de un día adelante) dejaría todo lo demás arriba.
      const t = Number.isFinite(m.t) && m.t > 0 && m.t < Date.now() + 864e5 ? m.t : horaNueva();
      nuevos.push({ id: m.id, text, t, mine: false, unread: true });
    }
    const salio = del.length > 0 && sacar(del);
    // Las dos borraron lo mismo: ya no hay nada que avisarle.
    if (del.length) porBorrar = porBorrar.filter((id) => !del.includes(id));
    mensajes.push(...nuevos);
    ordenar();
    if (nuevos.length || salio) cambio();
    await guardar();
    if (nuevos.length) onMessages?.(nuevos, desde);
  }

  /* Un vínculo nuevo. Lo que esperaba a otra PC no se le manda a esta: queda
     en el historial como no enviado. */
  async function vincular(nombre) {
    vieja = false;
    if (con && con !== nombre) {
      for (const m of esperando()) m.state = 'unsent';
      porBorrar = [];
    }
    con = nombre;
    cambio();
    await guardar();
    ultimo = Date.now();   // la otra todavía está terminando de guardar el vínculo
    despertar();
  }

  // --------------------------------------------------------------- el reloj

  const relojes = [];
  function conectar(e) {
    enlace = e;
    if (!con && e.vinculada()) con = e.get().name;   // vinculadas desde la 1.1
    const tic = (fn, ms) => { const r = setInterval(fn, ms); r.unref?.(); relojes.push(r); };
    tic(() => entregar(), reintento);
    tic(() => { if (!pendiente()) enlace.revisar(); }, latido);
    // Al prenderse: esta entrega lo suyo, y la otra se entera de que está.
    if (pendiente()) entregar(); else enlace.revisar();
  }

  return {
    conectar, mandar, borrar, leer, recibir, despertar, vincular,
    get: () => ({ messages: mensajes.map((m) => ({ ...m })), old: vieja }),
    cerrar: () => { relojes.forEach(clearInterval); clearTimeout(despertador); enlace = null; },
  };
}

module.exports = { createChat, MAX_CUERPO, MAX_TEXTO };
