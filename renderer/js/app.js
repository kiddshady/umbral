/* ═══════════════════════════════════════════════════════════════════════════
   UMBRAL — renderer
   Cinco vistas en el rail: Recibidas (teléfono → PC), Para el celu (PC →
   teléfono), el Notepad, un texto de paso que comparten la PC, el celu y CC,
   la otra PC (1.1), un puente aparte del celu, y el Chat con ella (1.2). Las piezas son de Opal (desde la 0.13; antes, de Onyx): el router hace
   el fundido entre ellas, reconcile() pone la galería al día tarjeta por
   tarjeta, y menú, modal, toast y tooltip son los overlays del framework. Lo
   propio de Umbral es el visor, el QR, el velo de arrastrar y la tarjeta de
   actualización.
   ═══════════════════════════════════════════════════════════════════════════ */

import { Icons } from './icons.js';
import { Tooltip, Toast, Menu, FieldMenu, Modal } from './overlays.js';
import Router from './router.js';
import { initClickFlash, initScrollFades, raf2, exit, swap, numero, frase, reconcile, stagger, deslizarAncho, celda, roll, contador, ocupar, valor } from './motion.js';
import { esc, paint, head, mark, status, attempt, colorToken } from './ui.js';
import { Shell, Composer } from './shell.js';
import { fmtBytes, fmtClock, plural, locale } from './format.js';

// En inglés, pero con el día antes del mes y el reloj de 24 horas.
locale.tag = 'en-GB';

const api = window.umbral;
const win = window.opal.win;
const $ = (id) => document.getElementById(id);
const layer = () => $('op-layer');

/* ══ Íconos propios ══════════════════════════════════════════════════════════
   Misma receta que el set base: grilla de 16, contenido entre 1.8 y 14.2,
   trazo de .op-icon. El arco tiene que coincidir con el splash del index.html
   y con la marca de la titlebar. */
Icons.add({
  arch: '<path d="M3.67 13.67v-6a4.33 4.33 0 0 1 8.66 0v6"/><path d="M8 7.33v6.34"/>',
  qr: '<rect x="2.2" y="2.2" width="4.6" height="4.6" rx=".8"/><rect x="9.2" y="2.2" width="4.6" height="4.6" rx=".8"/>'
    + '<rect x="2.2" y="9.2" width="4.6" height="4.6" rx=".8"/><path d="M9.4 9.4h1.8v1.8H9.4z"/>'
    + '<path d="M13.6 9.4v.01M9.4 13.6h.01M11.9 11.9h.01M13.6 13.6v.01"/>',
  phoneDown: '<rect x="4.4" y="1.8" width="7.2" height="12.4" rx="1.7"/><path d="M8 5v4.6"/><path d="M6 7.7l2 2 2-2"/>',
  sweep: '<circle cx="8" cy="8" r="5.8"/><path d="M5.5 8.1l1.7 1.7 3.3-3.6"/>',
  exportar: '<path d="M8 2v7.2"/><path d="M5 5l3-3 3 3"/><path d="M3.3 8.7v3.9a1.4 1.4 0 0 0 1.4 1.4h6.6a1.4 1.4 0 0 0 1.4-1.4V8.7"/>',
  quitar: '<circle cx="8" cy="8" r="6"/><path d="M5.3 8h5.4"/>',
  sizeSm: '<rect x="5" y="5" width="6" height="6" rx="1.2"/>',
  sizeLg: '<rect x="2.5" y="2.5" width="11" height="11" rx="2"/>',
  // Una hoja con renglones: el Notepad.
  notepad: '<rect x="3.2" y="1.8" width="9.6" height="12.4" rx="1.6"/><path d="M5.6 5.4h4.8M5.6 8h4.8M5.6 10.6h2.8"/>',
  // Una laptop: la otra PC.
  pc: '<rect x="3" y="3" width="10" height="7.4" rx="1.3"/><path d="M1.8 13h12.4"/>',
  // Un globo con dos renglones: el Chat.
  chat: '<path d="M4 2.6h8a1.8 1.8 0 0 1 1.8 1.8v5a1.8 1.8 0 0 1-1.8 1.8H7.6l-3 2.6v-2.6H4a1.8 1.8 0 0 1-1.8-1.8v-5A1.8 1.8 0 0 1 4 2.6z"/><path d="M5.2 5.8h5.6M5.2 8.2h3.4"/>',
  // Radiación: el botón nuclear. Este va relleno, como los puntos macizos.
  nuke: ['', ' transform="rotate(120 8 8)"', ' transform="rotate(240 8 8)"']
    .map((t) => `<path fill="currentColor" stroke="none"${t} d="M6.6 5.57 5 2.81a6 6 0 0 1 6 0L9.4 5.57a2.8 2.8 0 0 0-2.8 0z"/>`).join('')
    + '<circle cx="8" cy="8" r="1.4" fill="currentColor" stroke="none"/>',
});

/* ══ Datos ═══════════════════════════════════════════════════════════════════
   Un espejo en memoria: las vistas se dibujan desde acá y nunca piden datos
   para pintarse. El proceso principal avisa lo que llega y lo que se baja. */

const S = {
  inbox: [],    // recibidas: { name, url, size, mtime, image } — la más nueva primero
  out: [],      // para el celu: { name, url, size, mtime, image, delivered }
  pc: { linked: false, name: '', status: 'buscando', items: [] },   // la otra PC
  chat: { messages: [], old: false },   // los mensajes con ella, del más viejo al más nuevo
  chatVer: 200,         // cuántos se dibujan; «Show earlier» suma más
  chatFuera: new Set(),   // borrados que todavía se pueden deshacer
  url: '',
  qr: '',
  thumb: 220,   // px de las miniaturas; se cambia con el slider y queda en settings
  booting: true,
  // El Notepad: un espejo de notepad.txt, que es del main.
  notepad: '',
  notepadDesde: null, // { desde, t }: el último cambio que vino de afuera, para decirlo abajo
  notepadSel: null,   // { start, end, scroll } al irse de la vista, para volver al mismo lugar
  notepadLetra: 12,   // px; se cambia con Ctrl + / Ctrl - / Ctrl 0 y queda en settings
  notepadLetraT: 0,   // cuándo se cambió, para decirlo abajo un rato
  notepadAviso: null, // { texto, t }: algo que se hizo con una tecla (Ctrl+K), para decirlo abajo un rato
  buscado: '',         // lo último que se buscó con Ctrl+F: vuelve al abrir de nuevo
};

const fmtWhen = (ms) => `${fmtClock(ms)} · ${new Date(ms).toLocaleDateString(locale.tag, { day: '2-digit', month: '2-digit' })}`;
const extOf = (n) => (n.includes('.') ? n.split('.').pop().slice(0, 5).toUpperCase() : 'FILE');

/* ══ Acciones ════════════════════════════════════════════════════════════════ */

/* Lo que no tiene vuelta atrás arranca con el foco en Cancelar: un Enter que
   venía para otra cosa no purga nada. El Modal.confirm de Opal enfoca el que
   confirma; el de Onyx, que usaba Umbral hasta la 0.12, era así. */
const confirmar = ({ title, sub, confirmLabel, danger = false }) => Modal.show({
  title,
  sub,
  actions: [
    { label: 'Cancel', value: false, autofocus: danger },
    { label: confirmLabel, value: true, variant: danger ? 'danger-solid' : 'primary', autofocus: !danger },
  ],
}).then((v) => v === true);

// Una imagen se copia como imagen; lo demás, como archivo (se pega en una
// carpeta o en Claude, como un Ctrl+C del Explorador).
async function copiar(fn) {
  const res = await attempt(fn, { errorTitle: "Couldn't copy" });
  if (!res) return;
  if (res.ok) Toast.show({ title: 'Copied to clipboard', icon: 'copy', duration: 2600 });
  else Toast.error("Couldn't copy", "Windows didn't allow the file on the clipboard.");
}

async function abrir(fn) {
  const res = await attempt(fn, { errorTitle: "Couldn't open" });
  if (res && !res.ok) Toast.error("Couldn't open", 'The file is no longer in the folder.');
}

async function exportar(fn) {
  const res = await attempt(fn, { errorTitle: "Couldn't export" });
  if (!res || res.canceled) return;
  if (res.ok) Toast.show({ title: 'Exported', text: res.name, icon: 'exportar', duration: 3200 });
  else Toast.error("Couldn't export", "Couldn't write the copy to that folder.");
}

function removeIn(name) {
  S.inbox = S.inbox.filter((i) => i.name !== name);
  sync('recibidas');
  quitar(() => api.recibidas.remove(name), "Couldn't delete the file", 'recibidas');
}

/* La tarjeta se va enseguida; si el archivo no se pudo quitar, vuelve. */
async function quitar(fn, errorTitle, v) {
  if (await attempt(async () => { await fn(); return true; }, { errorTitle })) return;
  if (v === 'celu') S.out = await api.outbox.list().catch(() => S.out);
  else S.inbox = await api.recibidas.list().catch(() => S.inbox);
  sync(v);
}

function removeOut(name) {
  S.out = S.out.filter((i) => i.name !== name);
  sync('celu');
  quitar(() => api.outbox.remove(name), "Couldn't remove the file", 'celu');
}

function addIn(item) {
  if (S.inbox.some((i) => i.name === item.name)) return;
  S.inbox.unshift(item);
  sync('recibidas');
}

function addOut(items, { focus = false } = {}) {
  let n = 0;
  for (const item of items) {
    if (S.out.some((i) => i.name === item.name)) continue;
    S.out.unshift(item);
    n++;
  }
  if (!n) return;
  if (focus || Router.name !== 'celu') go('celu');
  sync('celu');
  Toast.show({ title: `${plural(n, 'file', 'files')} added to Sent`, icon: 'phoneDown', duration: 3200 });
}

async function addFiles(files) {
  if (!files.length) return;
  if (aPc()) return mandarPc(() => api.pc.addFiles(files), ['Nothing was added', 'Only files can be sent, not folders.']);
  const added = await attempt(() => api.outbox.addFiles(files), { errorTitle: "Couldn't add the files" });
  if (!added) return;
  if (!added.length) Toast.error('Nothing was added', 'Only files can be sent, not folders.');
  addOut(added, { focus: true });
}

/* ══ Menús ═══════════════════════════════════════════════════════════════════
   El mismo menú sirve para la miniatura y para la foto agrandada. Se abre en
   el cursor: el ancla es un punto invisible ahí. Lo que no es imagen suma
   Abrir arriba de todo: no tiene visor, se abre con su programa. */

function menuAt(x, y, items) {
  return Menu.showAt(x, y, items);
}

const itemAbrir = (fn) => ({ label: 'Open', icon: 'file', onSelect: () => abrir(fn) });

function menuIn(item) {
  return [
    ...(item.image ? [] : [itemAbrir(() => api.recibidas.open(item.name))]),
    { label: 'Copy', icon: 'copy', onSelect: () => copiar(() => api.recibidas.copy(item.name)) },
    { label: 'Export', icon: 'exportar', onSelect: () => exportar(() => api.recibidas.export(item.name)) },
    { sep: true },
    { label: 'Delete', icon: 'trash', danger: true, onSelect: () => { closeLightbox(); removeIn(item.name); } },
  ];
}

function menuOut(item) {
  return [
    ...(item.image ? [] : [itemAbrir(() => api.outbox.open(item.name))]),
    { label: 'Copy', icon: 'copy', onSelect: () => copiar(() => api.outbox.copy(item.name)) },
    { label: 'Export', icon: 'exportar', onSelect: () => exportar(() => api.outbox.export(item.name)) },
    { sep: true },
    { label: 'Remove from Sent', icon: 'quitar', danger: true, onSelect: () => { closeLightbox(); removeOut(item.name); } },
  ];
}

/* ══ Visor ═══════════════════════════════════════════════════════════════════ */

let lightbox = null;

function openLightbox(url, items) {
  closeLightbox();
  const el = document.createElement('div');
  el.className = 'ub-lightbox';
  el.innerHTML = `<img src="${esc(url)}" alt="">`;
  el.__vuelve = document.activeElement;
  layer().appendChild(el);
  lightbox = el;

  // Si el click afuera solo vino a cerrar un menú, no cierra también el visor.
  let menuAbierto = false;
  el.addEventListener('pointerdown', () => { menuAbierto = Menu.isOpen; });
  el.addEventListener('click', () => { if (!menuAbierto) closeLightbox(); });
  el.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    menuAt(e.clientX, e.clientY, items());
  });
}

function closeLightbox() {
  if (!lightbox) return;
  const el = lightbox;
  lightbox = null;
  if (el.__vuelve?.isConnected) el.__vuelve.focus({ preventScroll: true });
  exit(el, { fallback: 260 });
}

/* ══ Las vistas ══════════════════════════════════════════════════════════════
   Cada una pinta su scroll con la grilla, o el vacío. La grilla se llena con
   reconcile(): las tarjetas tienen clave (el nombre del archivo), así que lo
   que llega en vivo entra, lo que se borra se esfuma desde donde estaba, y el
   resto se corre a su lugar nuevo. */

// La foto, o la ficha con la extensión y el nombre: igual en las dos vistas.
const cardBody = (item) => (item.image
  ? `<img src="${esc(item.url)}" alt="" loading="lazy" draggable="false">`
  : `<div class="ub-file">${Icons.svg('file')}
      <span class="ub-file__ext">${esc(extOf(item.name))}</span>
      <span class="ub-file__name op-truncate op-copyable">${esc(item.name)}</span>
    </div>`);

function cardIn(item) {
  return `<figure class="ub-card${item.image ? '' : ' ub-card--file'}" tabindex="0">
    ${cardBody(item)}
    <figcaption class="ub-card__time">${esc(fmtWhen(item.mtime))}</figcaption>
  </figure>`;
}

const pillHTML = (item) => (item.delivered
  ? `${Icons.svg('check')}<span>Downloaded</span>`
  : `${mark('running')}<span>Waiting</span>`);

