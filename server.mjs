#!/usr/bin/env node
// Servidor MCP (stdio, sin dependencias) para Canvas of Kings.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { findExe, steamPath } from './instalar.mjs';
import { layout, inside, segDist, rng } from './ciudad.mjs';

const HERE = import.meta.dirname;
const EXE = findExe(steamPath());
const MAPS = path.resolve(process.env.COK_MAPS_DIR || path.join(os.homedir(), 'Documents', 'Canvas of Kings MCP'));
const IPC = path.join(os.tmpdir(), 'canvas-of-kings-mcp');
const EXT = '.mommap';
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- conexión con la app ----------
let catalog = null, starting = null, seq = 0, chain = Promise.resolve();
const ownFiles = new Set();   // mapas abiertos o guardados por este servidor

const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
function alive() {
  const r = readJson(path.join(IPC, 'ready.json'));
  if (!r) return false;
  try { process.kill(r.pid, 0); } catch { return false; }
  try { return Date.now() - fs.statSync(path.join(IPC, 'heartbeat.json')).mtimeMs < 90000; } catch { return true; }
}
function logTail() {
  try {
    return fs.readFileSync(path.join(IPC, 'app.log'), 'utf8').split(/\r?\n/)
      .filter(l => /SCRIPT ERROR|^ERROR|^Error|Parse Error/.test(l)).slice(-5).join('\n');
  } catch { return ''; }
}
async function start() {
  if (alive()) return;
  catalog = null;
  if (!EXE) throw new Error(`No encuentro Canvas of Kings en tus bibliotecas de Steam. Define COK_EXE con la ruta de CanvasOfKings.exe.`);
  fs.mkdirSync(IPC, { recursive: true });
  for (const f of fs.readdirSync(IPC)) fs.rmSync(path.join(IPC, f), { force: true });
  const log = fs.openSync(path.join(IPC, 'app.log'), 'w');
  const child = spawn(EXE, ['--windowed', '--resolution', '1280x720', '--script', path.join(HERE, 'bridge.gd'), '--', IPC],
    { detached: true, stdio: ['ignore', log, log], cwd: IPC });
  fs.closeSync(log);
  let dead = null;
  child.on('exit', c => { dead = c; }); child.on('error', e => { dead = e.message; });
  child.unref();
  const t = Date.now();
  while (!fs.existsSync(path.join(IPC, 'ready.json'))) {
    if (dead !== null) throw new Error(`La app se cerró al arrancar (${dead}). ¿Está Steam abierto?\n${logTail()}`);
    if (Date.now() - t > 180000) throw new Error('La app no respondió en 3 minutos.\n' + logTail());
    await sleep(150);
  }
}
const ensure = () => (starting ??= start().finally(() => { starting = null; }));

function call(cmd, args = {}, timeout = 120000) {
  const run = async () => {
    await ensure();
    const id = `${process.pid}-${++seq}`, req = path.join(IPC, 'request.json'), res = path.join(IPC, `response-${id}.json`);
    const t = Date.now();
    while (fs.existsSync(req) && Date.now() - t < 10000) await sleep(20);
    fs.writeFileSync(`${req}.${process.pid}`, JSON.stringify({ id, cmd, args }));
    fs.renameSync(`${req}.${process.pid}`, req);
    while (!fs.existsSync(res)) {
      if (!alive()) throw new Error('La app se cerró durante la operación; el mapa sin guardar se perdió. La próxima llamada la vuelve a abrir.\n' + logTail());
      if (Date.now() - t > timeout) throw new Error(`Sin respuesta a "${cmd}" tras ${timeout / 1000}s.\n${logTail()}`);
      await sleep(25);
    }
    const out = JSON.parse(fs.readFileSync(res, 'utf8'));
    fs.rmSync(res, { force: true });
    if (out.ok === false) throw new Error(out.error || 'La app no pudo completar la operación.');
    return out;
  };
  const p = chain.then(run, run);
  chain = p.catch(() => {});
  return p;
}

// ---------- catálogo ----------
const nice = s => s.replace(/^(ROOM_FLOOR_|EDGE_|DISTRICT_LAYOUT_|PLOT_|ROOM_)/, '').toLowerCase();
const CATEGORY = { // qué grupos son útiles para colocar a mano
  naturaleza: 'TREE BUSH STONE GRASS FLOWERS BRANCH TRUNK STONE_FRAGMENTS WATER_FLOWER_A',
  edificios: 'COTTAGE HUT_WOODEN HUT_TILES TAVERN TENT MARKET_STALL WELL CHIMNEY LATRINE CELLAR_ENTRANCE FRAMEWORK CRANE',
  fortificacion: 'STONE_TOWER_A STONE_TOWER_B STONE_TOWER_C PALISADE_TOWER_A PILLAR',
  interior: 'CABINET CHAIR TABLE TABLE2 TABLE3 PUB_BAR CARPET BED CURTAIN FIREPLACE DEVICE MUSIC_EQUIPMENT DOOR WINDOW SIGN',
  objetos: 'CRATE CRATE_SINGLE GOODS METAL_GOODS TOOLS STRAW_STUFF WOOD_PILE BEAM CAMPFIRE WATER_SOURCE ROPE_CLOTH ROPE_FLAGS',
  vehiculos: 'BOAT SHIP_A HAND_CART HORSE_CART OX_CART WATER_DOCK_A',
  seres: 'CITIZEN ANIMAL_A BIRD', efectos: 'GLOW_LIGHT SMOKE', workshop: 'WORKSHOP',
};
async function getCatalog() {
  await ensure();
  if (catalog) return catalog;
  const c = await call('catalog');
  for (const o of c.objects) {
    if (o.steam_file_id > 0) { o.type = 'WORKSHOP'; o.id = `WORKSHOP#${o.steam_file_id}`; }
    else if (/^-?\d+$/.test(o.type)) { o.type = 'CUSTOM'; o.id = `CUSTOM#${o.name}`; }
    else o.id = `${o.type}#${o.index + 1}`;
    o.category = Object.keys(CATEGORY).find(k => CATEGORY[k].split(' ').includes(o.type));
  }
  c.placeable = c.objects.filter(o => o.name);
  return (catalog = c);
}
function findAsset(c, q) {
  const k = String(q).trim().toLowerCase();
  const hit = c.placeable.filter(o => o.id.toLowerCase() === k);
  if (hit.length) return hit[0];
  const byName = c.placeable.filter(o => o.name.toLowerCase() === k || o.type.toLowerCase() === k);
  if (byName.length) return byName[0];
  const near = c.placeable.filter(o => (o.name + ' ' + o.id).toLowerCase().includes(k)).slice(0, 8).map(o => o.id);
  throw new Error(`No existe el asset "${q}".` + (near.length ? ` Parecidos: ${near.join(', ')}` : ' Usa canvas_catalog para buscarlo.'));
}
function pick(list, value, prefix, what) {
  const v = String(value).toUpperCase();
  const r = list.find(x => x === v || x === prefix + v);
  if (!r) throw new Error(`${what} "${value}" no existe. Opciones: ${list.map(x => x.replace(prefix, '').toLowerCase()).join(', ')}`);
  return r;
}
const num = (v, n) => { const x = Number(v); if (v === null || v === undefined || !Number.isFinite(x)) throw new Error(`Falta el número "${n}"`); return x; };
const points = p => {
  if (!Array.isArray(p) || p.length < 2) throw new Error('"points" debe ser una lista [[x,y],...]');
  return p.map(q => Array.isArray(q) ? [num(q[0], 'x'), num(q[1], 'y')] : [num(q?.x, 'x'), num(q?.y, 'y')]);
};
const rect = it => { const x = num(it.x, 'x'), y = num(it.y, 'y'), w = num(it.width, 'width') / 2, h = num(it.height, 'height') / 2;
  return { bottom: [[x + w, y + h], [x - w, y + h], [x - w, y - h], [x + w, y - h]], left: [[x - w, y + h], [x - w, y - h], [x + w, y - h], [x + w, y + h]],
    top: [[x - w, y - h], [x + w, y - h], [x + w, y + h], [x - w, y + h]], right: [[x + w, y - h], [x + w, y + h], [x - w, y + h], [x - w, y - h]] }[it.door_side || 'bottom']; };
