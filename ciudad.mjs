// Reparte casas, árboles y objetos en un barrio sin pisar calles, plazas ni zonas excluidas. Geometría pura: no habla con la app.
// Casas: ancho × alto a escala 1, medidos en la app. La cumbrera va a lo ancho.
const TILED = { 'HUT_TILES#1': [1.2, 1.2], 'HUT_TILES#2': [1.95, 1.5], 'HUT_TILES#3': [3.6, 1.9], 'HUT_TILES#4': [3.6, 1.9], 'HUT_TILES#5': [1.95, 1.85] };
const WOODEN = { 'HUT_WOODEN#1': [1.5, 1.5], 'HUT_WOODEN#2': [1.95, 1.5], 'HUT_WOODEN#4': [1.95, 1], 'HUT_WOODEN#6': [1.95, 2], 'COTTAGE#1': [1.75, 1.25] };
const TREES = ['TREE#1', 'TREE#2', 'TREE#4', 'TREE#5'];
const PROPS = ['CRATE#1', 'CRATE#3', 'CRATE#5', 'GOODS#1', 'GOODS#3', 'CRATE_SINGLE#2', 'WOOD_PILE#1', 'BUSH#1', 'BUSH#2'];
const SIZES = [[2.6, 1.55], [2, 1.55], [1.7, 1.3], [1.4, 1.1], [1.05, 0.95], [0.8, 0.7]];

export const rng = s => () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
export const inside = (x, y, poly) => { let r = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
  const [xi, yi] = poly[i], [xj, yj] = poly[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) r = !r; } return r; };
export const segDist = (x, y, [ax, ay], [bx, by]) => { const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(x - ax - t * dx, y - ay - t * dy); };
const side = (a, b, c) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
const cross = (a, b, c, d) => side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
const edges = p => p.map((q, i) => [q, p[(i + 1) % p.length]]);
const cuts = (p, q) => edges(p).some(([a, b]) => edges(q).some(([c, d]) => cross(a, b, c, d)));
export const overlaps = (p, q) => cuts(p, q) || inside(...p[0], q) || inside(...q[0], p);
const within = (p, area) => p.every(v => inside(...v, area)) && !cuts(p, area);
export const polyToSeg = (p, a, b) => inside(...a, p) || edges(p).some(([c, d]) => cross(a, b, c, d)) ? 0
  : Math.min(...p.map(v => segDist(...v, a, b)), ...edges(p).flatMap(([c, d]) => [segDist(...a, c, d), segDist(...b, c, d)]));
export function corners(x, y, w, h, deg) {
  const c = Math.cos(deg * Math.PI / 180), s = Math.sin(deg * Math.PI / 180);
  return [[-w, -h], [w, -h], [w, h], [-w, h]].map(([a, b]) => [x + (a * c - b * s) / 2, y + (a * s + b * c) / 2]);
}
const surface = p => Math.abs(edges(p).reduce((t, [a, b]) => t + a[0] * b[1] - b[0] * a[1], 0)) / 2;