function cardOut(item) {
  const cls = `ub-card${item.image ? '' : ' ub-card--file'}${item.delivered ? ' is-delivered' : ''}`;
  return `<figure class="${cls}" tabindex="0">
    ${cardBody(item)}
    <span class="ub-pill" data-delivered="${item.delivered ? 1 : 0}">${pillHTML(item)}</span>
    <figcaption class="ub-card__time">${esc(fmtWhen(item.mtime))}</figcaption>
  </figure>`;
}

/* Una tarjeta de «Para el celu» que pasó a bajada: la clase corre con su
   transición (el filtro que la apaga) y la píldora hace un relevo. */
function updateOut(el, { it }) {
  el.classList.toggle('is-delivered', !!it.delivered);
  const pill = el.querySelector(':scope > .ub-pill');
  const d = it.delivered ? '1' : '0';
  if (pill && pill.dataset.delivered !== d) {
    pill.dataset.delivered = d;
    /* La píldora ajusta su ancho al rótulo nuevo mientras los rótulos se
       cruzan adentro, recortados por ella: el que se va nunca se sale. Está
       anclada a la derecha, así que crece y se achica hacia la izquierda sin
       correr nada (oct 2026; antes el fondo se achicaba de golpe y el rótulo
       viejo desbordaba). */
    deslizarAncho(pill, () => swap(pill, pillHTML(it), { relevo: true }));
  }
}

const VIEWS = {
  recibidas: {
    title: 'Received',
    get sub() { return S.pc.linked ? `From your phone and ${S.pc.name}` : 'Files sent from your phone'; },
    list: () => S.inbox,
    card: cardIn,
    menu: menuIn,
    open: (name) => api.recibidas.open(name),
    empty: () => `
      <div class="op-empty ub-empty">${Icons.svg('arch')}
        <div class="op-empty__title">Nothing received</div>
        <div class="op-empty__text">Files shared from your phone${S.pc.linked ? ` or sent from ${esc(S.pc.name)}` : ''} show up here.</div>
        ${S.url ? `<span class="ub-empty__addr op-copyable">${esc(S.url)}</span>` : ''}
      </div>`,
  },
  celu: {
    title: 'Sent',
    sub: 'Files waiting for your phone',   // corto: en dos renglones baja los botones del encabezado
    list: () => S.out,
    card: cardOut,
    menu: menuOut,
    open: (name) => api.outbox.open(name),
    update: updateOut,
    empty: () => `
      <div class="op-empty ub-empty">${Icons.svg('phoneDown')}
        <div class="op-empty__title">Nothing waiting</div>
        <div class="op-empty__text">Drag files here, paste an image with Ctrl+V, or use
          <strong>Send to <span class="ub-empty__inline">${Icons.svg('chevronRight')}</span> Umbral</strong>
          in File Explorer. On your phone they show up in the <strong>Receive</strong> tab of:</div>
        ${S.url ? `<span class="ub-empty__addr op-copyable">${esc(S.url)}</span>` : ''}
      </div>`,
  },
};

const items = (v) => VIEWS[v].list().map((it) => ({ key: it.name, html: VIEWS[v].card(it), it }));

/* Las herramientas de cada vista van en su encabezado, a la derecha del
   título: viven y mueren con el pintado. Los tooltips que cambian con el
   estado (apagado, por qué) los pone updateChrome(). */
const iconBtn = (id, icon, tip, cls = '') =>
  `<button class="op-iconbtn ${cls}" id="${id}" data-tip="${esc(tip)}" data-tip-side="bottom"><i data-icon="${icon}"></i></button>`;
const SEP = '<span class="op-vr ub-vr"></span>';
const SIZE = `<div class="ub-size" data-tip="Thumbnail size" data-tip-side="bottom">
  <i data-icon="sizeSm"></i>
  <input type="range" class="op-slider" id="thumb-size" min="0" step="1" aria-label="Thumbnail size">
  <i data-icon="sizeLg"></i>
</div>`;
/* Casillas fijas (oct 2026): la carpeta va SIEMPRE última, y a su izquierda
   una zona del ancho de las herramientas más anchas de las tres vistas. Así
   lo que dos vistas comparten (la carpeta, el tamaño y la purga entre
   Recibidas y Para el celu) queda en el mismo píxel, y el fundido del cambio
   de vista solo cruza lo que cambia. Antes la carpeta cambiaba de punta al ir
   y volver del Notepad y los botones se cruzaban en lugares distintos: Fran
   lo veía como «botones saltando». */
const TOOLS = {
  recibidas: () => `${SIZE}${SEP}${iconBtn('btn-nuke', 'nuke', 'Delete all', 'ub-nuke')}`,
  celu: () => `${iconBtn('btn-add', 'plus', 'Add files')}${iconBtn('btn-sweep', 'sweep', 'Remove downloaded')}${SEP}${SIZE}${SEP}`
    + `${iconBtn('btn-nuke', 'nuke', 'Remove all', 'ub-nuke')}`,
  // Limpiar y Copiar todo van arriba: abajo a la derecha caen los toasts.
  notepad: () => `<button class="op-btn op-btn--ghost op-btn--sm" id="note-clear"><i data-icon="trash"></i> Clear</button>
    <button class="op-btn op-btn--secondary op-btn--sm" id="note-copy"><i data-icon="copy"></i> Copy all</button>`,
  pc: () => `${iconBtn('btn-pc-add', 'plus', 'Add files')}${iconBtn('btn-pc-sweep', 'sweep', 'Clear finished')}`,
};
// El Chat no tiene carpeta: lo suyo va en ese lugar.
const CHAT_TOOL = iconBtn('btn-chat-nuke', 'nuke', 'Delete all messages', 'ub-nuke');
const CARPETA = {
  recibidas: 'Open the Received folder',
  celu: 'Open the Sent folder',
  notepad: 'Show notepad.txt in its folder',
  pc: 'Open the Received folder',
};
/* La zona es una celda (.op-celda): las herramientas de las otras vistas
   están ahí, apagadas, sin ids y fuera del foco, solo para que la zona mida
   lo de la más ancha. */
const DESHACER = () => `<span class="ub-deshacer" id="chat-undo" role="status"${borrando.size ? '' : ' hidden'}>
    <span id="chat-undo-n">${borradosTxt()}</span><button class="op-btn op-btn--secondary op-btn--sm" id="btn-chat-undo">Undo</button></span>`;
const tools = (v) => `<span class="op-celda op-celda--end ub-zona">${v === 'chat' ? DESHACER() : ''}${Object.keys(TOOLS).map((k) => (k === v
  ? `<span>${TOOLS[k]()}</span>`
  : `<span hidden inert aria-hidden="true">${TOOLS[k]().replace(/\sid="[^"]*"/g, '')}</span>`)).join('')}</span>`
  + (v === 'chat' ? CHAT_TOOL : `${SEP}${iconBtn('btn-folder', 'folder', CARPETA[v])}`);

function view(v) {
  const list = VIEWS[v].list();
  paint(`${head({ title: VIEWS[v].title, sub: VIEWS[v].sub, actions: tools(v) })}${list.length
    ? `<div class="op-scroll op-grow"><div class="ub-grid" id="grid"></div></div>`
    : `<div class="op-grow" style="display:grid;place-items:center">${VIEWS[v].empty()}</div>`}`);
  wireHead(v);
  const grid = $('grid');
  if (!grid) return;
  reconcile(grid, items(v), { enter: false, update: VIEWS[v].update, created: (el) => Icons.mount(el) });
  // Solo al arrancar las tarjetas entran escalonadas; al cambiar de vista,
  // la nueva ya está entera y quieta debajo del fundido.
  if (S.booting) { stagger(grid); grid.classList.add('ub-grid--entra'); }
  wireGrid(grid, v);
}

/* La delegación va en la grilla, que muere con el pintado: en #view se
   acumularía un escuchador por visita. */
function wireGrid(grid, v) {
  const itemOf = (card) => card && VIEWS[v].list().find((i) => i.name === card.dataset.key);
  // Una imagen se agranda en el visor; lo demás se abre con su programa.
  const open = (card) => {
    const it = itemOf(card);
    if (!it) return;
    if (it.image) openLightbox(it.url, () => VIEWS[v].menu(it));
    else abrir(() => VIEWS[v].open(it.name));
  };
  grid.addEventListener('click', (e) => open(e.target.closest('.ub-card')));
  grid.addEventListener('contextmenu', (e) => {
    const it = itemOf(e.target.closest('.ub-card'));
    if (!it) return;
    e.preventDefault();
    menuAt(e.clientX, e.clientY, VIEWS[v].menu(it));
  });
  grid.addEventListener('keydown', (e) => {
    const card = e.target.closest('.ub-card');
    if (!card) return;
    if (e.key === 'Enter') { e.preventDefault(); open(card); }
    else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
      e.preventDefault();
      const r = card.getBoundingClientRect();
      menuAt(r.left + r.width / 2, r.top + r.height / 2, VIEWS[v].menu(itemOf(card)));
    }
  });
}

/* ══ El Notepad ═════════════════════════════════════════════════════════════
   Una instancia intermedia para copiar y pegar: un comando, un link, unas
   palabras. Vive en notepad.txt (notepad.js, en el main) y es el mismo que
   ve Umbral Mobile. Lo que se escribe acá sale 250 ms después de la última
   tecla; lo que cambia el celu, o un editor que abra el .txt, llega por
   `notepad:changed` y entra en el lugar, con el cursor junto al mismo texto.
   Si las dos puntas escriben a la vez, gana la última. Limpiar no pregunta:
   el toast trae Deshacer por si fue sin querer. */

let noteTimer = 0;   // distinto de 0 = hay algo escrito acá que todavía no salió

function guardarNotepad({ ya = false } = {}) {
  clearTimeout(noteTimer);
  const sale = () => {
    noteTimer = 0;
    api.notepad.set(S.notepad).catch((err) => Toast.error("Couldn't save the notepad", err.message));
  };
  if (ya) sale();
  else noteTimer = setTimeout(sale, 250);
}

const DESDE = { celu: 'Changed on your phone', cc: 'Changed by Claude Code', archivo: 'Changed in the file' };

const notepadInfo = () => {
  const d = S.notepadDesde;
  // Los avisos de paso (la letra, un Ctrl+K, un cambio de afuera) se dicen un
  // rato; si se pisan, se dice el último.
  const aviso = [
    { t: S.notepadLetraT, dura: 1600, texto: `Font size ${S.notepadLetra} px` },
    S.notepadAviso && { t: S.notepadAviso.t, dura: 1600, texto: S.notepadAviso.texto },
    d && { t: d.t, dura: 2400, texto: DESDE[d.desde] || 'Changed outside Umbral' },
  ].filter((a) => a && Date.now() - a.t < a.dura).sort((a, b) => b.t - a.t)[0];
  if (aviso) return aviso.texto;
  const n = S.notepad.length;
  if (!n) return 'Saves automatically and syncs with your phone';
  const lineas = S.notepad.split('\n').length;
  return `${plural(n, 'character', 'characters')}${lineas > 1 ? ` · ${plural(lineas, 'line', 'lines')}` : ''}`;
};

function syncNotepad() {
  const vacio = !S.notepad;
  const copy = $('note-copy');
  const clear = $('note-clear');
  if (!copy) return;
  copy.disabled = clear.disabled = vacio;
  copy.dataset.tip = vacio ? 'Nothing to copy' : 'Copy all the text';
  clear.dataset.tip = vacio ? 'Already empty' : 'Clear all the text';
  // Sin destello: con cada tecla se reiniciaba y al dejar de escribir se cortaba.
  frase($('note-info'), esc(notepadInfo()), { destello: false });
  for (const fn of alDia) fn();
}

/* Lo que se dibuja encima del campo (el cursor, los números de línea) y hay
   que poner al día cuando el texto cambia por código, sin evento de input. */
let alDia = [];

/* El cursor del Notepad: un bloque de luz con aureola, el mismo de NTX. Un
   textarea no tiene cursor de bloque, así que el nativo va transparente y el
   bloque se dibuja encima. Para saber dónde cae, un espejo invisible con la
   misma letra, el mismo ancho y los mismos cortes de renglón repite el texto
   hasta el cursor, y una marca al final dice la posición. Adentro del bloque
   va la letra que tapa, en oscuro; en la mitad apagada del parpadeo se ve la
   del campo. Con una selección no hay bloque: se ve la selección. */