// diámetro visible de cada luz a escala 1, medido en renders
const LIGHT = { round: [0, 1.35], small: [1, 0.47], half: [2, 0.85], quarter: [3, 0.6] };

// ---------- tintes: texturas PNG propias para colorear lo que la app dibuja en sepia ----------
const crcT = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ n >>> 1 : n >>> 1; return n >>> 0; });
const crc = b => { let c = ~0; for (const x of b) c = crcT[(c ^ x) & 255] ^ c >>> 8; return ~c >>> 0; };
const chunk = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]), o = Buffer.alloc(b.length + 8); o.writeUInt32BE(d.length); b.copy(o, 4); o.writeUInt32BE(crc(b), b.length + 4); return o; };
function png(n, px, m = n) { // ancho n, alto m
  const raw = Buffer.alloc(m * (n * 4 + 1));
  for (let y = 0; y < m; y++) for (let x = 0; x < n; x++) px(x / n, y / m).forEach((v, i) => { raw[y * (n * 4 + 1) + 1 + x * 4 + i] = Math.max(0, Math.min(255, v)); });
  const h = Buffer.alloc(13); h.writeUInt32BE(n, 0); h.writeUInt32BE(m, 4); h[8] = 8; h[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', h), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const PATTERN = { // u: ancho, v: alto (0-1) -> [brillo, opacidad]
  tiles: (u, v) => { const s = v < 0.5 ? 1.12 : 0.8, d = Math.abs(v - 0.5) * 2; // dos aguas con cumbrera horizontal
    return [d < 0.05 ? 1.3 : s * (d * 9 % 1 < 0.16 ? 0.68 : 1) * (0.9 + 0.12 * Math.sin(u * 150)), 1]; },
  hip: (u, v) => { const a = u - 0.5, b = v - 0.5, side = Math.abs(a) > Math.abs(b), d = Math.max(Math.abs(a), Math.abs(b)) * 2; // cuatro aguas
    return [Math.abs(Math.abs(a) - Math.abs(b)) < 0.012 ? 1.3 : (side ? (a < 0 ? 1 : 0.9) : b < 0 ? 1.15 : 0.75) * (d * 9 % 1 < 0.16 ? 0.7 : 1), 1]; },
  planks: (u, v) => [(v * 12 % 1 < 0.1 ? 0.6 : 1) * (0.9 + 0.12 * Math.sin(Math.floor(v * 12) * 7)), 1],
  flat: () => [1, 1],
  disc: (u, v) => [1, Math.max(0, Math.min(1, (0.5 - Math.hypot(u - 0.5, v - 0.5)) * 90))],
  boat: (u, v) => { const t = v * 2 - 1, w = 0.5 * Math.pow(Math.max(0, 1 - Math.abs(t) ** 2.2), 0.6), d = Math.abs(u - 0.5); // casco con proa y popa en vertical
    return [d > w - 0.1 ? 0.7 : v * 24 % 1 < 0.15 ? 0.75 : 1, d < w ? 1 : 0]; },
  soft: (u, v) => { const d = Math.hypot(u - 0.5, v - 0.5) * 2; return [1.1 - 0.35 * (u + v - 1), Math.max(0, Math.min(1, (1 - d) * 3))]; },
};
function tintFile(pattern, color) {
  const f = PATTERN[pattern]; if (!f) throw new Error(`Patrón "${pattern}" no existe. Opciones: ${Object.keys(PATTERN).join(', ')}`);
  const m = /^#?([0-9a-f]{6})$/i.exec(color); if (!m) throw new Error(`Color no válido: ${color}`);
  const c = [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16)), file = path.join(MAPS, 'texturas', `${pattern}-${m[1].toLowerCase()}.png`);
  if (!fs.existsSync(file)) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, png(512, (u, v) => { const [b, a] = f(u, v); return [...c.map(x => x * b), a * 255]; })); }
  return file;
}

