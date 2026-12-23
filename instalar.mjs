#!/usr/bin/env node
// Instala el MCP en una carpeta fija del usuario y lo registra. Uso:
//   node instalar.mjs            instala o actualiza, y registra en Claude Code
//   node instalar.mjs --steam    además añade "Canvas of Kings (IA)" a la biblioteca (Steam debe estar cerrado)
//   node instalar.mjs --quitar   deshace el registro, el acceso de Steam y la carpeta (los mapas no se tocan)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';

const HERE = import.meta.dirname, DEST = path.join(os.homedir(), '.canvas-of-kings-mcp'), NAME = 'Canvas of Kings (IA)', APPID = '2498570';
const FILES = ['server.mjs', 'ciudad.mjs', 'bridge.gd', 'GUIA.md', 'README.md', 'package.json', 'instalar.mjs', 'Instalar.cmd'];
const has = f => process.argv.includes(f), same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

export function steamPath() {
  try { return path.normalize(/SteamPath\s+REG_SZ\s+(.+)/.exec(execFileSync('reg', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'], { encoding: 'utf8' }))[1].trim()); } catch { return null; }
}
export function findExe(steam) {
  const libs = [];
  try { for (const m of fs.readFileSync(path.join(steam, 'steamapps', 'libraryfolders.vdf'), 'utf8').matchAll(/"path"\s+"(.+?)"/g)) libs.push(m[1].replace(/\\\\/g, '\\')); } catch {}
  return [process.env.COK_EXE, ...libs.filter(l => fs.existsSync(path.join(l, 'steamapps', `appmanifest_${APPID}.acf`))).map(l => path.join(l, 'steamapps', 'common', 'Canvas of Kings', 'CanvasOfKings.exe'))]
    .find(p => p && fs.existsSync(p)) || null;
}
const claude = (...a) => spawnSync('claude', a, { encoding: 'utf8' });

// ---- shortcuts.vdf (VDF binario): 0 mapa, 1 texto, 2 entero de 32 bits, 8 fin ----
export function parse(b) {
  let p = 0;
  const str = () => { const e = b.indexOf(0, p); if (e < 0) throw new Error('shortcuts.vdf dañado'); const s = b.subarray(p, e); p = e + 1; return s.toString('utf8'); };
  const map = () => { const m = []; for (;;) { if (p >= b.length) throw new Error('shortcuts.vdf dañado'); const t = b[p++]; if (t === 8) return m; const k = str();
    if (t === 0) m.push([k, map()]); else if (t === 1) m.push([k, str()]); else if (t === 2) { m.push([k, b.readUInt32LE(p)]); p += 4; } else throw new Error(`tipo ${t} no reconocido en shortcuts.vdf`); } };
  return map();
}
export function build(m) {
  const out = [], s = t => out.push(Buffer.from(t, 'utf8'), Buffer.from([0]));
  const w = l => { for (const [k, v] of l) { out.push(Buffer.from([Array.isArray(v) ? 0 : typeof v === 'number' ? 2 : 1])); s(k);
    if (Array.isArray(v)) w(v); else if (typeof v === 'number') { const n = Buffer.alloc(4); n.writeUInt32LE(v); out.push(n); } else s(v); } out.push(Buffer.from([8])); };
  w(m); return Buffer.concat(out);
}
const nameOf = e => (e.find(([k]) => k.toLowerCase() === 'appname') || [])[1];
export function shortcuts(old, exe, bridge) { // exe null = quitar
  const root = old?.length ? parse(old) : [['shortcuts', []]];
  if (old?.length && !build(root).equals(old)) throw new Error('No puedo reproducir shortcuts.vdf con exactitud; no lo modifico.');
  const list = root[0][1].map(([, e]) => e), i = list.findIndex(e => nameOf(e) === NAME);
  if (i >= 0) list.splice(i, 1);
  if (exe) list.push([['appid', 0xC0480000 + 1], ['AppName', NAME], ['Exe', `"${exe}"`], ['StartDir', `"${path.dirname(exe)}"`], ['icon', exe], ['ShortcutPath', ''],
    ['LaunchOptions', `--windowed --resolution 1280x720 --script "${bridge}"`], ['IsHidden', 0], ['AllowDesktopConfig', 1], ['AllowOverlay', 1], ['OpenVR', 0], ['Devkit', 0], ['DevkitGameID', ''], ['DevkitOverrideAppID', 0], ['LastPlayTime', 0], ['FlatpakAppID', ''], ['tags', []]]);
  root[0][1] = list.map((e, n) => [String(n), e]);
  return build(root);
}
function steamShortcut(steam, exe) {
  if (!steam) return 'No encuentro Steam.';
  if (/steam\.exe/i.test(execFileSync('tasklist', ['/fi', 'imagename eq steam.exe', '/nh'], { encoding: 'utf8' })))
    return 'Steam está abierto y sobrescribiría el cambio. Ciérralo (Steam → Salir) y repite.';
  const ud = path.join(steam, 'userdata');
  const users = fs.readdirSync(ud).filter(u => /^[1-9]\d*$/.test(u) && fs.existsSync(path.join(ud, u, 'config')));
  const when = u => { try { return fs.statSync(path.join(ud, u, 'config', 'localconfig.vdf')).mtimeMs; } catch { return 0; } };
  if (!users.length) return 'No encuentro ningún usuario de Steam.';
  const f = path.join(ud, users.sort((a, b) => when(b) - when(a))[0], 'config', 'shortcuts.vdf'), old = fs.existsSync(f) ? fs.readFileSync(f) : null;
  if (!old && !exe) return 'No había acceso en Steam.';
  if (old) fs.copyFileSync(f, f + '.copia-antes-de-mcp');
  fs.writeFileSync(f + '.tmp', shortcuts(old, exe, path.join(DEST, 'bridge.gd').replace(/\\/g, '/'))); fs.renameSync(f + '.tmp', f);
  return exe ? `Añadido «${NAME}» a tu biblioteca. Abre Steam para verlo.` : 'Acceso de Steam quitado.';
}

function main() {
  const steam = steamPath();
  if (has('--quitar')) {
    const st = steamShortcut(steam, null);
    if (/está abierto/.test(st)) throw new Error(st); // no dejar un acceso roto en la biblioteca
    console.log('Steam:', st);
    console.log('Claude Code:', (claude('mcp', 'remove', 'canvas-of-kings', '-s', 'user').status === 0) ? 'registro quitado' : 'no estaba registrado');
    for (const f of FILES) fs.rmSync(path.join(DEST, f), { force: true });
    try { fs.rmdirSync(DEST); } catch {}
    return console.log('Desinstalado. Tus mapas siguen en su carpeta.');
  }
  const exe = findExe(steam);
  if (!exe) throw new Error('No encuentro Canvas of Kings. Define COK_EXE con la ruta de CanvasOfKings.exe y repite.');
  fs.mkdirSync(DEST, { recursive: true });
  if (!same(HERE, DEST)) for (const f of FILES) fs.copyFileSync(path.join(HERE, f), path.join(DEST, f));
  console.log('Instalado en', DEST);
  const server = path.join(DEST, 'server.mjs');
  if (!claude('--version').error) {
    claude('mcp', 'remove', 'canvas-of-kings', '-s', 'user');
    const r = claude('mcp', 'add', 'canvas-of-kings', '--scope', 'user', '--env', `COK_EXE=${exe}`, '--', process.execPath, server);
    console.log('Claude Code:', r.status === 0 ? 'registrado' : 'fallo al registrar: ' + (r.stderr || r.stdout));
  } else console.log('Claude Code: no encontrado, registro omitido.');
  console.log('Para otros programas de IA (Claude Desktop, Cursor...), añade a su configuración MCP:\n' +
    JSON.stringify({ mcpServers: { 'canvas-of-kings': { command: process.execPath, args: [server], env: { COK_EXE: exe } } } }, null, 2));
  if (has('--steam')) console.log('Steam:', steamShortcut(steam, exe));
}
if (process.argv[1] && same(process.argv[1], import.meta.filename)) try { main(); } catch (e) { console.error('Error:', e.message); process.exitCode = 1; }