const ESPEJAR = ['fontFamily', 'fontSize', 'fontWeight', 'letterSpacing', 'lineHeight', 'tabSize',
  'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'whiteSpace', 'overflowWrap', 'wordBreak'];
const LETRA_CURSOR = ['fontFamily', 'fontSize', 'fontWeight', 'letterSpacing'];

function cursorBloque(ta) {
  const caja = ta.parentElement;
  const cur = document.createElement('div');
  cur.className = 'ub-cursor';
  cur.setAttribute('aria-hidden', 'true');
  const letra = document.createElement('span');
  letra.className = 'ub-cursor__letra';
  cur.append(letra);
  const espejo = document.createElement('div');
  espejo.className = 'ub-cursor__espejo';
  espejo.setAttribute('aria-hidden', 'true');
  caja.append(espejo, cur);

  let raf = 0;
  let antes = '';
  const pintar = () => {
    raf = 0;
    if (!ta.isConnected) return;
    const cs = getComputedStyle(ta);
    for (const p of ESPEJAR) espejo.style[p] = cs[p];
    for (const p of LETRA_CURSOR) cur.style[p] = cs[p];
    espejo.style.width = `${ta.clientWidth}px`;

    const v = ta.value;
    const pos = ta.selectionEnd;
    const ch = v[pos];
    const real = ch !== undefined && ch !== '\n';
    espejo.textContent = v.slice(0, pos);
    const marca = document.createElement('span');
    marca.textContent = real ? ch : '​';   // al final de un renglón no hay letra: solo el lugar
    const ancho = document.createElement('span');
    ancho.textContent = '0';                     // mono: todas miden lo mismo
    espejo.append(marca, ancho);

    const fs = parseFloat(cs.fontSize);
    const lh = parseFloat(cs.lineHeight) || fs * 1.6;
    const pad = parseFloat(cs.paddingTop);
    const e = espejo.getBoundingClientRect();
    const m = marca.getBoundingClientRect();
    // El renglón sale de dónde cae la marca; la caja de una letra es más baja
    // que el renglón, así que se toma su centro.
    const renglon = pad + Math.floor((m.top + m.height / 2 - e.top - pad) / lh) * lh;
    const x = ta.offsetLeft + ta.clientLeft + (m.left - e.left);
    const y = ta.offsetTop + ta.clientTop + renglon - ta.scrollTop;
    const w = real ? m.width || ancho.getBoundingClientRect().width : ancho.getBoundingClientRect().width;
    cur.style.transform = `translate(${x}px, ${y}px)`;
    cur.style.width = `${w}px`;
    cur.style.height = `${lh}px`;
    letra.style.lineHeight = `${lh}px`;
    // Vacío: el bloque se para sobre la primera letra del texto de ayuda.
    letra.textContent = real ? ch : (!v && ta.placeholder ? ta.placeholder[0] : '');

    const visible = renglon >= ta.scrollTop - 1 && renglon + lh <= ta.scrollTop + ta.clientHeight + 1;
    const enFoco = document.activeElement === ta && document.hasFocus();
    cur.classList.toggle('is-oculto', ta.selectionStart !== ta.selectionEnd || !visible);
    cur.classList.toggle('is-quieto', !enFoco);
    // Si se movió, el parpadeo vuelve a empezar encendido: mientras se escribe no titila.
    const ahora = `${x},${y},${v.length}`;
    if (enFoco && ahora !== antes) {
      cur.classList.remove('is-latiendo');
      void cur.offsetWidth;
      cur.classList.add('is-latiendo');
    }
    antes = ahora;
  };
  const pedir = () => { if (!raf) raf = requestAnimationFrame(pintar); };

  const eventos = ['input', 'scroll', 'focus', 'blur', 'select'];
  for (const ev of eventos) ta.addEventListener(ev, pedir);
  // La letra cambia de tamaño con transición: al terminar se mide de nuevo.
  ta.addEventListener('transitionend', (e) => { if (e.propertyName === 'font-size') pedir(); });
  document.addEventListener('selectionchange', pedir);
  window.addEventListener('focus', pedir);
  window.addEventListener('blur', pedir);
  const ro = new ResizeObserver(pedir);
  ro.observe(ta);
  document.fonts?.ready.then(pedir);
  alDia.push(pedir);
  pedir();

  Router.onLeave(() => {
    cancelAnimationFrame(raf);
    document.removeEventListener('selectionchange', pedir);
    window.removeEventListener('focus', pedir);
    window.removeEventListener('blur', pedir);
    ro.disconnect();
    alDia = alDia.filter((fn) => fn !== pedir);
  });
}

/* Los números de línea, como en Notepad++: uno por renglón escrito, en la
   primera fila que ocupa (un renglón largo que se parte en dos lleva un solo
   número), y el del renglón donde está el cursor más claro. Van en una
   columna encima del margen izquierdo del campo, que se ensancha con los
   dígitos (dos como mínimo, así no salta del 9 al 10). Dónde cae cada número
   lo mide un espejo con un bloque por renglón. */
function numerosDeLinea(ta) {
  const caja = ta.parentElement;
  const col = document.createElement('div');
  col.className = 'ub-lineas';
  col.setAttribute('aria-hidden', 'true');
  const tira = document.createElement('div');
  tira.className = 'ub-lineas__tira';
  col.append(tira);
  const espejo = document.createElement('div');
  espejo.className = 'ub-cursor__espejo';
  espejo.setAttribute('aria-hidden', 'true');
  caja.append(espejo, col);

  const nums = [];
  let actual = null;
  let medido = '';
  let raf = 0;
  const marcarActual = () => {
    const n = nums[ta.value.slice(0, ta.selectionStart).split('\n').length - 1] || null;
    if (n === actual) return;
    actual?.classList.remove('is-actual');
    n?.classList.add('is-actual');
    actual = n;
  };
  const correr = () => { tira.style.transform = `translateY(${-ta.scrollTop}px)`; };
  const medir = () => {
    raf = 0;
    if (!ta.isConnected) return;
    const lineas = ta.value.split('\n');
    // Tres dígitos de entrada (oct 2026): con dos, al llegar al renglón 100 la
    // columna se ensanchaba y todo el texto saltaba 1ch a la derecha.
    caja.style.setProperty('--ub-note-num', Math.max(3, String(lineas.length).length));
    const cs = getComputedStyle(ta);
    for (const p of LETRA_CURSOR) col.style[p] = cs[p];
    col.style.transform = `translate(${ta.offsetLeft + ta.clientLeft}px, ${ta.offsetTop + ta.clientTop}px)`;
    col.style.height = `${ta.clientHeight}px`;

    const clave = [ta.value, ta.clientWidth, cs.fontSize, cs.paddingLeft].join('|');
    if (clave !== medido) {
      medido = clave;
      for (const p of ESPEJAR) espejo.style[p] = cs[p];
      espejo.style.width = `${ta.clientWidth}px`;
      espejo.replaceChildren(...lineas.map((l) => {
        const d = document.createElement('div');
        d.textContent = l || '​';
        return d;
      }));
      // Primero se leen todas las alturas y después se escribe: intercalarlas
      // obliga a maquetar de nuevo en cada número.
      const tops = [...espejo.children].map((d) => d.offsetTop);
      espejo.replaceChildren();
      const lh = `${parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.6}px`;
      tops.forEach((top, i) => {
        let n = nums[i];
        if (!n) {
          n = document.createElement('div');
          n.className = 'ub-lineas__n';
          n.textContent = i + 1;
          tira.append(n);
          nums.push(n);
        }
        n.style.transform = `translateY(${top}px)`;
        n.style.height = n.style.lineHeight = lh;
      });
      while (nums.length > tops.length) {
        const n = nums.pop();
        if (n === actual) actual = null;
        n.remove();
      }
    }
    marcarActual();
    correr();
  };
  const pedir = () => { if (!raf) raf = requestAnimationFrame(medir); };

  ta.addEventListener('input', pedir);
  ta.addEventListener('scroll', correr);   // en el acto, para que no se atrase un cuadro
  ta.addEventListener('transitionend', (e) => { if (e.propertyName === 'font-size') pedir(); });
  document.addEventListener('selectionchange', marcarActual);
  const ro = new ResizeObserver(pedir);
  ro.observe(ta);
  document.fonts?.ready.then(pedir);
  alDia.push(pedir);
  medir();

  Router.onLeave(() => {
    cancelAnimationFrame(raf);
    document.removeEventListener('selectionchange', marcarActual);
    ro.disconnect();
    alDia = alDia.filter((fn) => fn !== pedir);
  });
}

/* Ctrl+K corta el renglón donde está el cursor, como en nano: lo saca del
   texto y lo deja en el portapapeles. Varios Ctrl+K seguidos, sin tocar nada
   en el medio, se juntan en el portapapeles y se pegan de una. Con una
   selección corta todos los renglones que toca. Va por execCommand para que
   Ctrl+Z lo deshaga. */
let corte = null;   // { valor, pos, texto }: el último Ctrl+K, para juntar los seguidos

async function cortarLinea(ta) {
  const v = ta.value;
  if (!v) return;
  const { selectionStart: a, selectionEnd: b } = ta;
  let desde = a === 0 ? 0 : v.lastIndexOf('\n', a - 1) + 1;
  // Una selección que termina justo después de un salto no toca el renglón de abajo.
  const fin = b > a && v[b - 1] === '\n' ? b - 1 : b;
  let hasta = v.indexOf('\n', fin);
  let texto;
  if (hasta === -1) {
    texto = `${v.slice(desde)}\n`;
    hasta = v.length;
    if (desde > 0) desde -= 1;   // el último renglón se lleva el salto de antes: no queda uno vacío
  } else {
    hasta += 1;
    texto = v.slice(desde, hasta);
  }
  const seguido = corte && corte.valor === v && corte.pos === a && a === b;
  ta.setSelectionRange(desde, hasta);
  if (!document.execCommand('delete')) {
    ta.setRangeText('', desde, hasta, 'start');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }
  const junto = seguido ? corte.texto + texto : texto;
  corte = { valor: ta.value, pos: ta.selectionStart, texto: junto };
  const n = junto.split('\n').length - 1;
  S.notepadAviso = {
    texto: n === 1 ? 'Line cut to the clipboard' : `${n} lines cut to the clipboard`,
    t: Date.now(),
  };
  syncNotepad();
  setTimeout(syncNotepad, 1700);   // y después vuelve el conteo
  await attempt(() => api.copyText(junto), { errorTitle: "Couldn't copy the line" });
}

/* Ctrl+F busca en el Notepad, como en VS Code: una barra flotante arriba a
   la derecha, sin distinguir mayúsculas ni tildes («cancion» encuentra
   «Canción»). Las coincidencias se pintan en una capa encima del campo, con
   un espejo que tiene la misma letra y los mismos cortes de renglón; la
   actual va como el cursor, de luz con la letra en oscuro. Enter y
   Shift+Enter (o F3 y Shift+F3) van a la siguiente y a la anterior; Esc
   cierra y deja seleccionada la que estaba marcada. */
let buscar = null;   // el buscador de la vista del Notepad que se ve

/* El texto plegado (sin tildes, en minúscula) y, para cada letra plegada, en
   qué letra del original estaba: así lo encontrado vuelve a su lugar. */
function plegar(s) {
  let t = '';
  const idx = [];
  for (let i = 0; i < s.length; i++) {
    const p = s[i].normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    for (let k = 0; k < p.length; k++) idx.push(i);
    t += p;
  }
  idx.push(s.length);
  return { t, idx };
}

function buscador(ta) {
  const caja = ta.parentElement;
  const capa = document.createElement('div');
  capa.className = 'ub-hallazgos';
  capa.setAttribute('aria-hidden', 'true');
  ta.after(capa);

  let barra = null;
  let tira = null;
  let marcas = [];
  let hallados = [];   // [desde, hasta] en el texto del campo
  let actual = -1;
  let ancla = 0;       // desde dónde se busca: el cursor al abrir, o la última a la que se fue
  let pintado = { texto: null, q: null, clave: '' };
  let plegado = { texto: null, p: null };
  let raf = 0;

  const q = () => barra?.querySelector('.ub-buscar__q').value || '';
  const encontrar = (texto, consulta) => {
    const pq = plegar(consulta).t;
    if (!pq) return [];
    if (plegado.texto !== texto) plegado = { texto, p: plegar(texto) };
    const { t, idx } = plegado.p;
    const out = [];
    for (let i = t.indexOf(pq); i !== -1 && out.length < 5000; i = t.indexOf(pq, i + pq.length)) {
      out.push([idx[i], idx[i + pq.length]]);
    }
    return out;
  };

  const correr = () => {
    for (const t of capa.children) t.style.transform = `translateY(${-ta.scrollTop}px)`;
  };

  const armarTira = () => {
    const t = document.createElement('div');
    t.className = 'ub-hallazgos__tira';
    const v = ta.value;
    let desde = 0;
    marcas = hallados.map(([a, b]) => {
      if (a > desde) t.append(v.slice(desde, a));
      const m = document.createElement('mark');
      m.className = 'ub-hallazgo';
      m.textContent = v.slice(a, b);
      m.dataset.desde = a;
      t.append(m);
      desde = b;
      return m;
    });
    t.append(v.slice(desde) || '​');
    return t;
  };

  const contar = () => {
    if (!barra) return;
    const n = hallados.length;
    const sin = !!q() && !n;
    barra.classList.toggle('is-sin', sin);
    for (const b of barra.querySelectorAll('[data-ir]')) b.disabled = n === 0;
    frase(barra.querySelector('.ub-buscar__n'), n ? `${actual + 1} of ${n}` : sin ? 'No results' : '', { destello: false });
  };

  const marcar = (i, { mostrar = false } = {}) => {
    marcas[actual]?.classList.remove('is-actual');
    actual = i;
    const m = marcas[i];
    contar();
    if (!m) return;
    m.classList.add('is-actual');
    if (!mostrar) return;
    // Que se vea, y no debajo de la barra: si queda afuera, va a un tercio del alto.
    const lh = parseFloat(getComputedStyle(ta).lineHeight) || 19;
    const top = m.offsetTop;
    const st = ta.scrollTop;
    const tapa = barra ? barra.offsetTop + barra.offsetHeight - ta.offsetTop : 0;
    if (top < st + tapa || top + lh > st + ta.clientHeight) {
      ta.scrollTo({ top: Math.max(0, top - ta.clientHeight / 3), behavior: 'smooth' });
    }
  };

  const pintar = ({ mostrar = false } = {}) => {
    raf = 0;
    if (!ta.isConnected) return;
    const cs = getComputedStyle(ta);
    capa.style.transform = `translate(${ta.offsetLeft + ta.clientLeft}px, ${ta.offsetTop + ta.clientTop}px)`;
    capa.style.width = `${ta.clientWidth}px`;
    capa.style.height = `${ta.clientHeight}px`;
    const texto = ta.value;
    const consulta = barra ? q() : '';
    const clave = [ta.clientWidth, cs.fontSize, cs.paddingLeft].join('|');
    if (texto === pintado.texto && consulta === pintado.q && clave === pintado.clave) return correr();

    const antes = hallados[actual]?.[0];
    const soloLaBusqueda = texto === pintado.texto && clave === pintado.clave;
    // Dónde quedan ahora las que ya estaban: si cambió el texto, se corren con él.
    const ya = new Set(pintado.texto == null ? []
      : hallados.map(([a]) => (texto === pintado.texto ? a : moverCursor(pintado.texto, texto, a))));
    hallados = encontrar(texto, consulta);
    const nuevas = new Set(hallados.map(([a]) => a));

    // Las que siguen se quedan quietas y las nuevas entran. Si cambió solo lo
    // buscado, las que ya no están se esfuman en un calco donde estaban; si
    // cambió el texto, se fueron con él.
    const vieja = tira;
    tira = armarTira();
    for (const p of ESPEJAR) tira.style[p] = cs[p];
    tira.style.width = `${ta.clientWidth}px`;
    for (const m of marcas) if (!ya.has(+m.dataset.desde)) m.classList.add('is-nueva');
    if (vieja) {
      const sale = soloLaBusqueda && [...vieja.children].some((m) => !nuevas.has(+m.dataset.desde));
      if (sale) {
        for (const m of vieja.querySelectorAll('.ub-hallazgo')) {
          m.classList.remove('is-nueva');
          if (nuevas.has(+m.dataset.desde)) m.classList.add('is-sigue');
        }
        exit(vieja, { fallback: 200 });
      } else vieja.remove();
    }
    capa.append(tira);
    pintado = { texto, q: consulta, clave };
    correr();

    // La marcada: si cambió lo buscado, la primera desde el ancla; si cambió
    // el texto, la que estaba (o la que le sigue).
    const desde = soloLaBusqueda ? ancla : antes ?? ancla;
    let i = hallados.findIndex(([a]) => a >= desde);
    if (i === -1) i = hallados.length ? 0 : -1;
    actual = -1;
    marcar(i, { mostrar: mostrar || soloLaBusqueda });
  };
  const pedir = () => { if (!raf) raf = requestAnimationFrame(() => pintar()); };

  const ir = (paso) => {
    if (!hallados.length) return;
    const i = (Math.max(actual, 0) + paso + hallados.length) % hallados.length;
    ancla = hallados[i][0];
    marcar(i, { mostrar: true });
  };

  const abrir = () => {
    // Lo seleccionado en un solo renglón es lo que se busca; si no, lo último.
    const { selectionStart: a, selectionEnd: b, value: v } = ta;
    const sel = document.activeElement === ta && b > a && b - a <= 200 ? v.slice(a, b) : '';
    if (!barra) {
      ancla = a;
      barra = document.createElement('div');
      barra.className = 'ub-buscar';
      barra.setAttribute('role', 'search');
      barra.innerHTML = `${Icons.svg('search')}
        <input class="ub-buscar__q" spellcheck="false" placeholder="Find" aria-label="Find in the notepad">
        <span class="ub-buscar__n"></span>
        <button class="op-iconbtn op-iconbtn--sm" data-ir="-1" aria-label="Previous" data-tip="Previous" data-tip-key="Shift+Enter" data-tip-side="bottom" disabled>${Icons.svg('chevronUp')}</button>
        <button class="op-iconbtn op-iconbtn--sm" data-ir="1" aria-label="Next" data-tip="Next" data-tip-key="Enter" data-tip-side="bottom" disabled>${Icons.svg('chevronDown')}</button>
        <button class="op-iconbtn op-iconbtn--sm" data-cerrar aria-label="Close" data-tip="Close" data-tip-key="Esc" data-tip-side="bottom">${Icons.svg('close')}</button>`;
      const input = barra.querySelector('.ub-buscar__q');
      input.value = S.buscado;
      input.addEventListener('input', () => { S.buscado = input.value; pintar(); });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); ir(e.shiftKey ? -1 : 1); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cerrar(); }
      });
      barra.addEventListener('click', (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        if (b.hasAttribute('data-cerrar')) cerrar();
        else { ir(Number(b.dataset.ir)); input.focus({ preventScroll: true }); }
      });
      caja.append(barra);
    }
    const input = barra.querySelector('.ub-buscar__q');
    if (sel && !sel.includes('\n')) { input.value = S.buscado = sel; ancla = a; }
    input.focus({ preventScroll: true });
    input.select();
    pintar({ mostrar: true });
  };

  function cerrar() {
    if (!barra) return;
    const el = barra;
    barra = null;
    exit(el, { fallback: 200 });
    const h = hallados[actual];
    hallados = [];
    marcas = [];
    actual = -1;
    pintado = { texto: null, q: null, clave: '' };
    if (tira) { exit(tira, { fallback: 200 }); tira = null; }
    ta.focus({ preventScroll: true });
    if (h) ta.setSelectionRange(h[0], h[1]);
  }

  // Lo que cambie el texto, la letra o el ancho mueve las marcas.
  const siAbierto = () => { if (barra) pedir(); };
  ta.addEventListener('input', siAbierto);
  ta.addEventListener('scroll', correr);
  ta.addEventListener('transitionend', (e) => { if (e.propertyName === 'font-size') siAbierto(); });
  const ro = new ResizeObserver(siAbierto);
  ro.observe(ta);
  alDia.push(siAbierto);

  Router.onLeave(() => {
    cancelAnimationFrame(raf);
    ro.disconnect();
    alDia = alDia.filter((fn) => fn !== siAbierto);
    buscar = null;
  });

  return { abrir, cerrar, ir, get abierto() { return !!barra; } };
}