const hex = c => { const m = /^#?([0-9a-f]{6})$/i.exec(c); if (!m) throw new Error(`Color no válido: ${c}`); return [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16)); };
function paintFile(it) { // capa de color única: la última forma manda, sin sumar opacidades
  const w = num(it.width, 'width'), h = num(it.height, 'height'), x0 = num(it.x, 'x') - w / 2, y0 = num(it.y, 'y') - h / 2;
  if (!Array.isArray(it.shapes) || !it.shapes.length) throw new Error('paint necesita "shapes"');
  const sh = it.shapes.map(s => ({ c: hex(s.color), a: 255 * (s.intensity ?? 0.5), r: s.radius, x: s.x, y: s.y, w: s.width, p: s.points && points(s.points) }));
  const hit = (s, x, y) => s.r ? Math.hypot(x - s.x, y - s.y) <= s.r : s.w ? s.p.some((q, i) => i && segDist(x, y, s.p[i - 1], q) <= s.w / 2) : inside(x, y, s.p);
  for (const s of sh) if (!s.r && !(s.p && (s.w ? s.p.length > 1 : s.p.length > 2))) throw new Error('Cada forma de paint es {x,y,radius}, {points,width} o {points} con 3 o más puntos');
  for (const s of sh) { // caja de cada forma, para no evaluar geometría fuera de ella
    const g = s.r ? s.r : (s.w || 0) / 2, px = s.r ? [s.x] : s.p.map(q => q[0]), py = s.r ? [s.y] : s.p.map(q => q[1]);
    s.b = [Math.min(...px) - g, Math.max(...px) + g, Math.min(...py) - g, Math.max(...py) + g];
  }
  const near = sh.filter(s => s.b[0] < x0 + w && s.b[1] > x0 && s.b[2] < y0 + h && s.b[3] > y0);
  const k = 760 / Math.max(w, h), W = Math.max(1, Math.round(w * k)), H = Math.max(1, Math.round(h * k));
  const clip = it.clip, holes = it.holes || [];
  const at = (x, y) => { // índice de la forma visible en ese punto, o -1
    for (let i = near.length - 1; i >= 0; i--) { const s = near[i], b = s.b; if (x >= b[0] && x <= b[1] && y >= b[2] && y <= b[3] && hit(s, x, y)) return clip && !inside(x, y, clip) || holes.some(p => inside(x, y, p)) ? -1 : i; }
    return -1; };
  const ids = new Int16Array(W * H), cx = i => x0 + (i + 0.5) / k, cy = j => y0 + (j + 0.5) / k, q = 0.25 / k;
  const outline = [...near.map(s => s.r ? { r: s.r, x: s.x, y: s.y } : { e: s.p.map((p, i) => s.w ? i && [s.p[i - 1], p] : [s.p.at(i - 1), p]).filter(Boolean), w: (s.w || 0) / 2 }), ...[clip, ...holes].filter(Boolean).map(p => ({ e: p.map((v, i) => [p.at(i - 1), v]), w: 0 }))];
  const B = 8, reach = B * 0.75 / k; // un bloque lejos de todo contorno es de un solo color
  for (let j = 0; j < H; j += B) for (let i = 0; i < W; i += B) {
    const x = x0 + (i + B / 2) / k, y = y0 + (j + B / 2) / k;
    const edge = outline.some(o => o.r ? Math.abs(Math.hypot(x - o.x, y - o.y) - o.r) < reach : o.e.some(([a, b]) => Math.abs(segDist(x, y, a, b) - o.w) < reach)), v = edge ? 0 : at(x, y);
    for (let m = j; m < Math.min(H, j + B); m++) for (let n = i; n < Math.min(W, i + B); n++) ids[m * W + n] = edge ? at(cx(n), cy(m)) : v;
  }
  // Piezas contiguas: se funden en una franja. Con alfa 1-(1-a)^peso y pesos que suman 1, el resultado es idéntico al de una sola capa.
  const F = it.feather, ramp = (d, on) => on ? Math.max(0, Math.min(1, d / F.size)) : 1;
  const blend = F ? (i, j) => ramp(cx(i) - x0, F.left) * ramp(x0 + w - cx(i), F.right) * ramp(cy(j) - y0, F.top) * ramp(y0 + h - cy(j), F.bottom) : null;
  const pixel = (u, v) => { // solo los píxeles de borde se suavizan, con 4 muestras
    const i = Math.round(u * W), j = Math.round(v * H), n = j * W + i, id = ids[n];
    if (i && j && i < W - 1 && j < H - 1 && ids[n - 1] === id && ids[n + 1] === id && ids[n - W] === id && ids[n + W] === id) return id < 0 ? [0, 0, 0, 0] : [...near[id].c, near[id].a];
    const x = cx(i), y = cy(j), m = [at(x - q, y - q), at(x + q, y - q), at(x - q, y + q), at(x + q, y + q)].filter(d => d >= 0).map(d => near[d]);
    if (!m.length) return [0, 0, 0, 0];
    const avg = f => m.reduce((t, s) => t + f(s), 0) / m.length; return [avg(s => s.c[0]), avg(s => s.c[1]), avg(s => s.c[2]), avg(s => s.a) * m.length / 4]; };
  const data = png(W, !blend ? pixel : (u, v) => { const p = pixel(u, v), t = blend(Math.round(u * W), Math.round(v * H)); if (t < 1) p[3] = 255 * (1 - (1 - p[3] / 255) ** t); return p; }, H);
  const file = path.join(MAPS, 'texturas', `pintura-${crc(data).toString(16)}.png`);
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, data); return file;
}

function toOps(c, it) {
  const base = { tag: it.tag, layer: it.layer };
  const obj = a => ({ ...base, kind: 'object', type_id: a.type_id, path: a.path, steam_file_id: a.steam_file_id,
    x: num(it.x, 'x'), y: num(it.y, 'y'), rotation: it.rotation ?? 0, height: it.elevation ?? 0 });
  switch (it.kind) {
    case 'object': return { ...obj(findAsset(c, it.asset)), scale: it.scale ?? 1 };
    case 'light': {
      const s = LIGHT[it.shape || 'round'];
      if (!s) throw new Error(`Forma de luz desconocida: ${it.shape}. Opciones: ${Object.keys(LIGHT).join(', ')}`);
      return { ...obj(findAsset(c, `GLOW_LIGHT#${s[0] + 1}`)), scale: (it.size ?? 4) / s[1], color: it.color || '#ffa040', intensity: it.intensity ?? 0.3 };
    }
    case 'smoke': return { ...obj(findAsset(c, 'SMOKE#1')), scale: it.scale ?? 1, ...(it.color ? { color: it.color, intensity: it.intensity ?? 1 } : {}) };
    case 'label': return { ...base, kind: 'label', x: num(it.x, 'x'), y: num(it.y, 'y'), text: String(it.text ?? ''), rotation: it.rotation ?? 0,
      size: it.size ?? 24, color: it.color, background: it.background, frame: it.frame };
    case 'tint': case 'paint': case 'image': {
      const file = it.kind === 'paint' ? paintFile(it) : it.kind === 'tint' ? tintFile(it.pattern || 'flat', it.color || '#b03a26') : path.resolve(MAPS, String(it.path ?? ''));
      if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`No existe la imagen ${file}`);
      return { ...base, kind: 'image', path: file, x: num(it.x, 'x'), y: num(it.y, 'y'), width: num(it.width, 'width'), height: num(it.height, 'height'),
        rotation: it.rotation ?? 0, alpha: it.kind === 'paint' ? 1 : it.intensity ?? (it.kind === 'tint' ? 0.55 : 1), height_y: it.elevation ?? { tint: 8, paint: 0.02, image: 0 }[it.kind], on_top: it.on_top ?? it.kind === 'tint' };
    }
    case 'path': case 'area': case 'room': {
      const list = c.paths.filter(p => it.kind === 'room' ? p.room : it.kind === 'area' ? p.area && !p.room : !p.area);
      const pre = it.kind === 'room' ? 'ROOM_' : it.kind === 'area' ? 'PLOT_' : '';
      const type = pick(list.map(p => p.type), it.type, pre, `Tipo de ${it.kind}`);
      const def = list.find(p => p.type === type);
      const op = { ...base, kind: 'path', type_id: def.type_id, points: it.points ? points(it.points) : it.kind === 'path' ? points(null) : rect(it), height: it.elevation ?? 0 };
      if (it.floor) op.floor = pick(c.floors, it.floor, 'ROOM_FLOOR_', 'Suelo');
      if (it.wall) op.wall = pick(c.walls, it.wall, 'ROOM_', 'Muro');
      if (it.edge) op.edge = pick(c.edges, it.edge, 'EDGE_', 'Borde');
      if (it.layout) op.layout = pick(c.layouts, it.layout, 'DISTRICT_LAYOUT_', 'Trazado de distrito');
      for (const k of ['furnish', 'no_walls', 'smooth', 'closed', 'water_color']) if (it[k] !== undefined) op[k] = it[k];
      if (it.kind === 'path' && it.width !== undefined) op.width = num(it.width, 'width');
      return op;
    }
  }
  throw new Error(`kind desconocido: "${it.kind}"`);
}
async function addOps(ops, describe) {
  const out = [];
  for (let i = 0; i < ops.length; i += 400) {
    const r = await call('add', { items: ops.slice(i, i + 400), settle: ops.some(o => o.kind === 'path') }, 300000);
    out.push(...r.results);
  }
  const bad = out.map((r, i) => r.error ? `#${i} (${describe(i)}): ${r.error}` : null).filter(Boolean);
  return { ids: out.map(r => r.id || null), bad };
}

