// Umbral — actualizaciones
//
// Sin servidor propio: electron-builder sube un `latest.yml` a cada release de
// GitHub y electron-updater lo lee. La lista de versiones ES la lista de
// releases de kiddshady/umbral.
//
// Se busca sola (al arrancar y cada tantas horas, porque Umbral vive en el
// tray y puede pasar días sin cerrarse), pero no se baja sin que digas que sí:
// el instalador pesa ~100 MB. Si la bajaste y nunca tocás "Reiniciar", entra
// igual la próxima vez que salís de Umbral.
//
// No funciona desde el código fuente ni en la portable (un solo .exe que no
// tiene instalación que reemplazar); en esos casos se dice, no se falla callado.

//
// Nada se instala sin la firma de Fran (src/firma/barrera.cjs): cada release la
// trae en su latest.yml y acá se comprueba contra el instalador bajado.

const { app } = require('electron');
const { ponerBarrera } = require('./src/firma/barrera.cjs');
const { APP_ID } = require('./src/firma/app.cjs');

const RELEASES = 'https://github.com/kiddshady/umbral/releases';
const EVERY_MS = 6 * 60 * 60 * 1000;

let autoUpdater = null;
let barrera = null;
let getWin = () => null;
let onChange = () => {};

// fase: idle · unsupported · checking · current · available · downloading · ready · error
const EMPTY = {
  phase: 'idle',
  current: '',
  version: null,
  name: null,
  bytes: 0,
  pct: 0,
  reason: '',
  error: '',
  url: RELEASES,
  // Si la búsqueda la pidió Fran. Un "estás al día" o un error de red solo se
  // muestran en ese caso: en cada arranque serían puro ruido.
  manual: false,
};

let state = { ...EMPTY };

function set(patch) {
  state = { ...state, ...patch };
  const win = getWin();
  if (win && !win.isDestroyed()) win.webContents.send('update:state', state);
  onChange(state);
  return state;
}

// El error de electron-updater trae stack y URL adentro: alcanza la primera línea.
function message(err) {
  const text = String(err?.message || err || 'Unknown error').split('\n')[0].trim();
  if (/ENOTFOUND|ENETUNREACH|EAI_AGAIN|getaddrinfo/i.test(text)) return "Couldn't reach GitHub. Are you online?";
  if (/ETIMEDOUT|ESOCKETTIMEDOUT/i.test(text)) return "GitHub didn't answer in time.";
  if (/404/.test(text)) return 'The new version is missing the file needed to update.';
  return text;
}

function init(opts) {
  getWin = opts.getWin;
  onChange = opts.onChange || onChange;
  state = { ...EMPTY, current: app.getVersion() };

  // Para probar la tarjeta desde el código: UMBRAL_UPDATE_TEST=1 npm start
  // finge ser la 0.0.1 y consulta los releases reales.
  const devTest = !app.isPackaged && process.env.UMBRAL_UPDATE_TEST;
  if (!app.isPackaged && !devTest) {
    return set({ phase: 'unsupported', reason: 'Running from source, there is nothing to update: use git.' });
  }
  if (process.env.PORTABLE_EXECUTABLE_FILE) {
    return set({ phase: 'unsupported', reason: "The portable version doesn't update itself: download the new .exe from GitHub and replace the one you have." });
  }

  ({ autoUpdater } = require('electron-updater'));
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.logger = null;
  if (devTest) {
    const path = require('path');
    autoUpdater.updateConfigPath = path.join(__dirname, 'dev-app-update.yml');
    autoUpdater.forceDevUpdateConfig = true;
    autoUpdater.currentVersion = '0.0.1';
    state.current = '0.0.1';
  }

  barrera = ponerBarrera(autoUpdater, {
    appId: APP_ID,
    actual: () => state.current,
    alRechazar: (version) => set({ phase: 'error', from: 'signature', version, error: "It doesn't have a valid signature." }),
    ...opts.firma,   // solo los tests: su clave
  });

  // La búsqueda de cada tantas horas no toca una tarjeta que ya ofrece versión:
  // antes la escondía y la volvía a mostrar.
  const callada = () => state.phase === 'available' && !state.manual;
  autoUpdater.on('checking-for-update', () => { if (!callada()) set({ phase: 'checking', error: '', from: '' }); });
  autoUpdater.on('update-available', (info) => barrera.ofrecible(info) && set({
    phase: 'available',
    version: info?.version || null,
    name: String(info?.releaseName || '').trim() || `Umbral ${info?.version || ''}`.trim(),
    bytes: Number(info?.files?.[0]?.size) || 0,
    url: info?.version ? `${RELEASES}/tag/v${info.version}` : RELEASES,
  }));
  autoUpdater.on('update-not-available', () => set({ phase: 'current', version: null }));
  // percent viene 0–100
  autoUpdater.on('download-progress', (p) => set({
    phase: 'downloading',
    pct: Math.max(0, Math.min(1, Number(p?.percent || 0) / 100)),
  }));
  autoUpdater.on('update-downloaded', async (info) => await barrera.bajada(info) && set({
    phase: 'ready',
    version: info?.version || state.version,
    pct: 1,
  }));
  autoUpdater.on('error', (err) => { if (!callada()) fallo(err); });

  setTimeout(() => check(), 8000);
  setInterval(() => check(), EVERY_MS);
  return state;
}

/* `from` dice qué falló: una descarga la pediste vos, así que se avisa siempre;
   una búsqueda automática sin internet, no. El error llega dos veces (el evento
   y la promesa) y la segunda no puede pisar el origen. */
function fallo(err) {
  const from = state.phase === 'downloading' ? 'download' : state.phase === 'error' ? state.from : 'check';
  return set({ phase: 'error', error: message(err), from });
}

async function check({ manual = false } = {}) {
  if (!autoUpdater) return set({ manual });
  // No pisar una búsqueda o descarga en curso, ni tirar una ya bajada.
  if (['checking', 'downloading', 'ready'].includes(state.phase)) return state;
  set({ manual });
  try {
    await autoUpdater.checkForUpdates();
  } catch (err) {
    if (manual || state.phase !== 'available') fallo(err);
  }
  return state;
}

async function download() {
  const reintento = state.phase === 'error' && state.from === 'download';
  if (!autoUpdater || (state.phase !== 'available' && !reintento)) return state;
  set({ phase: 'downloading', pct: 0 });
  try {
    await autoUpdater.downloadUpdate();
  } catch (err) {
    fallo(err);
  }
  return state;
}

async function install(beforeQuit) {
  if (!autoUpdater || state.phase !== 'ready') return false;
  // Antes de avisar que se sale: si no verifica, Umbral sigue como estaba.
  if (!await barrera.lista()) return false;
  // quitAndInstall cierra la app: primero se contesta el IPC, después se sale.
  setImmediate(() => {
    beforeQuit?.();
    autoUpdater.quitAndInstall(true, true);
  });
  return true;
}

module.exports = { init, check, download, install, get: () => state, RELEASES };