function viewNotepad() {
  paint(`${head({ title: 'Notepad', sub: 'Synced with your phone', actions: tools('notepad') })}
  <div class="ub-note op-grow">
    <textarea class="op-textarea op-textarea--mono ub-note__text" id="note" spellcheck="false"
      placeholder="Paste or type something to keep it handy: a command, a link, a note."></textarea>
    <div class="ub-note__foot">
      <span class="ub-note__info" id="note-info"></span>
    </div>
  </div>`);
  const ta = $('note');
  wireHead('notepad');
  ta.value = S.notepad;
  buscar = buscador(ta);
  numerosDeLinea(ta);
  cursorBloque(ta);
  syncNotepad();

  ta.addEventListener('input', () => {
    S.notepad = ta.value;
    S.notepadDesde = null;
    syncNotepad();
    guardarNotepad();
  });
  ta.addEventListener('keydown', (e) => {
    if (e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && e.code === 'KeyK') {
      e.preventDefault();
      cortarLinea(ta);
    }
  });
  $('note-copy').addEventListener('click', copiarNotepad);
  $('note-clear').addEventListener('click', limpiarNotepad);
  // Ctrl + rueda también agranda o achica, de a un paso por muesca.
  let rueda = 0;
  ta.addEventListener('wheel', (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    rueda += e.deltaY;
    if (Math.abs(rueda) < 50) return;
    letraNotepad(rueda < 0 ? 1 : -1);
    rueda = 0;
  }, { passive: false });
  Router.onLeave(() => { S.notepadSel = { start: ta.selectionStart, end: ta.selectionEnd, scroll: ta.scrollTop }; });

  // El foco se pone al navegar: se vuelve al mismo lugar donde estaba el cursor.
  const sel = S.notepadSel;
  ta.focus({ preventScroll: true });
  if (sel) { ta.setSelectionRange(sel.start, sel.end); ta.scrollTop = sel.scroll; }
  else ta.setSelectionRange(ta.value.length, ta.value.length);
}

/* El tamaño de la letra del Notepad, aparte del zoom de la ventana: Ctrl +
   y Ctrl - de a un píxel, Ctrl 0 vuelve al de siempre. Se ve abajo un rato
   («Letra de 14 px») y queda guardado para la próxima. */
const LETRA = { min: 9, max: 32, base: 12 };
let letraTimer = 0;
let letraInfoTimer = 0;

function ponerLetra(px) {
  document.documentElement.style.setProperty('--ub-note-fs', `${px}px`);
}

function letraNotepad(paso) {
  const px = paso === 0 ? LETRA.base : Math.min(LETRA.max, Math.max(LETRA.min, S.notepadLetra + paso));
  S.notepadLetraT = Date.now();
  if (px !== S.notepadLetra) {
    S.notepadLetra = px;
    ponerLetra(px);
    clearTimeout(letraTimer);
    letraTimer = setTimeout(() => window.opal.settings.save({ notepadLetra: px }).catch(() => {}), 300);
  }
  syncNotepad();
  clearTimeout(letraInfoTimer);
  letraInfoTimer = setTimeout(syncNotepad, 1700);   // y después vuelve el conteo
}

/* Dónde queda el cursor cuando el texto cambia desde afuera: si lo cambiado
   está después, no se mueve; si está antes, se corre con el texto; si cae
   adentro de lo cambiado, va al final de lo nuevo. */
function moverCursor(viejo, nuevo, pos) {
  const max = Math.min(viejo.length, nuevo.length);
  let pre = 0;
  while (pre < max && viejo[pre] === nuevo[pre]) pre++;
  if (pos <= pre) return pos;
  let suf = 0;
  while (suf < max - pre && viejo[viejo.length - 1 - suf] === nuevo[nuevo.length - 1 - suf]) suf++;
  if (pos >= viejo.length - suf) return pos + (nuevo.length - viejo.length);
  return nuevo.length - suf;
}

function notepadDeAfuera({ text, desde }) {
  if (text === S.notepad) return;
  if (noteTimer) return;   // lo escrito acá todavía no salió: cuando salga, gana
  S.notepad = text;
  S.notepadSel = null;
  S.notepadDesde = { desde, t: Date.now() };
  const ta = $('note');
  if (ta) {
    const viejo = ta.value;
    const [a, b, top] = [ta.selectionStart, ta.selectionEnd, ta.scrollTop];
    ta.value = text;
    if (document.activeElement === ta) ta.setSelectionRange(moverCursor(viejo, text, a), moverCursor(viejo, text, b));
    ta.scrollTop = top;
    // Un destello del canto dice que el cambio vino de afuera.
    ta.classList.remove('is-remoto');
    void ta.offsetWidth;
    ta.classList.add('is-remoto');
  }
  syncNotepad();
  setTimeout(syncNotepad, 2500);   // y después vuelve el conteo
}

async function copiarNotepad() {
  if (!S.notepad) return;
  const ok = await attempt(() => api.copyText(S.notepad), { errorTitle: "Couldn't copy" });
  if (ok) Toast.show({ title: 'Copied to clipboard', icon: 'copy', duration: 2200 });
}

/* El texto se funde por color, no por opacidad (con opacity el campo sube a
   una capa propia y pierde ClearType: un «brillo» al terminar). Recién
   esfumado se vacía el campo. */
function limpiarNotepad() {
  if (!S.notepad) return;
  const antes = S.notepad;
  const sel = S.notepadSel;
  S.notepad = '';
  S.notepadSel = null;
  S.notepadDesde = null;
  guardarNotepad({ ya: true });
  const ta = $('note');
  if (ta) {
    ta.classList.add('is-limpiando');
    setTimeout(() => {
      if (!ta.isConnected) return;
      ta.value = S.notepad;
      ta.classList.remove('is-limpiando');
      ta.focus({ preventScroll: true });
      for (const fn of alDia) fn();
    }, 180);
  }
  syncNotepad();
  Toast.show({ title: 'Notepad cleared', icon: 'trash', duration: 5200, action: { label: 'Undo', run: () => {
    if (S.notepad) return;   // ya escribiste algo nuevo (acá o en el celu): no se pisa
    S.notepad = antes;
    S.notepadSel = sel;
    guardarNotepad({ ya: true });
    /* El texto vuelve fundiéndose, como se fue: nace transparente (sin
       transición, el campo está vacío y no se ve) y se enciende por color.
       Antes aparecía de golpe. */
    const t = $('note');
    if (t) {
      t.style.transition = 'none';
      t.classList.add('is-limpiando');
      void t.offsetWidth;
      t.style.transition = '';
      t.value = antes;
      void t.offsetWidth;
      t.classList.remove('is-limpiando');
      t.focus({ preventScroll: true });
    }
    syncNotepad();
  } } });
}

/* ══ La otra PC ══════════════════════════════════════════════════════════════
   Un puente aparte del celu (enlace.js en el main). Sin vincular, la vista es
   cómo vincularla: una PC muestra el código y en la otra se escribe. Vinculada,
   arriba dice quién es y si está a mano, y abajo va la lista de lo mandado en
   esta corrida. Lo que manda ella entra en Recibidas. */

// Lo que se arrastra o se pega con la otra PC (o su chat) a la vista va a ella.
const aPc = () => (Router.name === 'pc' || Router.name === 'chat') && S.pc.linked;

const PC_STATUS = {
  buscando: ['waiting', 'Looking for it'],
  conectada: ['running', 'Connected'],
  lejos: ['idle', 'Not reachable right now'],
  desvinculada: ['failed', 'It no longer has this link. Unlink it here and link again.'],
};
const PC_ERROR = {
  'bad-code': "That code isn't right.",
  'no-code': 'The code expired. Show a new one on the other PC.',
  'not-found': 'No PC showing a code was found on this network.',
  many: 'More than one PC is showing a code. Leave only one.',
  offline: "The other PC isn't reachable.",
  unlinked: 'The other PC no longer has this link.',
  'not-linked': 'No PC is linked.',
  'no-space': "There isn't enough space on the other PC.",
  gone: 'The file is no longer there.',
  unreadable: "The file couldn't be read.",
  cut: 'The connection was lost.',
};
const pcError = (e) => PC_ERROR[e] || "It couldn't be sent.";

const envioSub = (it) => esc({
  queued: () => `${fmtBytes(it.size)} · Waiting its turn`,
  sending: () => `${fmtBytes(it.sent)} of ${fmtBytes(it.size)}`,
  done: () => `${fmtBytes(it.size)} · Sent at ${fmtClock(it.t)}`,
  canceled: () => 'Canceled',
  failed: () => pcError(it.error),
}[it.state]());
const envioPct = (it) => `${(it.size ? (it.sent / it.size) * 100 : 0).toFixed(1)}%`;
const envioActs = (it) => {
  const b = (act, icon, tip) => `<button class="op-iconbtn op-iconbtn--sm" data-envio="${act}" aria-label="${tip}" data-tip="${tip}" data-tip-side="left">${Icons.svg(icon)}</button>`;
  if (it.state === 'queued' || it.state === 'sending') return b('cancel', 'close', 'Cancel');
  return `${it.state === 'done' ? '' : b('retry', 'retry', 'Retry')}${b('remove', 'quitar', 'Remove from the list')}`;
};

const envioHTML = (it) => `<div class="ub-envio" data-estado="${it.state}">
    ${Icons.svg('file')}
    <div class="ub-envio__main">
      <div class="ub-envio__name op-truncate op-copyable">${esc(it.name)}</div>
      <div class="ub-envio__sub">${envioSub(it)}</div>
      <div class="op-meter"><div class="op-meter__fill" style="--op-pct:${envioPct(it)}"></div></div>
    </div>
    <div class="ub-envio__acts">${envioActs(it)}</div>
  </div>`;