// ids consecutivos como rangos: ["e1-e200","e205"]
function ranges(ids) {
  const out = [];
  for (const n of ids.filter(Boolean).map(i => +i.slice(1)).sort((a, b) => a - b)) { const l = out.at(-1); l && n === l[1] + 1 ? l[1] = n : out.push([n, n]); }
  return out.map(([a, b]) => a === b ? `e${a}` : `e${a}-e${b}`);
}
const expand = ids => ids.flatMap(i => { const m = /^e(\d+)-e(\d+)$/.exec(i); if (!m) return [i];
  if (+m[2] < +m[1] || m[2] - m[1] > 20000) throw new Error(`Rango no válido: ${i}`); return Array.from({ length: m[2] - m[1] + 1 }, (_, k) => `e${+m[1] + k}`); });

// ---------- archivos ----------
function mapPath(name) {
  let p = path.isAbsolute(name) ? path.normalize(name) : path.resolve(MAPS, name);
  if (!path.isAbsolute(name) && path.relative(MAPS, p).startsWith('..')) throw new Error('El nombre del mapa no puede salir de la carpeta de mapas.');
  if (!p.toLowerCase().endsWith(EXT)) p += EXT;
  return p;
}
// La app guarda rutas absolutas de imagen. Si el mapa se movió con su carpeta "texturas", se reenlazan.
function relink(p) {
  let d; try { d = JSON.parse(fs.readFileSync(p, 'utf8')); } catch { throw new Error(`${p} no es un mapa válido`); }
  let fixed = 0; const missing = new Set();
  for (const i of d.deco_images || []) {
    if (!i.bg_image_path || fs.existsSync(i.bg_image_path)) continue;
    const f = path.join(path.dirname(p), 'texturas', path.basename(i.bg_image_path));
    if (fs.existsSync(f)) { i.bg_image_path = f.replace(/\\/g, '/'); fixed++; } else missing.add(i.bg_image_path);
  }
  if (fixed) fs.writeFileSync(p, JSON.stringify(d));
  return { ...(fixed && { imagenes_reenlazadas: fixed }), ...(missing.size && { imagenes_no_encontradas: [...missing] }) };
}

// ---------- herramientas ----------
const text = t => ({ content: [{ type: 'text', text: typeof t === 'string' ? t : JSON.stringify(t) }] });
const withImage = (t, file) => ({ content: [{ type: 'text', text: t },
  { type: 'image', data: fs.readFileSync(file).toString('base64'), mimeType: /\.jpe?g$/i.test(file) ? 'image/jpeg' : 'image/png' }] });
const N = d => ({ type: 'number', description: d }), S = d => ({ type: 'string', description: d }), B = d => ({ type: 'boolean', description: d });
const PTS = { type: 'array', description: 'Puntos [[x,y],...]', items: { type: 'array', items: { type: 'number' } } };
const GRID = { type: 'object', description: 'Área del mapa y rejilla', properties: {
  columns: N('Casillas de ancho (30)'), rows: N('Casillas de alto (20)'), tile_units: N('Unidades de mundo por casilla (1). Una puerta mide ~0.6, un árbol ~1.5.'),
  show_lines: B('Mostrar líneas de rejilla'), hex: B('Rejilla hexagonal'), color: S('Color #rrggbb o #rrggbbaa'), tile_pixels: N('Píxeles por casilla al exportar desde la app (70)') } };
const ENV_VALUES = { type: 'object', description: 'Ajustes finos: light_color, light_energy, ambient_color, ambient_brightness, ambient_contrast, ambient_saturation, black_level, shadow_position (0-360), shadow_length, shadow_opactiy (así lo escribe la app), glow_light_alpha, glow_light_color, water_color, smoke_color, wind_direction, wind_strength, snow_strength, snow_layer, snow_color, rain_strength, rain_color, fog_color, fog_density, fog_brightness, fog_threshold (0 = sin niebla), cloud_threshold', additionalProperties: true };
const TEMPLATE = { type: 'string', enum: ['reset', 'printer', 'sepia', 'grey', 'night', 'warm', 'funky', 'fog', 'winter'], description: 'Plantilla de ambiente de la app (reset = día)' };

