/* ═══════════════════════════════════════════════════════════════════════════
   Test de las actualizaciones (updater.js): nada se instala sin la firma de
   Fran. Electron y electron-updater son de mentira, y las claves de usar y
   tirar: no se baja ni se instala nada.
   ═══════════════════════════════════════════════════════════════════════════ */
import Module, { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
let pass = 0; let fail = 0;
const ok = (n, c, x = '') => { if (c) { pass++; console.log(`  ok   ${n}`); } else { fail++; console.log(`  FALLA ${n} ${x}`); } };
const hasta = async (fn) => { for (let i = 0; i < 100 && !fn(); i++) await new Promise((r) => setTimeout(r, 10)); };

let falso = null;
const original = Module._load;
Module._load = function (pedido, ...r) {
  if (pedido === 'electron') return { app: { getVersion: () => '1.0.0', isPackaged: true } };
  if (pedido === 'electron-updater') return { autoUpdater: falso };
  return original.call(this, pedido, ...r);
};
const updater = require('../updater.js');
const firma = require('../src/firma/firma.cjs');
const { APP_ID } = require('../src/firma/app.cjs');

const { privateKey: priv } = crypto.generateKeyPairSync('ed25519');
const { privateKey: otra } = crypto.generateKeyPairSync('ed25519');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'umbral-firma-'));
function version(v, { clave = priv, firmar = true, appId = APP_ID } = {}) {
  const file = path.join(tmp, `${crypto.randomUUID()}.exe`);
  fs.writeFileSync(file, crypto.randomBytes(4096));
  const info = { version: v, files: [{ size: 1234 }] };
  if (firmar) info.radSignature = firma.firmar(clave, { appId, version: v, sha512: firma.sha512Sync(file) });
  return { file, info };
}
class UpdaterFalso extends EventEmitter {
  constructor(v) {
    super(); this.v = v; this.instaladas = 0; this.installerPath = null;
    this.downloadedUpdateHelper = { versionInfo: null, async clear() { this.versionInfo = null; } };
  }
  async checkForUpdates() { this.emit('checking-for-update'); this.emit('update-available', this.v.info); }
  async downloadUpdate() {
    this.installerPath = this.v.file;
    this.downloadedUpdateHelper.versionInfo = this.v.info;
    this.emit('update-downloaded', { ...this.v.info, downloadedFile: this.v.file });
  }
  install() { this.instaladas++; return true; }
  quitAndInstall(...a) { return this.install(...a); }
}
/** Prende el updater con esa versión publicada, la busca y la baja. */
async function recorrer(v) {
  falso = new UpdaterFalso(v);
  const fases = [];
  updater.init({ getWin: () => null, onChange: (s) => fases.push(s.phase), firma: { publicKey: firma.publicaDe(priv) } });
  await updater.check();
  await updater.download();
  await hasta(() => ['ready', 'error'].includes(updater.get().phase));
  return { u: falso, fases };
}

console.log('\nUna versión firmada');
{
  const { u } = await recorrer(version('1.1.0'));
  ok('queda lista', updater.get().phase === 'ready', updater.get().phase);
  let saliendo = false;
  await updater.install(() => { saliendo = true; });
  await hasta(() => u.instaladas);
  ok('y se instala, avisando que se sale', u.instaladas === 1 && saliendo);
}

console.log('\nLo que no lleva la firma');
{
  const { fases } = await recorrer(version('1.1.0', { firmar: false }));
  ok('sin firma: no se ofrece', !fases.includes('available') && !fases.includes('downloading'), fases.join(' → '));
  const s = updater.get();
  ok('y se dice', s.phase === 'error' && s.from === 'signature' && s.version === '1.1.0', JSON.stringify(s));
}
for (const [nombre, v] of [
  ['otra clave', version('1.1.0', { clave: otra })],
  ['de otra app', version('1.1.0', { appId: 'com.umbrovex.calco' })],
  ['alterada', (() => { const x = version('1.1.0'); fs.appendFileSync(x.file, 'x'); return x; })()],
  ['más vieja que la instalada', version('0.9.0')],
]) {
  const { u, fases } = await recorrer(v);
  await hasta(() => !fs.existsSync(v.file));
  ok(`${nombre}: no queda lista y se borra`, !fases.includes('ready') && !fs.existsSync(v.file), fases.join(' → '));
  ok(`${nombre}: el instalar del cierre se niega`, u.install() === false && u.instaladas === 0);
}
{
  const v = version('1.1.0');
  const { u } = await recorrer(v);
  fs.appendFileSync(v.file, 'x');
  let saliendo = false;
  const r = await updater.install(() => { saliendo = true; });
  ok('cambiada después de lista: no instala ni avisa que se sale', r === false && !saliendo && u.instaladas === 0);
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n═══ ${pass} ok · ${fail} fallas ═══\n`);
process.exit(fail ? 1 : 0);