function updateEnvio(el, { it }) {
  el.dataset.estado = it.state;
  // El progreso corre solo: sin destello.
  frase(el.querySelector('.ub-envio__sub'), envioSub(it), { destello: false });
  el.querySelector('.op-meter__fill').style.setProperty('--op-pct', envioPct(it));
  const acts = el.querySelector('.ub-envio__acts');
  const html = envioActs(it);
  if (acts.__html !== html) { acts.__html = html; swap(acts, html, { relevo: true }); }
}

const envios = () => S.pc.items.map((it) => ({ key: String(it.id), html: envioHTML(it), it }));
const syncEnvios = (box, opts) => reconcile(box, envios(), { update: updateEnvio,
  created: (el, { it }) => { el.querySelector('.ub-envio__acts').__html = envioActs(it); }, ...opts });

function pcChrome() {
  contador($('n-pc'), S.pc.items.filter((i) => i.state === 'queued' || i.state === 'sending').length);
  const add = $('btn-pc-add');
  if (!add) return;
  const sweep = $('btn-pc-sweep');
  add.disabled = !S.pc.linked;
  add.dataset.tip = S.pc.linked ? 'Add files' : 'Add files: link your other PC first';
  sweep.disabled = !S.pc.items.some((i) => ['done', 'failed', 'canceled'].includes(i.state));
  sweep.dataset.tip = sweep.disabled ? 'Clear finished: nothing finished yet' : 'Clear finished';
}

const pcStatusHTML = () => status(PC_STATUS[S.pc.status][0], { label: PC_STATUS[S.pc.status][1] });

const pcVincularHTML = () => `<div class="op-grow ub-pc__centro">
  <div class="op-empty ub-empty">${Icons.svg('pc')}
    <div class="op-empty__title">Link your other PC</div>
    <div class="op-empty__text">Open Umbral on both PCs, on the same network. Show a code on one and enter it on the other.</div>
    <div class="op-celda ub-pc__celda" id="pc-celda">
      <div class="op-row">
        <button class="op-btn op-btn--secondary" data-pc="show">Show a code</button>
        <button class="op-btn op-btn--secondary" data-pc="enter">Enter a code</button>
      </div>
      <div class="ub-pc__paso" hidden aria-hidden="true">
        <div class="ub-pair__code op-mono op-copyable" id="pc-code">000 000</div>
        <div class="op-row"><span class="ub-pc__nota" id="pc-left"></span>
          <button class="op-btn op-btn--ghost op-btn--sm" data-pc="back">Cancel</button></div>
      </div>
      <form class="ub-pc__paso" id="pc-form" hidden aria-hidden="true">
        <div class="op-row">
          <input class="op-input op-input--mono ub-pc__input" id="pc-input" inputmode="numeric" maxlength="7" autocomplete="off"
            spellcheck="false" placeholder="000 000" aria-label="Code shown on the other PC">
          <button class="op-btn op-btn--primary" id="pc-go"><span class="op-celda"><span>Link</span><span hidden>Linking</span></span></button>
          <button type="button" class="op-btn op-btn--ghost" data-pc="back">Cancel</button>
        </div>
        <div class="ub-pc__nota" id="pc-nota"></div>
      </form>
    </div>
  </div>
</div>`;

const pcLinkedHTML = () => `<div class="ub-pc__arriba"><div class="ub-pc__quien">
    ${Icons.svg('pc')}
    <div class="ub-envio__main">
      <div class="ub-envio__name op-truncate op-copyable" id="pc-name">${esc(S.pc.name)}</div>
      <div id="pc-status">${pcStatusHTML()}</div>
    </div>
    <button class="op-btn op-btn--ghost op-btn--sm" id="pc-unlink">Unlink</button>
  </div></div>
  ${S.pc.items.length ? '<div class="op-scroll op-grow"><div class="ub-envios" id="envios"></div></div>'
    : `<div class="op-grow ub-pc__centro"><div class="op-empty ub-empty">${Icons.svg('send')}
        <div class="op-empty__title">Nothing sent yet</div>
        <div class="op-empty__text">Drag files here, paste with Ctrl+V, or use
          <strong>Send to <span class="ub-empty__inline">${Icons.svg('chevronRight')}</span> Umbral (other PC)</strong>
          in File Explorer. They show up in <strong>Received</strong> on the other PC.</div>
      </div></div>`}`;

function viewPc() {
  paint(`${head({ title: 'Other PC', sub: 'Send files between your two PCs', actions: tools('pc') })}${S.pc.linked ? pcLinkedHTML() : pcVincularHTML()}`);
  wireHead('pc');
  $('btn-pc-add').addEventListener('click', () => $('file-pick').click());
  $('btn-pc-sweep').addEventListener('click', () => api.pc.remove());
  if (!S.pc.linked) return wireVincular();

  $('pc-unlink').addEventListener('click', desvincularPc);
  const box = $('envios');
  if (box) {
    syncEnvios(box, { enter: false });
    box.addEventListener('click', (e) => {
      const b = e.target.closest('[data-envio]');
      if (b) api.pc[b.dataset.envio](Number(b.closest('.ub-envio').dataset.key));
    });
  }
  // Mientras se mira la vista, cada tanto se fija si la otra está a mano.
  api.pc.check();
  const reloj = setInterval(() => { if (document.visibilityState === 'visible') api.pc.check(); }, 10000);
  Router.onLeave(() => clearInterval(reloj));
}

function wireVincular() {
  const celdaPc = $('pc-celda');
  const [input, nota, go, left] = ['pc-input', 'pc-nota', 'pc-go', 'pc-left'].map($);
  let reloj = 0;
  const parar = () => { if (reloj) { clearInterval(reloj); reloj = 0; api.pc.cancelCode(); } };
  Router.onLeave(parar);   // el código no queda vivo si la vista no se ve

  const mostrar = async () => {
    const c = await attempt(() => api.pc.code(), { errorTitle: "Couldn't create the code" });
    if (!c) return;
    if (!celdaPc.isConnected) return api.pc.cancelCode();
    $('pc-code').textContent = `${c.code.slice(0, 3)} ${c.code.slice(3)}`;
    left.textContent = restante(c.expires);
    celda(celdaPc, 1);
    clearInterval(reloj);
    reloj = setInterval(() => {
      if (Date.now() >= c.expires) { parar(); celda(celdaPc, 0); } else numero(left, restante(c.expires), { destello: false });
    }, 1000);
  };

  celdaPc.addEventListener('click', (e) => {
    const act = e.target.closest('[data-pc]')?.dataset.pc;
    if (act === 'show') mostrar();
    else if (act === 'enter') { celda(celdaPc, 2); input.focus({ preventScroll: true }); }
    else if (act === 'back') { parar(); celda(celdaPc, 0); input.value = ''; frase(nota, ''); }
  });

  $('pc-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (go.disabled) return;
    if (input.value.replace(/\D/g, '').length !== 6) return frase(nota, 'The code has 6 digits.');
    go.disabled = true;
    ocupar(go, true);
    frase(nota, 'Looking for the other PC on this network');
    const r = await api.pc.link(input.value).catch((err) => ({ ok: false, error: err.message }));
    if (!go.isConnected) return;
    go.disabled = false;
    ocupar(go, false);
    // Si salió bien, la vista cambia sola con el estado nuevo.
    frase(nota, r.ok ? '' : esc(PC_ERROR[r.error] || "Couldn't link the PCs."));
    if (!r.ok) input.select();
  });
}

async function desvincularPc() {
  const ok = await confirmar({
    title: `Unlink ${S.pc.name}?`,
    sub: 'The two PCs stop sending files and messages to each other. Your phone stays paired.',
    confirmLabel: 'Unlink',
    danger: true,
  });
  if (ok) attempt(() => api.pc.unlink(), { errorTitle: "Couldn't unlink" });
}

/* Los errores de mandar llegan como código. */
async function mandarPc(fn, vacio) {
  try {
    if (!(await fn())) Toast.error(...vacio);
  } catch (err) { Toast.error("Couldn't send", pcError(err.message)); }
}

function pcCambio(nuevo) {
  const antes = S.pc;
  S.pc = nuevo;
  pcChrome();
  if (antes.linked !== nuevo.linked) {
    Toast.show({ title: nuevo.linked ? `Linked with ${nuevo.name}` : `${antes.name} unlinked`, icon: nuevo.linked ? 'check' : 'link', duration: 3200 });
    if (['pc', 'recibidas', 'chat'].includes(Router.name)) Router.refresh();
    syncComposer();
    return;
  }
  if (Router.name !== 'pc') {
    // Sin la lista a la vista, lo dice un aviso.
    for (const it of nuevo.items) {
      const a = antes.items.find((i) => i.id === it.id);
      if (!a || a.state === it.state) continue;
      if (it.state === 'done') Toast.show({ title: `Sent to ${nuevo.name}`, text: it.name, icon: 'check', duration: 3200 });
      else if (it.state === 'failed') Toast.error(`Couldn't send ${it.name}`, pcError(it.error));
    }
    return;
  }
  if (!nuevo.linked) return;
  const box = $('envios');
  if (!!box !== nuevo.items.length > 0) return Router.refresh();
  if (box) syncEnvios(box);
  frase($('pc-status'), pcStatusHTML());
  if (antes.name !== nuevo.name) frase($('pc-name'), esc(nuevo.name));
}

/* ══ El Chat ═════════════════════════════════════════════════════════════════
   Mensajes con la otra PC (chat.js en el main): notas, links, recordatorios.
   El historial está en las dos. Lo mío va a la derecha y lo de ella a la
   izquierda. Se escribe en el compositor de Opal, que se despliega solo en
   esta vista y guarda lo que quedó a medio escribir. */

const diaDe = (t) => {
  const d = new Date(t);
  const hoy = new Date();
  const ayer = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() - 1);
  if (d.toDateString() === hoy.toDateString()) return 'Today';
  if (d.toDateString() === ayer.toDateString()) return 'Yesterday';
  return d.toLocaleDateString(locale.tag, { weekday: 'long', day: 'numeric', month: 'long',
    ...(d.getFullYear() === hoy.getFullYear() ? {} : { year: 'numeric' }) });
};