const TOOLS = {
  canvas_guide: {
    description: 'Guía base para crear mapas: ficha a rellenar, orden de capas, medidas reales, técnicas de color y recetas de luz. LÉELA ANTES de crear o recrear un mapa.',
    props: {}, run: async () => text(fs.readFileSync(path.join(HERE, 'GUIA.md'), 'utf8')),
  },
  canvas_status: {
    description: 'Abre Canvas of Kings si no está abierto (tarda ~35 s la primera vez) y devuelve el estado. Requiere Steam abierto.',
    props: {}, run: async () => { const s = await call('status'); return text({ ...s, maps_folder: MAPS }); },
  },
  canvas_catalog: {
    description: 'Busca elementos colocables, incluidos los del Workshop suscritos. Sin filtros, resume categorías, tipos de trazado, área, sala, suelos, muros y bordes. Con images=true devuelve miniaturas para elegir entre variantes con el mismo nombre.',
    props: { search: S('Texto a buscar en nombre, tipo o etiquetas (en inglés: table, crate, tree...)'), category: { type: 'string', enum: Object.keys(CATEGORY) }, images: B('Incluir hoja de miniaturas (máx. 64)') },
    run: async a => {
      const c = await getCatalog();
      if (!a.search && !a.category) {
        const cats = {};
        for (const o of c.placeable) if (o.category) ((cats[o.category] ??= {})[o.type] ??= 0, cats[o.category][o.type]++);
        return text({ assets_por_categoria: cats, workshop: c.placeable.filter(o => o.type === 'WORKSHOP').map(o => ({ id: o.id, name: o.name })),
          path_types: c.paths.filter(p => !p.area).map(p => p.type.toLowerCase()), area_types: c.paths.filter(p => p.area && !p.room).map(p => nice(p.type)),
          room_types: c.paths.filter(p => p.room).map(p => nice(p.type)), floors: c.floors.map(nice), walls: c.walls.map(nice), edges: c.edges.map(nice),
          district_layouts: c.layouts.map(nice), light_shapes: Object.keys(LIGHT), environments: c.environments,
          nota: 'id de asset = TIPO#n (n desde 1), p. ej. TREE#2' });
      }
      const k = (a.search || '').toLowerCase();
      const r = c.placeable.filter(o => (!a.category || o.category === a.category) && (o.name + ' ' + o.type + ' ' + o.terms).toLowerCase().includes(k));
      if (!r.length) return text('Sin resultados.');
      if (!a.images) return text(r.map(o => `${o.id}  ${o.name}`).join('\n'));
      const shown = r.slice(0, 64), f = path.join(IPC, 'icons.png');
      await call('icons', { path: f, paths: shown.map(o => o.path), columns: 8 });
      const rows = []; for (let i = 0; i < shown.length; i += 8) rows.push(`fila ${i / 8 + 1}: ` + shown.slice(i, i + 8).map(o => o.id).join(' | '));
      return withImage(rows.join('\n') + (r.length > 64 ? `\n(${r.length - 64} más; afina la búsqueda)` : ''), f);
    },
  },
  canvas_new_map: {
    description: 'Empieza un mapa vacío. DESCARTA lo que haya abierto sin guardar en la ventana del MCP. Coordenadas: x a la derecha, y hacia abajo, (0,0) en el centro.',
    props: { environment: TEMPLATE, environment_values: ENV_VALUES, grid: GRID },
    run: async a => {
      const g = { columns: 30, rows: 20, tile_units: 1, show_lines: false, ...a.grid };
      const r = await call('new', { environment: { template: a.environment || 'reset', values: a.environment_values || {} }, grid: g });
      const { width: w, height: h } = r.area;
      return text(`Mapa nuevo de ${w}×${h} unidades. x de ${-w / 2} a ${w / 2}, y de ${-h / 2} a ${h / 2}.`);
    },
  },
  canvas_open_map: {
    description: 'Abre un mapa .mommap (nombre dentro de la carpeta de mapas o ruta absoluta). Descarta lo no guardado.',
    props: { name: S('Nombre o ruta absoluta') }, required: ['name'],
    run: async a => { const p = mapPath(a.name); if (!fs.existsSync(p)) throw new Error(`No existe ${p}`); const relinked = relink(p); const r = await call('open', { path: p }, 600000); ownFiles.add(p.toLowerCase()); return text({ ...r, ...relinked }); },
  },
  canvas_list_maps: {
    description: 'Lista los mapas guardados en la carpeta del MCP.', props: {},
    run: async () => text({ folder: MAPS, maps: fs.existsSync(MAPS) ? fs.readdirSync(MAPS).filter(f => f.endsWith(EXT)) : [] }),
  },
  canvas_save_map: {
    description: 'Guarda el mapa como .mommap editable en Canvas of Kings.',
    props: { name: S('Nombre o ruta absoluta'), overwrite: B('Permitir sobrescribir un archivo que este servidor no ha creado ni abierto') }, required: ['name'],
    run: async a => {
      const p = mapPath(a.name);
      if (fs.existsSync(p) && !a.overwrite && !ownFiles.has(p.toLowerCase())) throw new Error(`Ya existe ${p}. Usa otro nombre u overwrite=true.`);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      const r = await call('save', { path: p }); ownFiles.add(p.toLowerCase());
      return text(`Guardado en ${p}` + (r.unsaved_objects ? ` (aviso: ${r.unsaved_objects} objetos no llegaron a guardarse)` : ''));
    },
  },
  canvas_add: {
    description: `Añade elementos (hasta 2000 por llamada). Devuelve un id por elemento. Cada item lleva "kind":
- object: asset, x, y, rotation, scale. Los objetos pequeños se apilan solos sobre mesas.
- light: x, y, shape (round|small|half|quarter), size (diámetro en unidades), color, intensity 0-1 (0.2-0.35 natural; más de 0.5 tapa lo que hay debajo), rotation. Para un foco creíble superpón una grande tenue y otra pequeña en el mismo punto. Lucen sobre todo con ambiente night; para noche cerrada baja ambient_brightness a ~0.6.
- smoke: x, y, scale, color.
- path: type (road_1..7, river_flat, river_deep, river_sewer, stone_wall_1..4, fence_1..3, palisade_1..3, hedge, hedge_trees, bridge_1..2, quay_1, stairs_wood, stairs_stone, roof_tiles...), points, closed (murallas y vallas), width (multiplicador en caminos y ríos), smooth. Los puentes llevan 2 puntos.
- area: type (forest, field, market, cottages, lumberyard, tent_camp, citizens, district_farmers|craftsmen|merchants, lake, ocean, plateau, land_wall), points (o x,y,width,height). plateau pinta suelo: floor + edge. La app puebla el interior al azar.
- room: type (bed_room, kitchen, bar_room, chapel, blacksmith, laboratory, storage, hallway), x,y,width,height (o points), wall, floor, furnish (muebles, puerta y ventanas automáticos; true), door_side (top|right|bottom|left), no_walls. Área máx. 30 unidades². Con furnish=false no hay puerta: colócala con un object DOOR#n.
- tint: x, y, width, height, rotation, color, pattern (tiles dos aguas con cumbrera a lo ancho|hip cuatro aguas|planks|flat|disc círculo nítido|soft círculo difuso|boat casco), intensity (opacidad, 0.55). Colorea lo que hay debajo; es la forma de tener tejados rojos o árboles verdes.
- paint: x, y, width, height (zona) y shapes: [{points,color,intensity} polígono | {points,width,...} trazo | {x,y,radius,...} círculo]. Colorea el SUELO en una sola capa bajo los objetos; la última forma manda. Resolución fija por imagen: en mapas grandes divide la zona en varios paint de unas 15 unidades con las mismas shapes.
- image: path (PNG/JPG), x, y, width, height, rotation, intensity (opacidad).
- label: x, y, text, size (en píxeles de la imagen final: a más "pixels" en el render, más pequeña se ve), color, background, frame.
Comunes: layer (capa), tag, elevation. Orden recomendado: terreno, agua, caminos, salas, objetos, luces, etiquetas.`,
    props: { items: { type: 'array', items: { type: 'object', properties: {
      kind: { type: 'string', enum: ['object', 'light', 'smoke', 'path', 'area', 'room', 'label', 'tint', 'paint', 'image'] }, shapes: { type: 'array', items: { type: 'object' }, description: 'Formas de paint' }, pattern: { type: 'string', enum: Object.keys(PATTERN) }, path: S('Archivo de imagen (kind image)'), on_top: B('Dibujar por encima de todo'), asset: S('id TIPO#n o nombre'), type: S('Tipo de path/area/room'),
      x: N('Centro x'), y: N('Centro y'), width: N('Ancho; en path, multiplicador'), height: N('Alto en y (room/area)'), points: PTS, rotation: N('Grados, sentido horario'), scale: N('Escala'),
      shape: { type: 'string', enum: Object.keys(LIGHT) }, size: N('Diámetro de luz o tamaño de texto'), color: S('#rrggbb'), intensity: N('0-1'), text: S('Texto'), background: S('#rrggbbaa'), frame: B('Marco de la etiqueta'),
      wall: S('Muro'), floor: S('Suelo'), edge: S('Borde de plateau'), layout: S('Trazado de distrito'), furnish: B('Amueblar'), no_walls: B('Sin muros'), door_side: { type: 'string', enum: ['top', 'right', 'bottom', 'left'] },
      closed: B('Cerrar trazado'), smooth: B('Curvar'), water_color: S('#rrggbb'), layer: S('Capa'), tag: S('Etiqueta propia'), elevation: N('Altura') }, required: ['kind'] } } }, required: ['items'],
    run: async a => {
      if (!Array.isArray(a.items) || !a.items.length) throw new Error('"items" está vacío');
      if (a.items.length > 2000) throw new Error('Máximo 2000 elementos por llamada');
      const c = await getCatalog(), errs = [];
      const ops = a.items.map((it, i) => { try { return toOps(c, it); } catch (e) { errs.push(`#${i}: ${e.message}`); return null; } });
      if (errs.length) throw new Error('No se añadió nada. Corrige:\n' + errs.join('\n'));
      const { ids, bad } = await addOps(ops, i => a.items[i].type || a.items[i].asset || a.items[i].kind);
      return { ...text(`Añadidos ${ids.filter(Boolean).length} de ${ids.length}. ids: ${JSON.stringify(ids)}` + (bad.length ? `\nRechazados:\n${bad.join('\n')}` : '')), isError: bad.length === ids.length };
    },
  },
  canvas_scatter: {
    description: 'Esparce objetos al azar dentro de un polígono, con distancia mínima y zonas a evitar. Ideal para vegetación, rocas y escombros.',
    props: { assets: { type: 'array', items: { type: 'string' }, description: 'ids; repite uno para que salga más' }, points: PTS, count: N('Cantidad deseada (máx. 1000)'), min_distance: N('Separación mínima (0.8)'),
      avoid: { type: 'array', items: PTS, description: 'Polígonos a evitar' }, scale_min: N('0.8'), scale_max: N('1.2'), seed: N('Semilla'), layer: S('Capa') }, required: ['assets', 'points', 'count'],
    run: async a => {
      const c = await getCatalog(), as = a.assets.map(x => findAsset(c, x)), poly = points(a.points), avoid = (a.avoid || []).map(points);
      if (!as.length || poly.length < 3) throw new Error('Hacen falta assets y un polígono de 3 o más puntos');
      const r = rng(a.seed ?? (Math.random() * 1e9 | 0)), want = Math.min(1000, Math.max(1, num(a.count, 'count'))), d = a.min_distance ?? 0.8, lo = a.scale_min ?? 0.8, hi = a.scale_max ?? 1.2;
      const xs = poly.map(p => p[0]), ys = poly.map(p => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), pts = [];
      for (let i = 0; i < want * 40 && pts.length < want; i++) {
        const x = x0 + r() * (x1 - x0), y = y0 + r() * (y1 - y0);
        if (inside(x, y, poly) && !avoid.some(p => inside(x, y, p)) && pts.every(p => Math.hypot(p[0] - x, p[1] - y) >= d)) pts.push([x, y]);
      }
      if (!pts.length) throw new Error('No cabe ningún objeto con esas condiciones');
      const ops = pts.map(([x, y]) => { const o = as[r() * as.length | 0]; return { kind: 'object', type_id: o.type_id, path: o.path, steam_file_id: o.steam_file_id, x, y, rotation: r() * 360, scale: lo + r() * (hi - lo), layer: a.layer }; });
      const { ids, bad } = await addOps(ops, () => 'objeto');
      return text(`Esparcidos ${ids.filter(Boolean).length} de ${want} pedidos. ids: ${JSON.stringify(ids.filter(Boolean))}` + (bad.length ? `\n${bad.join('\n')}` : ''));
    },
  },
  canvas_city: {
    description: `Construye una ciudad, pueblo o barrio entero con una sola orden: pinta calles y manzanas, alinea casas a las calles y plazas, rellena huecos y añade tejados de color, árboles y objetos. No pisa calles, plazas ni "avoid". Úsala en vez de escribir casas una a una. No crea agua, murallas ni monumentos: ponlos con canvas_add (agua antes; murallas, fuentes y barcos después). No detecta lo que ya hay en el mapa: indícalo en "avoid". Devuelve rangos de ids que canvas_remove acepta, para borrar y repetir con otra semilla.`,
    props: { area: { ...PTS, description: 'Contorno del terreno edificable [[x,y],...]' },
      streets: { type: 'array', description: 'Calles. Principales 1.5-2 de ancho, callejones 0.5-0.8', items: { type: 'object', properties: { points: PTS, width: N('Ancho en unidades (1)') }, required: ['points'] } },
      plazas: { type: 'array', description: 'Plazas circulares, sin edificar', items: { type: 'object', properties: { x: N('x'), y: N('y'), radius: N('Radio') }, required: ['x', 'y', 'radius'] } },
      avoid: { type: 'array', items: PTS, description: 'Polígonos que quedan sin edificar ni pintar (agua, jardines, muelles)' },
      landmarks: { type: 'array', description: 'Edificios grandes en un sitio exacto; se colocan primero', items: { type: 'object', properties: { x: N('x'), y: N('y'), width: N('Largo de la cumbrera'), height: N('Fondo'), rotation: N('Grados'), tiled: B('Teja (true) o madera (false)') }, required: ['x', 'y', 'width', 'height'] } },
      density: N('0.1 aldea dispersa, 0.5 pueblo, 1 casco antiguo apretado (0.9)'), house_scale: N('Tamaño de las casas (1)'), tiled_share: N('Parte de tejados de teja, 0-1 (0.3)'), max_houses: N('Tope de casas (600, máx. 1500)'),
      roof_colors: { type: 'array', items: { type: 'string' }, description: 'Tonos de teja #rrggbb' }, wood_colors: { type: 'array', items: { type: 'string' }, description: 'Tonos de tejado de madera' }, tree_colors: { type: 'array', items: { type: 'string' }, description: 'Tonos de follaje' },
      tint: B('Colorear tejados y árboles (true); false deja el sepia de la app'), trees: N('Número de árboles (según superficie)'), props: N('Número de objetos sueltos (según superficie)'),
      ground: S('Suelo de la app para el terreno (paving_stones); none = usar el que ya haya'), edge: S('Borde del terreno (none; blocky_stones para orillas)'), paint: B('Pintar calles y manzanas (true)'), street_color: S('#ffeec4'), block_color: S('#141a22'), seed: N('Semilla (1): misma semilla, misma ciudad'), layer: S('Capa') }, required: ['area'],
    run: async a => {
      const area = points(a.area); if (area.length < 3) throw new Error('"area" necesita 3 o más puntos');
      const lim = (v, d, lo, hi, n) => { const x = v === undefined ? d : num(v, n); if (x < lo || x > hi) throw new Error(`"${n}" debe estar entre ${lo} y ${hi}`); return x; };
      const list = k => { if (a[k] !== undefined && !Array.isArray(a[k])) throw new Error(`"${k}" debe ser una lista`); return a[k] || []; };
      const streets = list('streets').map(s => ({ points: points(s.points), width: lim(s.width, 1, 0.1, 20, 'width') }));
      const plazas = list('plazas').map(p => ({ x: num(p.x, 'x'), y: num(p.y, 'y'), radius: lim(p.radius, undefined, 0.1, 200, 'radius') }));
      const avoid = list('avoid').map(points); if (avoid.some(p => p.length < 3)) throw new Error('Cada polígono de "avoid" necesita 3 o más puntos');
      const landmarks = list('landmarks').map(l => ({ ...l, x: num(l.x, 'x'), y: num(l.y, 'y'), width: lim(l.width, undefined, 0.3, 30, 'width'), height: lim(l.height, undefined, 0.3, 30, 'height') }));
      const colors = (k, d) => { const l = list(k).length ? a[k] : d; l.forEach(hex); return l; };
      const roof = colors('roof_colors', ['#b8321c', '#a62a18', '#c43c20', '#962414']), wood = colors('wood_colors', ['#94662f', '#7d5628', '#8a7a62', '#6b5236']), leaf = colors('tree_colors', ['#3c7d22', '#2f6a1e', '#4f9130', '#285c20']);
      const seed = a.seed ?? 1, r = rng(seed + 99), any = l => l[r() * l.length | 0], c = await getCatalog();
      const L = layout({ area, streets, plazas, avoid, landmarks, density: lim(a.density, 0.9, 0.1, 1, 'density'), houseScale: lim(a.house_scale, 1, 0.3, 4, 'house_scale'), tiledShare: lim(a.tiled_share, 0.3, 0, 1, 'tiled_share'),
        maxHouses: lim(a.max_houses, 600, 1, 1500, 'max_houses'), trees: a.trees === undefined ? undefined : lim(a.trees, 0, 0, 400, 'trees'), props: a.props === undefined ? undefined : lim(a.props, 0, 0, 600, 'props'), seed });
      const layer = a.layer, ground = [], items = [], tints = [], [x0, x1, y0, y1] = L.box;
      if (a.ground !== 'none') ground.push({ kind: 'area', type: 'plateau', points: area, floor: a.ground || 'paving_stones', edge: a.edge || 'none', layer });
      if (a.paint !== false) {
        const street = a.street_color || '#ffeec4', shapes = [{ points: area, color: a.block_color || '#141a22', intensity: 0.6 }, ...streets.map(s => ({ ...s, color: street, intensity: 0.62 })), ...plazas.map(p => ({ ...p, color: street, intensity: 0.66 }))];
        const nx = Math.min(5, Math.ceil((x1 - x0) / 15)), ny = Math.min(5, Math.ceil((y1 - y0) / 15)), w = (x1 - x0) / nx, h = (y1 - y0) / ny;
        for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
          const f = { size: 0.5, left: i > 0, right: i < nx - 1, top: j > 0, bottom: j < ny - 1 }, e = f.size / 2, l = x0 + i * w - (f.left && e), t = y0 + j * h - (f.top && e), rt = x0 + (i + 1) * w + (f.right && e), bt = y0 + (j + 1) * h + (f.bottom && e);
          ground.push({ kind: 'paint', x: (l + rt) / 2, y: (t + bt) / 2, width: rt - l, height: bt - t, shapes, clip: area, holes: avoid, feather: f, layer });
        }
      }
      for (const h of L.houses) { items.push({ kind: 'object', asset: h.asset, x: h.x, y: h.y, rotation: h.rotation, scale: h.scale, layer });
        tints.push({ kind: 'tint', pattern: h.tiled ? 'tiles' : 'planks', color: any(h.tiled ? roof : wood), x: h.x, y: h.y, width: h.w, height: h.h, rotation: h.rotation, intensity: h.tiled ? 0.68 : 0.58, layer }); }
      for (const t of L.trees) { items.push({ kind: 'object', asset: t.asset, x: t.x, y: t.y, rotation: t.rotation, scale: t.scale, layer });
        tints.push({ kind: 'tint', pattern: 'soft', color: any(leaf), x: t.x, y: t.y, width: t.d * 1.1, height: t.d * 1.1, intensity: 0.7, layer }); }
      for (const p of L.props) items.push({ kind: 'object', layer, ...p });
      const all = [...ground, ...items, ...(a.tint === false ? [] : tints)], ops = all.map(i => toOps(c, i)); // valida todo antes de añadir nada
      const { ids, bad } = await addOps(ops, i => all[i].asset || all[i].type || all[i].kind);
      const g = ground.length, n = items.length, notes = [];
      if (L.moved.length) notes.push(`Edificios de "landmarks" desplazados al hueco libre más cercano: ${L.moved.map(m => `#${m.i} a (${m.x.toFixed(1)}, ${m.y.toFixed(1)})`).join(', ')}`);
      if (L.rejected.length) notes.push(`Edificios de "landmarks" que no caben o pisan algo (índices): ${L.rejected.join(', ')}`);
      if (L.limited) notes.push('Se alcanzó max_houses: puede quedar zona sin edificar.');
      if (!L.houses.length) notes.push('No cupo ninguna casa: revisa area, streets y avoid.');
      if (bad.length) notes.push(`Rechazados por la app (${bad.length}):\n${bad.slice(0, 10).join('\n')}`);
      return text(JSON.stringify({ casas: L.houses.length, arboles: L.trees.length, objetos: L.props.length, ocupacion: `${Math.round(L.coverage * 100)}%`, semilla: seed,
        ids: { suelo: ranges(ids.slice(0, g)), elementos: ranges(ids.slice(g, g + n)), tintes: ranges(ids.slice(g + n)) } }) + (notes.length ? '\n' + notes.join('\n') : ''));
    },
  },
  canvas_environment: {
    description: 'Cambia la iluminación global y el clima: sol, luz ambiental, sombras, brillo de luces, lluvia, nieve, niebla y nubes.',
    props: { template: TEMPLATE, values: ENV_VALUES }, run: async a => text((await call('environment', a)).environment),
  },
  canvas_grid: { description: 'Cambia el área del mapa y la rejilla. Envía todos los valores que quieras conservar.', props: GRID.properties,
    run: async a => text((await call('grid', { columns: 30, rows: 20, tile_units: 1, show_lines: false, ...a })).area) },
  canvas_list_elements: { description: 'Lista los elementos del mapa con id y posición.', props: { kind: { type: 'string', enum: ['object', 'path', 'label', 'image'] } }, run: async a => text((await call('list', a)).elements) },
  canvas_remove: { description: 'Elimina elementos por id o por rango ("e10-e250"). No se puede deshacer.', props: { ids: { type: 'array', items: { type: 'string' } } }, required: ['ids'], run: async a => { const r = await call('remove', { ids: expand(a.ids) }); return text({ ...r, removed: ranges(r.removed) }); } },
  canvas_render: {
    description: 'Renderiza el mapa con el motor de la app y devuelve la imagen. Úsalo tras cada tanda de cambios para comprobar el resultado. Sin región, muestra el área completa.',
    props: { x: N('Centro x'), y: N('Centro y'), width: N('Ancho en unidades'), height: N('Alto en unidades'), pixels: N('Lado mayor en píxeles (1280, máx. 8192)'), save_as: S('Guarda además un PNG con este nombre en la carpeta de mapas') },
    run: async a => {
      const px = Math.min(8192, Math.max(64, Math.round(a.pixels || 1280))), region = {};
      for (const k of ['x', 'y', 'width', 'height']) if (a[k] !== undefined) region[k] = num(a[k], k);
      if (region.width <= 0 || region.height <= 0) throw new Error('width y height deben ser mayores que 0');
      let extra = '';
      if (a.save_as) {
        const f = path.resolve(MAPS, a.save_as.replace(/\.png$/i, '') + '.png');
        if (path.relative(MAPS, f).startsWith('..')) throw new Error('save_as debe quedar dentro de la carpeta de mapas');
        if (fs.existsSync(f) && !ownFiles.has(f.toLowerCase())) throw new Error(`Ya existe ${f}; usa otro nombre`);
        await call('render', { ...region, pixels: px, path: f }); ownFiles.add(f.toLowerCase()); extra = `\nPNG guardado en ${f}`;
      }
      const f = path.join(IPC, 'preview.jpg');
      const r = await call('render', { ...region, pixels: Math.min(px, 1600), path: f });
      return withImage(`Región: ${JSON.stringify(r.region)}, ${r.pixels.join('×')} px${extra}`, f);
    },
  },
  canvas_close: { description: 'Cierra la ventana de Canvas of Kings abierta por este MCP. Lo no guardado se pierde.', props: {},
    run: async () => { if (!alive()) return text('No estaba abierta.'); await call('quit'); catalog = null; await sleep(800); fs.rmSync(path.join(IPC, 'ready.json'), { force: true }); return text('Cerrada.'); } },
};