export function layout(o) {
  const { area, streets, plazas, avoid, landmarks, density, houseScale: hs, tiledShare, maxHouses } = o, r = rng(o.seed);
  const pick = l => l[r() * l.length | 0], vary = (v, k) => v * (1 - k + 2 * k * r());
  const segs = streets.flatMap(s => s.points.slice(1).map((b, i) => ({ a: s.points[i], b, w: s.width })));
  const xs = area.map(p => p[0]), ys = area.map(p => p[1]), box = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const cells = new Map(), C = 3, houses = [], trees = [], props = [], rejected = [], moved = [];
  const eachCell = (p, f) => { const px = p.map(v => v[0]), py = p.map(v => v[1]);
    for (let i = Math.floor(Math.min(...px) / C); i <= Math.floor(Math.max(...px) / C); i++) for (let j = Math.floor(Math.min(...py) / C); j <= Math.floor(Math.max(...py) / C); j++) if (f(`${i},${j}`)) return true; return false; };
  const occupied = p => eachCell(p, k => (cells.get(k) || []).some(q => overlaps(p, q)));
  const reserve = p => { eachCell(p, k => { cells.has(k) ? cells.get(k).push(p) : cells.set(k, [p]); }); };
  const legal = p => { const [cx, cy] = [(p[0][0] + p[2][0]) / 2, (p[0][1] + p[2][1]) / 2], R = Math.hypot(p[0][0] - cx, p[0][1] - cy);
    // el centro sobre una calle o plaza descarta casi todo sin geometría exacta; lo lejano ni se mira
    const near = []; for (const s of segs) { const d = segDist(cx, cy, s.a, s.b) - s.w / 2; if (d < 0) return false; if (d < R) near.push(s); }
    return exact(p, near); };
  const exact = (p, segs) => within(p, area) && !avoid.some(q => overlaps(p, q)) && !segs.some(s => polyToSeg(p, s.a, s.b) < s.w / 2)
    && !plazas.some(c => inside(c.x, c.y, p) || edges(p).some(([a, b]) => segDist(c.x, c.y, a, b) < c.radius));
  const free = p => legal(p) && !occupied(p);
  let covered = 0;
  const build = (x, y, w, h, deg, tiled) => { // elige la casa de proporción más parecida; el tamaño final es el real de ese modelo
    if (h > w) { [w, h] = [h, w]; deg += 90; }
    const set = tiled ? TILED : WOODEN, keys = Object.keys(set).map(k => [Math.abs(Math.log(set[k][0] / set[k][1] / (w / h))) + r() * 0.25, k]).sort((a, b) => a[0] - b[0]);
    const asset = keys[0][1], [W, H] = set[asset], scale = Math.min(w / W, h / H);
    return { asset, x, y, w: W * scale, h: H * scale, scale, rotation: deg, tiled };
  };
  const place = (e, gap = 0) => { if (houses.length >= maxHouses || !free(corners(e.x, e.y, e.w + gap, e.h + gap, e.rotation))) return false;
    reserve(corners(e.x, e.y, e.w, e.h, e.rotation)); houses.push(e); covered += e.w * e.h; return true; };

  landmarks.forEach((l, i) => { const e = build(l.x, l.y, l.width, l.height, l.rotation || 0, l.tiled ?? true); if (place(e)) return;
    for (let d = 0.2; d <= 3; d += 0.2) for (let k = 0; k < 360; k += 20) { e.x = l.x + d * Math.cos(k * Math.PI / 180); e.y = l.y + d * Math.sin(k * Math.PI / 180); if (place(e)) return moved.push({ i, x: e.x, y: e.y }); }
    rejected.push(i); });
  const usable = (() => { let n = 0; const K = 3000, q = rng(1); for (let i = 0; i < K; i++) { const x = box[0] + q() * (box[1] - box[0]), y = box[2] + q() * (box[3] - box[2]);
    if (inside(x, y, area) && !avoid.some(p => inside(x, y, p)) && !segs.some(s => segDist(x, y, s.a, s.b) < s.w / 2) && !plazas.some(c => Math.hypot(x - c.x, y - c.y) < c.radius)) n++; }
    return n / K * (box[1] - box[0]) * (box[3] - box[2]); })();
  const random = () => [box[0] + r() * (box[1] - box[0]), box[2] + r() * (box[3] - box[2])];
  const wantTrees = Math.min(400, o.trees ?? Math.round(usable * 0.05));
  for (let i = 0; i < wantTrees * 40 && trees.length < wantTrees; i++) {
    const [x, y] = random(), d = vary(1, 0.2), p = corners(x, y, d * 0.8, d * 0.8, 0);
    if (free(p)) { reserve(p); trees.push({ asset: pick(TREES), x, y, d, scale: d / 0.92, rotation: r() * 360 }); }
  }
  const goal = density * 0.8 * usable, gap = 0.04 + (1 - density) * 1.1, open = () => covered < goal && houses.length < maxHouses, tiled = () => r() < tiledShare;
  // 1) frentes de calle y de plaza
  const front = (x, y, nx, ny, off, deg) => { for (let i = r() * 4 | 0; i < 5; i++) { const s = SIZES[i], w = vary(s[0], 0.1) * hs, h = vary(s[1], 0.1) * hs, e = build(0, 0, w, h, deg + vary(1, 1) * 3 - 3, tiled());
    e.x = x + nx * (off + e.h / 2 + 0.08); e.y = y + ny * (off + e.h / 2 + 0.08); if (place(e, gap)) return; } };
  for (const { a, b, w } of [...segs].sort((p, q) => q.w - p.w)) { const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L, deg = Math.atan2(uy, ux) * 180 / Math.PI;
    for (const s of [1, -1]) for (let t = 0.4; t < L && open(); t += 0.35) front(a[0] + ux * t, a[1] + uy * t, -uy * s, ux * s, w / 2, deg); }
  for (const c of plazas) for (let t = 0; t < 360 && open(); t += 20 / Math.max(1, c.radius)) { const k = t * Math.PI / 180; front(c.x + Math.cos(k) * c.radius, c.y + Math.sin(k) * c.radius, Math.cos(k), Math.sin(k), 0.1, t + 90); }
  // 2) interior de las manzanas, de mayor a menor
  const facing = (x, y) => { let best = [Infinity, 0];
    for (const s of segs) { const d = segDist(x, y, s.a, s.b) - s.w / 2; if (d < best[0]) best = [d, Math.atan2(s.b[1] - s.a[1], s.b[0] - s.a[0])]; }
    for (const c of plazas) { const d = Math.hypot(x - c.x, y - c.y) - c.radius; if (d < best[0]) best = [d, Math.atan2(y - c.y, x - c.x) + Math.PI / 2]; }
    return best[1] * 180 / Math.PI; };
  for (const [w, h] of density > 0.7 ? SIZES : SIZES.slice(0, 5)) for (let i = 0, n = Math.min(12000, usable * 14); i < n * (w < 1.5 ? 2 : 1) && open(); i++) { const [x, y] = random();
    if (inside(x, y, area)) place(build(x, y, vary(w, 0.1) * hs, vary(h, 0.1) * hs, facing(x, y) + (r() < 0.5 ? 90 : 0) + r() * 14 - 7, tiled()), gap); }
  // 3) objetos sueltos en los huecos
  const wantProps = Math.min(600, o.props ?? Math.round(usable * 0.1));
  for (let i = 0; i < wantProps * 60 && props.length < wantProps; i++) { const [x, y] = random(), p = corners(x, y, 0.4, 0.4, 0);
    if (free(p)) { reserve(p); props.push({ asset: pick(PROPS), x, y, scale: vary(0.8, 0.15), rotation: r() * 360 }); } }
  return { houses, trees, props, rejected, moved, usable, coverage: covered / (usable || 1), limited: houses.length >= maxHouses, surface: surface(area), box };
}