/* Los links del texto, sin el punto o el paréntesis que les quedó pegado. */
function conLinks(text) {
  let html = '';
  let desde = 0;
  for (const m of text.matchAll(/https?:\/\/[^\s<>"]+/gi)) {
    let url = m[0].replace(/[.,;:!?'*]+$/, '');
    while (url.endsWith(')') && url.split(')').length > url.split('(').length) url = url.slice(0, -1).replace(/[.,;:!?'*]+$/, '');
    html += `${esc(text.slice(desde, m.index))}<a href="${esc(url)}" target="_blank" rel="noreferrer" draggable="false">${esc(url)}</a>`;
    desde = m.index + url.length;
  }
  return html + esc(text.slice(desde));
}

const horaMsg = (t) => new Date(t).toLocaleTimeString(locale.tag, { hour: '2-digit', minute: '2-digit' });
const msgEstado = (m) => {
  if (!m.mine) return '';
  if (m.state === 'delivered') return `${Icons.svg('check')}<span>Delivered</span>`;
  if (m.state === 'unsent') return '<span>Not sent</span>';
  return `${Icons.svg('clock')}<span>${S.chat.old ? `${esc(S.pc.name)} needs Umbral 1.2` : `Waiting for ${esc(S.pc.name || 'your other PC')}`}</span>`;
};
const msgBtn = (act, icon, tip) => `<button class="op-iconbtn op-iconbtn--sm${act === 'copy' ? ' op-iconswap' : ''}" data-msg="${act}" aria-label="${tip}" data-tip="${tip}">${Icons.svg(icon)}${act === 'copy' ? Icons.svg('check') : ''}</button>`;
const msgHTML = (m) => `<div class="ub-msg${m.mine ? ' ub-msg--mio' : ''}">
    <div class="ub-msg__text op-copyable">${conLinks(m.text)}</div>
    <div class="ub-msg__pie"><span>${horaMsg(m.t)}</span><span class="ub-msg__estado">${msgEstado(m)}</span>
      <span class="ub-msg__acts">${msgBtn('copy', 'copy', 'Copy')}${msgBtn('remove', 'trash', 'Delete on both PCs')}</span></div>
  </div>`;

const chatLista = () => S.chat.messages.filter((m) => !S.chatFuera.has(m.id));

function chatItems() {
  const out = [];
  let dia = '';
  const todos = chatLista();
  if (todos.length > S.chatVer) out.push({ key: 'mas', html: '<div class="ub-dia"><button class="op-btn op-btn--ghost op-btn--sm" data-mas>Show earlier messages</button></div>' });
  for (const m of todos.slice(-S.chatVer)) {
    const d = new Date(m.t).toDateString();
    if (d !== dia) { dia = d; out.push({ key: `d:${d}`, html: `<div class="ub-dia">${esc(diaDe(m.t))}</div>` }); }
    out.push({ key: m.id, html: msgHTML(m), m });
  }
  return out;
}

const syncMsgs = (box, opts) => reconcile(box, chatItems(), { relevo: true, update: (el, it) => {
  // De un mensaje solo cambia el estado; del cartel del día, la palabra (a medianoche).
  if (it.m) swap(el.querySelector('.ub-msg__estado'), msgEstado(it.m), { relevo: true });
  else if (it.key !== 'mas') swap(el, esc(diaDe(new Date(it.key.slice(2)).getTime())), { relevo: true });
}, ...opts });

const alFondo = (sc) => sc.scrollHeight - sc.scrollTop - sc.clientHeight < 40;
let bajando = false;   // va camino al final con el scroll suave, desde más arriba

function chatChrome() {
  contador($('n-chat'), S.chat.messages.filter((m) => m.unread).length);
  const nuke = $('btn-chat-nuke');
  if (!nuke) return;
  nuke.disabled = !chatLista().length;
  nuke.dataset.tip = nuke.disabled ? 'Nothing to delete' : 'Delete all messages';
  $('chat-undo').hidden = !borrando.size;
  if (borrando.size) frase($('chat-undo-n'), borradosTxt());
}

/* Leído es con la ventana al frente y el chat a la vista. */
function leerChat() {
  if (Router.name === 'chat' && document.hasFocus() && S.chat.messages.some((m) => m.unread)) api.chat.read().catch(() => {});
}

function syncComposer() {
  const va = Router.name === 'chat' && S.pc.linked;
  const input = $('composer-input');
  if (va) input.placeholder = `Write to ${S.pc.name}`;
  if (Shell.get().composer === va) return;
  Shell.set({ composer: va });
  if (va) input.focus({ preventScroll: true });
}

function viewChat() {
  const hay = chatLista().length > 0;
  paint(`${head({ title: 'Chat', sub: S.pc.linked ? `Messages with ${S.pc.name}` : 'Messages with your other PC', actions: tools('chat') })}${hay
    ? '<div class="op-scroll op-grow ub-chat" id="chat-scroll"><div class="ub-chat__lista" id="chat-lista"></div></div>'
    : `<div class="op-grow ub-pc__centro"><div class="op-empty ub-empty">${Icons.svg('chat')}
        <div class="op-empty__title">${S.pc.linked ? 'No messages yet' : 'Link your other PC'}</div>
        <div class="op-empty__text">${S.pc.linked
          ? `Leave yourself a note, a link or a reminder. If ${esc(S.pc.name)} is off, it arrives when it's back on.`
          : 'Once your two PCs are linked, you can send messages between them.'}</div>
        ${S.pc.linked ? '' : '<button class="op-btn op-btn--secondary" id="chat-link">Link a PC</button>'}
      </div></div>`}`);
  wireHead('chat');
  $('btn-chat-nuke').addEventListener('click', borrarChat);
  $('btn-chat-undo').addEventListener('click', deshacerBorrado);
  $('chat-link')?.addEventListener('click', () => go('pc'));
  leerChat();
  const sc = $('chat-scroll');
  if (!sc) return;
  const box = $('chat-lista');
  syncMsgs(box, { enter: false });

  // Pegado al final mientras se mira el final: también cuando el compositor crece.
  let pegado = true;
  bajando = false;
  sc.scrollTop = sc.scrollHeight;
  sc.addEventListener('scroll', () => { pegado = alFondo(sc); if (pegado) bajando = false; });
  for (const e of ['scrollend', 'wheel', 'pointerdown', 'keydown']) sc.addEventListener(e, () => { bajando = false; }, { passive: true });
  const ro = new ResizeObserver(() => { if (pegado) sc.scrollTop = sc.scrollHeight; });
  ro.observe(sc);
  Router.onLeave(() => ro.disconnect());

  const msgDe = (n) => S.chat.messages.find((m) => m.id === n.closest?.('.ub-msg')?.dataset.key);
  box.addEventListener('click', (e) => {
    if (e.target.closest('[data-mas]')) {
      // Lo que se estaba leyendo no se mueve: lo de antes entra arriba.
      const abajo = sc.scrollHeight - sc.scrollTop;
      S.chatVer += 200;
      syncMsgs(box, { enter: false });
      sc.scrollTop = sc.scrollHeight - abajo;
      box.getAnimations({ subtree: true }).forEach((a) => a.finish());
      return;
    }
    const b = e.target.closest('[data-msg]');
    const m = b && msgDe(b);
    if (!m) return;
    if (b.dataset.msg === 'copy') copiarMsg(m, b); else borrarMsg(m);
  });
  box.addEventListener('contextmenu', (e) => {
    const m = msgDe(e.target);
    if (!m) return;
    e.preventDefault();
    const link = e.target.closest('a')?.href;
    menuAt(e.clientX, e.clientY, [
      ...(link ? [{ label: 'Copy link', icon: 'link', onSelect: () => copiarMsg(m, null, link) }] : []),
      { label: 'Copy', icon: 'copy', onSelect: () => copiarMsg(m) },
      { sep: true },
      { label: 'Delete on both PCs', icon: 'trash', danger: true, onSelect: () => borrarMsg(m) },
    ]);
  });
}

/* El propio botón dice que copió: un toast taparía lo que se está leyendo. */
async function copiarMsg(m, b, text = m.text) {
  const si = await attempt(() => api.copyText(text), { errorTitle: "Couldn't copy" });
  b ||= document.querySelector(`#chat-lista > [data-key="${m.id}"] [data-msg="copy"]`);   // desde el menú
  if (!si || !b) return;
  b.classList.add('is-b');
  clearTimeout(b.__vuelve);
  b.__vuelve = setTimeout(() => b.classList.remove('is-b'), 1400);
}

/* No pregunta: se puede deshacer unos segundos desde el encabezado del Chat
   (con el mouse o el foco encima no se va), y recién ahí se borra de verdad,
   en las dos. Hasta la 1.2 era un toast, que caía justo encima de los
   mensajes y del compositor. Si se borran varios seguidos, vuelven todos. */
let borraTimer = 0;
const borrando = new Set();   // los que todavía se pueden deshacer
const borradosTxt = () => (borrando.size > 1 ? `${borrando.size} messages deleted` : 'Message deleted');
async function borrarDeVerdad(ids) {
  clearTimeout(borraTimer);
  borrando.clear();
  chatChrome();
  const ok = await attempt(async () => { await api.chat.remove(ids); return true; }, { errorTitle: "Couldn't delete" });
  if (ok) return;
  for (const id of ids) S.chatFuera.delete(id);   // no se borraron: vuelven a verse
  pintarChat();
}
function venceBorrado() {
  if ($('chat-undo')?.matches(':hover, :focus-within')) borraTimer = setTimeout(venceBorrado, 1000);
  else borrarDeVerdad([...borrando]);
}
function borrarMsg(m) {
  S.chatFuera.add(m.id);
  borrando.add(m.id);
  clearTimeout(borraTimer);
  borraTimer = setTimeout(venceBorrado, 5200);
  pintarChat();
  $('composer-input').focus({ preventScroll: true });   // el botón que tenía el foco se fue con el mensaje
}
function deshacerBorrado() {
  clearTimeout(borraTimer);
  for (const id of borrando) S.chatFuera.delete(id);
  borrando.clear();
  pintarChat();
  $('composer-input').focus({ preventScroll: true });
}

async function borrarChat() {
  const n = chatLista().length;
  if (!n || !(await confirmar({
    title: 'Delete all messages',
    sub: `${plural(n, 'message', 'messages')} will be deleted on both PCs. This can't be undone.`,
    confirmLabel: 'Delete',
    danger: true,
  }))) return;
  await borrarDeVerdad(S.chat.messages.map((m) => m.id));
}

function pintarChat({ bajar = false } = {}) {
  chatChrome();
  if (Router.name !== 'chat') return;
  const sc = $('chat-scroll');
  if (!!sc !== chatLista().length > 0) return Router.refresh();
  if (!sc) return;
  /* Mirando el final, el scroll se acomoda en el acto y el viaje lo hacen los
     mensajes, con los que entran y los que se van (hasta la 1.2 eran dos
     movimientos, y con varios mensajes juntos el scroll suave quedaba a mitad
     de camino). Desde más arriba, baja con el scroll suave. */
  if (alFondo(sc) && !bajando) {
    syncMsgs($('chat-lista'), { acomodar: () => { sc.scrollTop = sc.scrollHeight; } });
    return;
  }
  syncMsgs($('chat-lista'));
  if (!bajar && !bajando) return;
  bajando = !alFondo(sc);
  sc.scrollTo({ top: sc.scrollHeight, behavior: 'smooth' });
}

function chatCambio(nuevo) {
  const ultimo = S.chat.messages.at(-1)?.id;
  S.chat = nuevo;
  const estan = new Set(nuevo.messages.map((m) => m.id));
  for (const id of S.chatFuera) if (!estan.has(id)) { S.chatFuera.delete(id); borrando.delete(id); }
  const u = nuevo.messages.at(-1);
  pintarChat({ bajar: !!u?.mine && u.id !== ultimo });   // lo que escribo yo siempre se ve
  leerChat();
}

/* Llegó algo con Umbral al frente. Si ya se está viendo, no hace falta decirlo. */
function chatNuevo(ids, desde) {
  const el = Router.name === 'chat' && document.querySelector(`#chat-lista > [data-key="${ids.at(-1)}"]`);
  const sc = $('chat-scroll');
  if (el && el.getBoundingClientRect().top < sc.getBoundingClientRect().bottom + el.offsetHeight + 40) return;
  const ver = () => {
    go('chat');
    document.querySelector(`#chat-lista > [data-key="${ids.at(-1)}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };
  const m = S.chat.messages.find((x) => x.id === ids.at(-1));
  Toast.show({ title: `Message from ${desde}`, text: ids.length > 1 ? `${ids.length} new messages` : (m?.text || '').replace(/\s+/g, ' ').slice(0, 90),
    icon: 'chat', duration: 5200, action: { label: 'Show', run: ver } });
}

async function mandarMsg(text) {
  try { await api.chat.send(text); } catch (err) {
    // Vuelve al campo: no se pierde lo escrito.
    const input = $('composer-input');
    if (!input.value) { input.value = text; input.dispatchEvent(new Event('input')); }
    Toast.error("Couldn't send", err.message === 'too-long' ? 'A message can have up to 20,000 characters. Send it as a file.' : pcError(err.message));
  }
}

function wireChat() {
  Composer.init({ onSend: mandarMsg });
  // Pegar una imagen o archivos copiados los manda; el texto se pega en el campo.
  $('composer-input').addEventListener('paste', (e) => {
    const tipos = [...(e.clipboardData?.types || [])];
    if (!tipos.includes('Files') || tipos.includes('text/plain')) return;
    e.preventDefault();
    pegar();
  });
  window.addEventListener('focus', leerChat);
  api.chat.onState(chatCambio);
  api.chat.onNew(chatNuevo);
  api.chat.onIr(() => go('chat'));
}

/* Lo que cambió en una vista: si es la que se ve, se pone al día en el lugar;
   si pasa de vacía a llena (o al revés), se repinta con fundido. La otra se
   pinta con lo último la próxima vez que se entre. */
function sync(v) {
  updateChrome();
  if (Router.name !== v) return;
  const grid = $('grid');
  const llena = VIEWS[v].list().length > 0;
  if (!!grid !== llena) return Router.refresh();
  if (grid) reconcile(grid, items(v), { update: VIEWS[v].update, created: (el) => Icons.mount(el) });
}

function go(v) {
  if (Router.name === v) return;
  closeLightbox();
  Router.go(v);
}

/* ══ El chrome ═══════════════════════════════════════════════════════════════ */

function updateChrome() {
  const v = Router.name;
  numero($('n-in'), S.inbox.length);
  numero($('n-out'), S.out.length);
  $('n-out').classList.toggle('is-hot', S.out.some((i) => !i.delivered));

  // Las herramientas son del encabezado de la vista: solo están las de la que se ve.
  const sweep = $('btn-sweep');
  if (sweep) {
    sweep.disabled = !S.out.some((i) => i.delivered);
    sweep.dataset.tip = sweep.disabled ? 'Remove downloaded: nothing downloaded yet' : 'Remove downloaded';
  }
  const nuke = $('btn-nuke');
  if (nuke) {
    const vacia = v === 'celu' ? !S.out.length : !S.inbox.length;
    nuke.disabled = vacia;
    nuke.dataset.tip = v === 'celu'
      ? (vacia ? 'Nothing to remove' : 'Remove all')
      : (vacia ? 'Nothing to delete' : 'Delete all');
  }
}

function wireChrome() {
  $('win-min').addEventListener('click', () => win.minimize());
  $('win-close').addEventListener('click', () => win.close());
  const maxBtn = $('win-max');
  maxBtn.addEventListener('click', () => win.toggleMaximize());
  win.onMaximized((isMax) => {
    maxBtn.classList.toggle('is-b', isMax);   // los dos íconos se cruzan (.op-iconswap)
    maxBtn.setAttribute('aria-label', isMax ? 'Restore' : 'Maximize');
  });

  // El rail: el router marca el activo, también cuando la vista cambia sola (arrastrar, Enviar a).
  document.querySelectorAll('.op-navitem').forEach((b) => b.addEventListener('click', () => go(b.dataset.view)));

  $('btn-qr').addEventListener('click', toggleQr);
  api.onShortcut(() => { if (Router.name === 'notepad') $('note')?.focus({ preventScroll: true });
    else if (Router.name === 'chat') $('composer-input').focus({ preventScroll: true }); });
  $('file-pick').addEventListener('change', (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    addFiles(files);
  });

  document.addEventListener('keydown', onKey);
  wireDrop();
}

/* Lo del encabezado de la vista que se acaba de pintar. Muere con el pintado:
   cada visita engancha lo suyo y nada se acumula. */
function wireHead(v) {
  $('btn-folder')?.addEventListener('click', () => api.openInbox({ celu: 'outbox', notepad: 'notepad' }[v] || 'inbox'));
  $('btn-nuke')?.addEventListener('click', purgar);
  $('btn-add')?.addEventListener('click', () => $('file-pick').click());
  $('btn-sweep')?.addEventListener('click', quitarBajadas);
  if ($('thumb-size')) wireSize();
  updateChrome();
  pcChrome();
  chatChrome();
}

function quitarBajadas() {
  const done = S.out.filter((i) => i.delivered);
  if (!done.length) return;
  S.out = S.out.filter((i) => !i.delivered);
  sync('celu');
  quitar(() => Promise.all(done.map((item) => api.outbox.remove(item.name))), "Couldn't remove some files", 'celu');
  Toast.show({ title: `${plural(done.length, 'file', 'files')} removed`, icon: 'sweep', duration: 2600 });
}

function onKey(e) {
  if (Modal.isOpen || Menu.isOpen) return;   // el Escape y el Enter son de ellos
  if (e.key === 'Escape') {
    if (qr) closeQr();
    else if (lightbox) closeLightbox();
    else if (buscar?.abierto) buscar.cerrar();
    return;
  }
  // Ctrl+F busca en el Notepad; F3 y Shift+F3 siguen buscando con la barra abierta.
  if (buscar && e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && e.code === 'KeyF') {
    e.preventDefault();
    buscar.abrir();
    return;
  }
  if (buscar?.abierto && e.key === 'F3' && !e.ctrlKey && !e.altKey) {
    e.preventDefault();
    buscar.ir(e.shiftKey ? -1 : 1);
    return;
  }
  // Ctrl 1 a 5 van a cada vista, en el orden del rail. Sale del código
  // físico para que ande igual con el teclado numérico.
  if (e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey) {
    const n = /^(?:Digit|Numpad)([1-9])$/.exec(e.code)?.[1];
    const v = n && document.querySelectorAll('.op-navitem')[n - 1]?.dataset.view;
    if (v) { e.preventDefault(); go(v); return; }
  }
  // En el Notepad, Ctrl + / Ctrl - / Ctrl 0 son de la letra, no del zoom de la ventana.
  if (Router.name === 'notepad' && e.ctrlKey && !e.altKey) {
    const { key: tecla, code } = e;
    const paso = ['+', '='].includes(tecla) || code === 'NumpadAdd' ? 1
      : ['-', '_'].includes(tecla) || code === 'NumpadSubtract' ? -1
      : tecla === '0' || code === 'Numpad0' ? 0 : null;
    if (paso !== null) { e.preventDefault(); letraNotepad(paso); return; }
  }
  if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'v') {
    if (e.target.closest?.('input, textarea, [contenteditable]')) return;
    pegar();
  }
}

async function pegar() {
  if (aPc()) return mandarPc(() => api.pc.paste(), ['Nothing to paste', 'The clipboard has no image or files.']);
  const res = await attempt(() => api.outbox.paste(), { errorTitle: "Couldn't paste" });
  if (!res) return;
  if (res.ok) addOut(res.items, { focus: true });
  else Toast.error('Nothing to paste', 'The clipboard has no image or files.');
}

/* ── Tamaño de las miniaturas ───────────────────────────────────────────── */

/* Cada paso del slider es una cantidad de columnas (a la derecha, menos y más
   grandes). Hasta la 1.2 eran píxeles: casi todo el recorrido no cambiaba nada
   y en un punto la galería saltaba de 3 a 2. Lo que se guarda sigue siendo el
   ancho mínimo en px, así cada tamaño de ventana saca sus columnas. */
const THUMB = { min: 130, max: 420, gap: 16 };

function ponerMiniatura(px) {
  document.documentElement.style.setProperty('--ub-thumb', `${px}px`);
}

/* Las tarjetas van de su lugar y tamaño a los nuevos, y la primera que se
   estaba viendo se queda a la misma altura. */
function cambiarMiniatura(px) {
  const grid = $('grid');
  if (!grid) return ponerMiniatura(px);
  const sc = grid.parentElement;
  const cards = [...grid.children].filter((el) => el.dataset.state !== 'closing');
  const antes = cards.map((el) => el.getBoundingClientRect());
  cards.forEach((el) => { el.__move?.cancel(); el.__move = null; });
  const v = sc.getBoundingClientRect();
  const i = sc.scrollTop > 0 ? cards.findIndex((el) => el.getBoundingClientRect().bottom > v.top) : -1;
  const top = i < 0 ? 0 : cards[i].getBoundingClientRect().top;
  ponerMiniatura(px);
  if (i >= 0) sc.scrollTop += cards[i].getBoundingClientRect().top - top;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const luego = cards.map((el) => el.getBoundingClientRect());
  const fuera = (r) => r.bottom < v.top || r.top > v.bottom;
  cards.forEach((el, n) => {
    const a = antes[n];
    const b = luego[n];
    if (fuera(a) && fuera(b)) return;
    el.__move = el.animate([
      { transformOrigin: '0 0', transform: `translate(${a.left - b.left}px, ${a.top - b.top}px) scale(${a.width / b.width})` },
      { transformOrigin: '0 0', transform: 'none' },
    ], { duration: 280, easing: 'cubic-bezier(.16, 1, .3, 1)' });
  });
}

let thumbTimer = 0;
function wireSize() {
  const s = $('thumb-size');
  const ancho = () => $('view').clientWidth - 48;
  const entran = (px) => Math.max(1, Math.floor((ancho() + THUMB.gap) / (px + THUMB.gap)));
  const relleno = () => s.style.setProperty('--op-pct', `${(s.value / (s.max || 1)) * 100}%`);
  let cols = 0;
  let raf = 0;
  let agarrado = false;
  // Dónde cae el ancho guardado en esta ventana.
  const medir = () => {
    if (agarrado || ancho() <= 0) return;
    cancelAnimationFrame(raf);
    cols = entran(S.thumb);
    s.step = 1;
    s.max = entran(THUMB.min) - entran(THUMB.max);
    s.value = entran(THUMB.min) - cols;
    relleno();
  };
  /* Arrastrando, la perilla sigue al mouse; al soltarla se desliza hasta su
     paso. Con las flechas va de a un paso. */
  const soltar = () => {
    if (!agarrado) return;
    agarrado = false;
    const de = Number(s.value);
    const a = Math.round(de);
    const t0 = performance.now();
    const paso = (t) => {
      const k = Math.min(1, Math.max(0, (t - t0) / 140));
      s.value = de + (a - de) * (1 - (1 - k) ** 3);
      relleno();
      if (k < 1) raf = requestAnimationFrame(paso); else s.step = 1;
    };
    raf = requestAnimationFrame(paso);
  };
  s.addEventListener('pointerdown', () => { cancelAnimationFrame(raf); agarrado = true; s.step = 'any'; });
  for (const e of ['pointerup', 'pointercancel', 'change', 'blur']) s.addEventListener(e, soltar);
  s.addEventListener('input', () => {
    relleno();
    const n = entran(THUMB.min) - Math.round(s.value);
    if (n === cols) return;
    cols = n;
    // Un par de px de margen: achicar apenas la ventana no cambia las columnas.
    S.thumb = Math.min(THUMB.max, Math.max(THUMB.min, Math.floor((ancho() - (n - 1) * THUMB.gap) / n) - 2));
    cambiarMiniatura(S.thumb);
    clearTimeout(thumbTimer);
    thumbTimer = setTimeout(() => window.opal.settings.save({ miniatura: S.thumb }).catch(() => {}), 300);
  });
  medir();
  const ro = new ResizeObserver(medir);
  ro.observe($('view'));
  Router.onLeave(() => ro.disconnect());
}

/* ── QR ─────────────────────────────────────────────────────────────────── */

let qr = null;

/* Desde la 0.4 el servidor pide una llave (pairing.js en el main). El QR la
   lleva adentro, así que el navegador del celu queda vinculado al escanearlo.
   La app del celu no escanea: se vincula con un código de 6 dígitos que vale
   2 minutos y que se anula al cerrar este cartel. */
let pairTimer = 0;

/* Los dos estados de la vinculación (el botón con su nota, y el código con
   su vencimiento) se cruzan en la misma celda, pero la celda mide solo el
   que está prendido. Guardarle el lugar al código dejaba un hueco vacío
   debajo del botón, y Fran prefiere que crezca, como el calendario de Prism
   (oct 2026). El cartel se apoya por abajo: crece hacia arriba, deslizándose
   (pairCelda). */
const pairHTML = () => `
  <div class="ub-pair__idle">
    <button class="op-btn op-btn--secondary op-btn--sm" data-pair="start"><i data-icon="link"></i> Code for the mobile app</button>
    <div class="ub-qr__text ub-pair__nota"></div>
  </div>
  <div class="ub-pair__con" hidden>
    <div class="ub-pair__code op-mono op-copyable">000 000</div>
    <div class="ub-qr__text">Enter it in Umbral Mobile. <span class="ub-pair__left">Expires in 2:00</span></div>
  </div>`;

/* Prende el estado `i` (y antes hace `cambio`, si lo hay) y la celda desliza
   su alto del que tenía al nuevo. Al crecer se abre enseguida y el código
   entra con su retardo; al achicarse espera a que el código casi no se vea
   y recién ahí se pliega, así nunca se ve cortado por el borde. */
function pairCelda(box, i, cambio) {
  const h0 = box.getBoundingClientRect().height;
  box.__glide?.cancel();
  cambio?.();
  celda(box, i);
  const h1 = box.getBoundingClientRect().height;
  if (Math.abs(h1 - h0) < 1 || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const cs = getComputedStyle(document.documentElement);
  const achica = h1 < h0;
  box.__glide = box.animate([{ height: `${h0}px`, overflow: 'clip' }, { height: `${h1}px`, overflow: 'clip' }], {
    duration: parseFloat(cs.getPropertyValue('--op-t-3')) || 280,
    easing: cs.getPropertyValue(achica ? '--op-ease-both' : '--op-ease').trim() || 'ease',
    delay: achica ? 100 : 0,
    fill: 'backwards',
  });
}

const restante = (expires) => {
  const s = Math.max(0, Math.ceil((expires - Date.now()) / 1000));
  return `Expires in ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/* Vuelve al botón, con una nota abajo (se releva en su renglón). */
function pairIdle(nota) {
  if (!qr) return;
  const box = qr.querySelector('.ub-qr__pair');
  pairCelda(box, 0, () => swap(box.querySelector('.ub-pair__nota'), esc(nota), { relevo: true }));
}

function pairStop() {
  clearInterval(pairTimer);
  pairTimer = 0;
}

async function pairStart() {
  const p = await attempt(() => api.pair.start(), { errorTitle: "Couldn't create the code" });
  if (!p || !qr) return;
  const box = qr.querySelector('.ub-qr__pair');
  box.querySelector('.ub-pair__code').textContent = `${p.code.slice(0, 3)} ${p.code.slice(3)}`;
  const left = box.querySelector('.ub-pair__left');
  left.textContent = restante(p.expires);
  pairCelda(box, 1);
  pairStop();
  /* La cuenta corre sola: sin destello (con valor() destellaba cada segundo). */
  pairTimer = setInterval(() => {
    if (!qr) return pairStop();
    if (Date.now() >= p.expires) {
      pairStop();
      return pairIdle('The code expired.');
    }
    numero(left, restante(p.expires), { destello: false });
  }, 1000);
}

async function olvidarDispositivos() {
  closeQr();
  const ok = await confirmar({
    title: 'Forget paired devices?',
    sub: 'Umbral changes its key. Phones and browsers that were already paired will have to pair again.',
    confirmLabel: 'Forget',
    danger: true,
  });
  if (!ok) return;
  const nuevo = await attempt(() => api.pair.revoke(), { errorTitle: "Couldn't change the key" });
  if (!nuevo) return;
  S.qr = nuevo;
  Toast.show({ title: 'Devices forgotten', text: 'Pair your phone again to keep using it.', icon: 'lock', duration: 3600 });
}

function toggleQr() {
  if (qr) return closeQr();
  const btn = $('btn-qr');
  const el = document.createElement('div');
  el.className = 'ub-qr';
  el.innerHTML = `
    <div class="ub-qr__code">${S.qr ? `<img src="${esc(S.qr)}" alt="QR code for ${esc(S.url)}">` : ''}</div>
    <div class="ub-qr__text">Scan it with your phone to open Umbral in its browser, already paired.</div>
    <div class="ub-qr__pair op-celda op-celda--start">${pairHTML()}</div>
    <button class="op-btn op-btn--ghost op-btn--sm ub-qr__forget" data-pair="forget"><i data-icon="lock"></i> Forget devices</button>`;
  Icons.mount(el);
  el.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-pair]');
    if (b?.dataset.pair === 'start') pairStart();
    else if (b?.dataset.pair === 'forget') olvidarDispositivos();
  });
  layer().appendChild(el);
  // El botón está al pie del rail: el cartel se apoya arriba de él por su
  // borde de abajo, así lo que crece (el código de vinculación) crece hacia arriba.
  const a = btn.getBoundingClientRect();
  el.style.left = `${Math.round(Math.max(10, a.left))}px`;
  el.style.bottom = `${Math.round(window.innerHeight - a.top + 8)}px`;
  btn.classList.add('is-open');
  qr = el;

  // Afuera lo cierra; el botón no, que es su toggle.
  el.__afuera = (ev) => { if (!el.contains(ev.target) && !btn.contains(ev.target)) closeQr(); };
  setTimeout(() => document.addEventListener('pointerdown', el.__afuera), 0);
}

function closeQr() {
  if (!qr) return;
  const el = qr;
  qr = null;
  if (pairTimer) { pairStop(); api.pair.cancel(); }   // el código no queda vivo con el cartel cerrado
  document.removeEventListener('pointerdown', el.__afuera);
  $('btn-qr').classList.remove('is-open');
  exit(el, { fallback: 200 });
}

/* ── Purga ──────────────────────────────────────────────────────────────── */

async function purgar() {
  const v = Router.name;
  if (!VIEWS[v]) return;   // en el Notepad no hay nada que purgar
  const celu = v === 'celu';
  const n = celu ? S.out.length : S.inbox.length;
  if (!n) return;
  const okay = await confirmar(celu
    ? { title: 'Remove all from Sent', sub: `${plural(n, 'file', 'files')} will be removed and your phone will stop seeing them. The originals on your PC stay untouched.`, confirmLabel: 'Remove', danger: true }
    : { title: 'Delete all received files', sub: `${plural(n, 'received file', 'received files')} will go to the Recycle Bin.`, confirmLabel: 'Delete', danger: true });
  if (!okay) return;
  if (celu) S.out = []; else S.inbox = [];
  const fue = await attempt(async () => { await (celu ? api.outbox.clear() : api.recibidas.clear()); return true; },
    { errorTitle: celu ? "Couldn't remove the files" : "Couldn't delete the files" });
  if (fue) Toast.show({ title: celu ? 'Sent is empty' : 'Received is empty', icon: 'check', duration: 2600 });
  else if (celu) S.out = await api.outbox.list();   // lo que no se pudo borrar sigue estando
  else S.inbox = await api.recibidas.list();
  // Las tarjetas se esfuman y recién ahí entra el vacío. Mientras tanto se
  // pudo cambiar de vista, o llegar una foto nueva.
  const grid = Router.name === v && $('grid');
  if (!grid || VIEWS[v].list().length) return sync(v);
  reconcile(grid, []);
  updateChrome();
  setTimeout(() => { if (Router.name === v && !VIEWS[v].list().length) Router.refresh(); }, 260);
}

/* ── Arrastrar y soltar ─────────────────────────────────────────────────── */

function wireDrop() {
  let depth = 0;
  let veil = null;
  const isFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  const show = () => {
    if (veil) return;
    veil = document.createElement('div');
    veil.className = 'ub-veil';
    veil.innerHTML = `<div class="ub-veil__card">${Icons.svg(aPc() ? 'pc' : 'phoneDown')}<div class="ub-veil__title">Drop to send to ${aPc() ? esc(S.pc.name) : 'your phone'}</div></div>`;
    layer().appendChild(veil);
  };
  const hide = () => { if (veil) { exit(veil, { fallback: 220 }); veil = null; } };

  document.addEventListener('dragenter', (e) => {
    if (!isFiles(e)) return;
    e.preventDefault();
    // Con la otra PC a la vista, va a ella; desde cualquier otro lado, al celu.
    if (depth++ === 0) { if (!aPc()) go('celu'); show(); }
  });
  document.addEventListener('dragover', (e) => {
    if (!isFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  });
  document.addEventListener('dragleave', (e) => {
    if (!isFiles(e)) return;
    if (--depth <= 0) { depth = 0; hide(); }
  });
  document.addEventListener('drop', (e) => {
    // Texto arrastrado al Notepad (o al buscador): que lo suelte el propio campo.
    if (!isFiles(e) && e.target.closest?.('textarea, input')) return;
    e.preventDefault();   // sin esto Electron navega al archivo soltado
    depth = 0;
    hide();
    if (isFiles(e)) addFiles([...e.dataTransfer.files]);
  });
}

/* ══ Actualización ═══════════════════════════════════════════════════════════
   Una tarjeta abajo a la izquierda (los toasts van a la derecha). Aparece sola
   solo si hay algo que hacer; «al día» y los errores, solo si lo pediste. */

let upd = null;
let updKey = '';
let updDismissed = '';
let updTimer = 0;

const mb = (b) => (b ? ` · ${Math.round(b / 1048576)} MB` : '');   // que el número no quede solo en un renglón
const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);

/* Cada fase dice qué va en el pie: botones (`acts`) o una barra (`bar`, o
   `indet` mientras busca). Siempre hay algo, así el pie nunca desaparece. */
function updView(s) {
  switch (s.phase) {
    // El título del release es «Umbral X — qué trae»: arriba la versión, abajo el qué.
    case 'available': return { ico: 'download', title: `Umbral ${s.version} available`,
      sub: `${cap((s.name || '').split(/\s+[—-]\s+/).slice(1).join(' — ')) || `You have ${s.current}`}${mb(s.bytes)}`,
      acts: [['open', "What's new", 'op-btn--secondary'], ['download', 'Download', 'op-btn--primary']] };
    case 'downloading': return { ico: 'download', title: `Downloading ${s.version}`, sub: `${Math.round(s.pct * 100)} %`, bar: s.pct, sticky: true };
    case 'ready': return { ico: 'check', title: `${s.version} is ready`, sub: "If you don't restart now, it installs when you quit Umbral.",
      acts: [['install', 'Restart', 'op-btn--primary']] };
    case 'checking': return s.manual && { ico: 'spin', title: 'Checking for updates', sub: 'Contacting GitHub', indet: true };
    case 'current': return s.manual && { ico: 'check', title: "You're up to date", sub: `Umbral ${s.current}`, auto: 3200,
      acts: [['close', 'Done', 'op-btn--secondary']] };
    case 'error': if (s.from === 'download') return { ico: 'alert', bad: true, title: `Couldn't download ${s.version}`, sub: s.error,
      acts: [['download', 'Retry', 'op-btn--secondary']] };
      if (s.from === 'signature') return { ico: 'alert', bad: true, title: `${s.version} won't be installed`, sub: s.error,
      acts: [['close', 'OK', 'op-btn--secondary']] };
      return s.manual && { ico: 'alert', bad: true, title: "Couldn't check for updates", sub: s.error,
      acts: [['check', 'Retry', 'op-btn--secondary']] };
    case 'unsupported': return s.manual && { ico: 'alert', bad: true, title: 'No automatic updates', sub: s.reason,
      acts: [['close', 'OK', 'op-btn--secondary']] };
    default: return null;
  }
}

/* La tarjeta se arma UNA vez y cada fase pone al día sus partes en su lugar
   (oct 2026, el arreglo del About de NTX). El pie es una celda: los botones
   y la barra viven en la misma, que mide lo de los botones, así que la
   tarjeta no cambia de alto entre fases. La cruz está siempre y mientras baja
   se apaga. El título y el renglón de abajo se relevan cada uno en su lugar,
   y el ícono solo si cambia. Antes cada fase rearmaba la tarjeta entera con
   un relevo (parpadeaba también lo que no cambiaba) y su alto viajaba. */
function updHTML() {
  return `
    <div class="ub-upd__head">
      <span class="ub-upd__ico"></span>
      <div class="ub-upd__txt">
        <div class="ub-upd__title"></div>
        <div class="ub-upd__sub op-copyable"></div>
      </div>
      <button class="op-iconbtn op-iconbtn--sm ub-upd__x" data-upd="close" aria-label="Close">${Icons.svg('close')}</button>
    </div>
    <div class="op-celda op-celda--mid ub-upd__pie">
      <div class="ub-upd__acts"></div>
      <div class="op-meter" hidden><div class="op-meter__fill"></div></div>
    </div>`;
}

const actsHTML = (acts) => acts.map(([a, l, c]) => `<button class="op-btn op-btn--sm ${c}" data-upd="${a}">${esc(l)}</button>`).join('');

/* Pone la tarjeta en la fase `v`. `primera`: recién armada, todo en el acto. */
function pintarUpd(el, v, primera) {
  const q = (sel) => el.querySelector(sel);
  const poner = (n, html) => { if (primera) n.innerHTML = html; else swap(n, html, { relevo: true }); };
  poner(q('.ub-upd__ico'), v.ico === 'spin' ? Icons.spinner() : Icons.svg(v.ico));
  q('.ub-upd__ico').classList.toggle('is-bad', !!v.bad);
  poner(q('.ub-upd__title'), esc(v.title));
  poner(q('.ub-upd__sub'), esc(v.sub || ''));
  const x = q('.ub-upd__x');
  x.classList.toggle('is-off', !!v.sticky);
  x.tabIndex = v.sticky ? -1 : 0;
  const meter = q('.op-meter');
  meter.classList.toggle('op-meter--indeterminate', !!v.indet);
  if (v.bar != null) q('.op-meter__fill').style.setProperty('--op-pct', `${(v.bar * 100).toFixed(1)}%`);
  if (v.acts) poner(q('.ub-upd__acts'), actsHTML(v.acts));
  celda(q('.ub-upd__pie'), v.acts ? 0 : 1);
}

function hideUpd() {
  clearTimeout(updTimer);
  if (!upd) return;
  exit(upd, { fallback: 260 });
  upd = null;
  updKey = '';
}

function renderUpd(s) {
  const v = updView(s);
  const key = `${s.phase}:${s.version || ''}`;
  if (!v || updDismissed === key) return hideUpd();

  if (!upd) {
    upd = document.createElement('div');
    upd.className = 'ub-upd';
    upd.innerHTML = updHTML();
    pintarUpd(upd, v, true);
    upd.addEventListener('click', (e) => {
      const act = e.target.closest('[data-upd]')?.dataset.upd;
      if (!act) return;
      if (act === 'close') { updDismissed = updKey; hideUpd(); }
      else api.update[act]();
    });
    layer().appendChild(upd);
  } else if (key === updKey && v.bar != null) {
    /* Mientras baja solo cambian el número y la barra: no se rearma la tarjeta.
       El número corre con roll() desde el que se ve, sin destello: con valor()
       destellaba en cada aviso del principal, varias veces por segundo, y el
       % se prendía y apagaba sin parar. Se busca lo vivo, no lo que todavía
       se esfuma en el calco del relevo. */
    const vivo = (sel) => [...upd.querySelectorAll(sel)].find((n) => !n.closest('.op-swap-out'));
    const sub = vivo('.ub-upd__sub');
    if (sub) roll(sub, Math.round(v.bar * 100), (n) => { sub.textContent = `${Math.round(n)} %`; },
      { from: parseInt(sub.textContent, 10) });
    vivo('.op-meter__fill')?.style.setProperty('--op-pct', `${(v.bar * 100).toFixed(1)}%`);
  } else if (key !== updKey) {
    pintarUpd(upd, v, false);
  }
  updKey = key;

  clearTimeout(updTimer);
  if (v.auto) updTimer = setTimeout(() => { updDismissed = key; hideUpd(); }, v.auto);
}

/* Un archivo de datos ilegible se aparta (store.cjs) y la app arranca sin él.
   Sin este aviso, para Fran sus ajustes simplemente desaparecieron. */
async function tellAsides() {
  const list = await window.opal.asides().catch(() => []);
  if (!list.length) return;
  const files = [...new Set(list.map((a) => a.file))];
  Toast.show({
    tone: 'error',
    duration: 0,
    title: files.length === 1 ? `${files[0]} was damaged` : `${files.join(', ')} were damaged`,
    text: `${files.length === 1 ? 'It was' : 'They were'} set aside in the data folder with “.corrupto-” in the name, and Umbral started without ${files.length === 1 ? 'it' : 'them'}.`,
  });
}

/* ══ Arranque ════════════════════════════════════════════════════════════════ */

function syncWindowColor() {
  const hex = colorToken('--op-bg');
  if (hex) win.setBackground(hex);
}

async function boot() {
  Icons.mount(document);      // reemplaza los <i data-icon> del index.html
  Tooltip.init();
  FieldMenu.init();           // el click derecho en un campo: cortar, copiar, pegar
  initClickFlash();
  initScrollFades();
  Shell.init();               // dónde caen los toasts: la esquina de la hoja de la vista
  syncWindowColor();
  $('srv-mark').outerHTML = mark('running');
  Router.define({ recibidas: () => view('recibidas'), celu: () => view('celu'), notepad: viewNotepad, pc: viewPc, chat: viewChat }, $('view'));

  let settings = {};
  try {
    const info = await api.serverInfo();
    S.url = info.url || '';
    let nota;
    [S.inbox, S.out, settings, nota] = await Promise.all([
      api.recibidas.list(), api.outbox.list(), window.opal.settings.get().catch(() => ({})), api.notepad.get(),
    ]);
    S.notepad = nota?.text || '';
    S.pc = await api.pc.get();
    S.chat = await api.chat.get();
    S.qr = await api.qr().catch(() => '');
  } catch (err) {
    console.error(err);
    Toast.error("Couldn't start", err.message);
  }

  $('addr').textContent = S.url;
  S.thumb = Number(settings.miniatura) || 220;
  ponerMiniatura(S.thumb);
  // Hasta la 0.12 el ajuste se llamaba borradorLetra.
  S.notepadLetra = Math.min(LETRA.max, Math.max(LETRA.min, Number(settings.notepadLetra ?? settings.borradorLetra) || LETRA.base));
  ponerLetra(S.notepadLetra);
  wireChrome();
  wireChat();
  Router.onChange(() => { updateChrome(); syncComposer(); });
  Router.go('recibidas');
  updateChrome();
  S.booting = false;

  api.pc.onState(pcCambio);
  api.pc.onIr(() => go('pc'));
  // La PC cambió de red: la dirección y el QR de antes ya no llevan a nada.
  api.onServerInfo(async (info) => {
    S.url = info.url || '';
    S.qr = await api.qr().catch(() => S.qr);
    valor($('addr'), esc(S.url));
    for (const n of document.querySelectorAll('.ub-empty__addr')) valor(n, esc(S.url));
    const img = qr?.querySelector('.ub-qr__code img');
    if (img) { img.src = S.qr; img.alt = `QR code for ${S.url}`; }
  });
  api.recibidas.onNew((item, desde) => {
    addIn(item);
    const t = Toast.show({ title: `${item.image ? 'Image' : 'File'} received${desde ? ` from ${desde}` : ''}`, text: item.name,
      icon: item.image ? 'download' : 'file', duration: 3200 });
    if (!item.image) return;
    const thumb = document.createElement('img');
    thumb.className = 'ub-toast-thumb';
    thumb.src = item.url;
    thumb.alt = '';
    t.el.querySelector(':scope > .op-icon')?.replaceWith(thumb);
  });
  api.pair.onDone((d) => {
    if (pairTimer) { pairStop(); pairIdle('Done, the device is paired.'); }
    Toast.show({ title: 'Device paired', text: d?.device || '', icon: 'check', duration: 3200 });
  });
  api.outbox.onAdded((list, opts) => addOut(list, opts));
  api.notepad.onChanged(notepadDeAfuera);
  // /notepad, desde CC: la ventana ya vino al frente, falta la vista.
  api.notepad.onIr(() => {
    go('notepad');
    $('note')?.focus({ preventScroll: true });
  });
  api.outbox.onDelivered((item) => {
    const cur = S.out.find((i) => i.name === item.name);
    if (!cur) return;
    const first = !cur.delivered;
    cur.delivered = item.delivered;
    sync('celu');
    if (first) Toast.show({ title: 'Downloaded on your phone', text: item.name, icon: 'check', duration: 3200 });
  });
  api.update.onState((s) => {
    if (s.manual) updDismissed = '';   // si lo pediste, se muestra aunque la hayas cerrado antes
    renderUpd(s);
  });
  api.update.state().then(renderUpd);
  tellAsides();

  // El splash se va recién cuando ya hay algo pintado debajo.
  raf2(() => {
    const splash = $('boot-splash');
    if (!splash) return;
    splash.style.opacity = '0';
    splash.addEventListener('transitionend', () => splash.remove(), { once: true });
    setTimeout(() => splash.remove(), 600);
  });

  api.ready();   // recién ahora puede llegar lo de «Enviar a»
}

boot();