// ---------- protocolo MCP ----------
const send = m => process.stdout.write(JSON.stringify(m) + '\n');
const VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
async function handle(m) {
  if (m.id === undefined || m.method === undefined) return;
  const ok = result => send({ jsonrpc: '2.0', id: m.id, result });
  switch (m.method) {
    case 'initialize': return ok({ protocolVersion: VERSIONS.includes(m.params?.protocolVersion) ? m.params.protocolVersion : VERSIONS[0], capabilities: { tools: {} },
      serverInfo: { name: 'canvas-of-kings', version: '1.1.0' },
      instructions: 'Crea mapas 2D en Canvas of Kings. Lee canvas_guide primero y cambia solo su ficha según el encargo. Flujo: canvas_new_map → canvas_catalog (con images para elegir variantes) → canvas_city para pueblos y ciudades → canvas_add / canvas_scatter → canvas_render para revisar → canvas_save_map. La primera llamada abre la app y tarda ~35 s.' });
    case 'ping': return ok({});
    case 'tools/list': return ok({ tools: Object.entries(TOOLS).map(([name, t]) => ({ name, description: t.description, inputSchema: { type: 'object', properties: t.props, ...(t.required ? { required: t.required } : {}) } })) });
    case 'tools/call': {
      const t = Object.hasOwn(TOOLS, m.params?.name) ? TOOLS[m.params.name] : null;
      if (!t) return send({ jsonrpc: '2.0', id: m.id, error: { code: -32602, message: `Herramienta desconocida: ${m.params?.name}` } });
      try { return ok(await t.run(m.params.arguments || {})); } catch (e) { return ok({ ...text(e.message), isError: true }); }
    }
  }
  send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: `Método no soportado: ${m.method}` } });
}
readline.createInterface({ input: process.stdin }).on('line', l => {
  if (!l.trim()) return;
  let m; try { m = JSON.parse(l); } catch { return send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'JSON inválido' } }); }
  handle(m);
}).on('close', () => chain.finally(() => process.exit(0)));
