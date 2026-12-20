// The outside view (`exterior`): the whole house from outside, every floor at its height, the outer walls with their
// windows and doors, a closed roof (with its dormers, skylights, PV and chimney) and flat roofs where nothing stands on top.
// Pure: what to draw; scene.js draws it (_buildExterior) and animates the way in and out (_extFrame).
import { roofHeight } from './model.js';

const E = 1e-6;
const num = (v, d) => (v == null || v === '' || !isFinite(Number(v)) ? d : Number(v));

// each floor's height (floor to floor) and where its floor is: floor 0 on the ground, the ones above stacked on it, the
// ones below under it. `levels`: [{ level, height? }]; `def`: the height of a floor that sets none.
export function storeys(levels, def = 2.75) {
  const ls = [...new Set((levels || []).map(l => Number(l.level) || 0))].sort((a, b) => a - b);
  const h = Object.fromEntries(ls.map(l => [l, Math.max(1.8, num((levels || []).find(x => Number(x.level) === l)?.height, def))]));
  const y = {};
  let up = 0; for (const l of ls.filter(l => l >= 0)) { y[l] = up; up += h[l]; }
  let dn = 0; for (const l of ls.filter(l => l < 0).reverse()) { dn -= h[l]; y[l] = dn; }
  return { height: h, y };
}

// the outline of a set of axis-aligned rectangles [x1, z1, x2, z2] (a floor's rooms): straight runs [x1, z1, x2, z2, nx, nz]
// along the outside of the shape they make, (nx, nz) pointing out. The gaps between rooms (where the inner walls stand,
// up to `close` wide) and any hole inside are filled first, so only the outer walls are left. On a `cell` grid.
export function outline(rects, close = 0.2, cell = 0.05) {
  const R = (rects || []).filter(r => r && r[2] - r[0] > E && r[3] - r[1] > E);
  if (!R.length) return [];
  const pad = Math.ceil(close / cell) + 2, x0 = Math.min(...R.map(r => r[0])) - pad * cell, z0 = Math.min(...R.map(r => r[1])) - pad * cell;
  const nx = Math.ceil((Math.max(...R.map(r => r[2])) - x0) / cell) + pad, nz = Math.ceil((Math.max(...R.map(r => r[3])) - z0) / cell) + pad;
  let g = new Uint8Array(nx * nz);
  const ci = v => Math.round(v / cell);
  for (const r of R) for (let i = ci(r[0] - x0); i < ci(r[2] - x0); i++) for (let j = ci(r[1] - z0); j < ci(r[3] - z0); j++) g[i * nz + j] = 1;
  const k = Math.ceil(close / 2 / cell);
  const morph = (src, grow) => { // a square of 2k+1 cells: grow (any set) or shrink (all set), one axis at a time
    const a = new Uint8Array(nx * nz), b = new Uint8Array(nx * nz), want = grow ? 1 : 0;
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) { let v = 1 - want; for (let d = -k; d <= k; d++) { const ii = i + d; const s2 = ii < 0 || ii >= nx ? 0 : src[ii * nz + j]; if (s2 === want) { v = want; break; } } a[i * nz + j] = v; }
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) { let v = 1 - want; for (let d = -k; d <= k; d++) { const jj = j + d; const s2 = jj < 0 || jj >= nz ? 0 : a[i * nz + jj]; if (s2 === want) { v = want; break; } } b[i * nz + j] = v; }
    return b;
  };
  g = morph(g, true);
  // fill the holes: whatever the outside can't reach
  const seen = new Uint8Array(nx * nz), st = [];
  for (let i = 0; i < nx; i++) for (const j of [0, nz - 1]) st.push(i * nz + j);
  for (let j = 0; j < nz; j++) for (const i of [0, nx - 1]) st.push(i * nz + j);
  while (st.length) { const q = st.pop(); if (seen[q] || g[q]) continue; seen[q] = 1; const i = Math.floor(q / nz), j = q % nz; if (i > 0) st.push(q - nz); if (i < nx - 1) st.push(q + nz); if (j > 0) st.push(q - 1); if (j < nz - 1) st.push(q + 1); }
  for (let q = 0; q < g.length; q++) if (!seen[q]) g[q] = 1;
  g = morph(g, false);
  const at = (i, j) => i >= 0 && j >= 0 && i < nx && j < nz && g[i * nz + j] === 1, X = i => +(x0 + i * cell).toFixed(4), Z = j => +(z0 + j * cell).toFixed(4);
  const out = [];
  for (let j = 0; j <= nz; j++) {
    let run = null;
    for (let i = 0; i <= nx; i++) {
      const a2 = at(i, j - 1), b2 = at(i, j), side = i < nx && a2 !== b2 ? (a2 ? 1 : -1) : 0;
      if (run && side !== run.s) { out.push([X(run.i), Z(j), X(i), Z(j), 0, run.s]); run = null; }
      if (side && !run) run = { i, s: side };
    }
  }
  for (let i = 0; i <= nx; i++) {
    let run = null;
    for (let j = 0; j <= nz; j++) {
      const a2 = at(i - 1, j), b2 = at(i, j), side = j < nz && a2 !== b2 ? (a2 ? 1 : -1) : 0;
      if (run && side !== run.s) { out.push([X(i), Z(run.j), X(i), Z(j), run.s, 0]); run = null; }
      if (side && !run) run = { j, s: side };
    }
  }
  return out;
}

// whether plan point (x, z) is inside any of the rectangles
export const inRects = (rects, x, z) => (rects || []).some(r => x >= r[0] - E && x <= r[2] + E && z >= r[1] - E && z <= r[3] + E);

// the top of the roof outside, above the floor the roof is over, at plan point (x, z): the slope (the inside's ceiling plus
// the roof's thickness), or in a dormer its flat top (where that is higher than the slope)
export const ROOF_T = 0.28;
export function roofTop(roofs, level, x, z, wallH = 2.4) {
  let h = -Infinity;
  for (const R of roofs || []) {
    if (R.level !== level) continue;
    const v = R.ridge === 'x' ? z : x, d = v - R.at;
    let y = R.height + ROOF_T - Math.abs(d) * R.tan[d < 0 ? 0 : 1];
    for (const [a, b, c, e, dh] of R.dormers) if (x >= a && x <= c && z >= b && z <= e) y = Math.max(y, (dh ?? wallH + 0.15) + ROOF_T);
    h = Math.max(h, Math.min(y, R.height + ROOF_T));
  }
  return h;
}

// the ridge's height above its floor outside (the roof's highest point)
export const ridgeTop = R => R.height + ROOF_T;

// lines across the roof where its surface bends: the ridge, the dormers' edges and where a dormer's flat top meets the
// slope. The roof's mesh is cut along them, so the ridge and the dormers stay sharp.
export function roofBreaks(R, wallH = 2.4) {
  const X = R.ridge === 'x', u = [], v = [R.at];
  for (const [a, b, c, d, dh] of R.dormers) {
    const [u0, u1, v0, v1] = X ? [a, c, b, d] : [b, d, a, c];
    u.push(u0, u1); v.push(v0, v1);
    const top = (dh ?? wallH + 0.15) + ROOF_T; // the slope reaches the dormer's top here
    for (const k of [0, 1]) { const t = R.tan[k], dv = (R.height + ROOF_T - top) / t; if (dv > 0) v.push(R.at + (k ? dv : -dv)); }
  }
  for (const [a, b, c, d] of R.skylights) { const q = X ? [a, c, b, d] : [b, d, a, c]; u.push(q[0], q[1]); v.push(q[2], q[3]); }
  return { u, v };
}

// a sorted grid of cut positions from lo to hi: every `step` and at each break (a break gets a twin a hair beside it, so
// the surface can jump there: a dormer's side)
export function gridLines(lo, hi, step, breaks = []) {
  const s = new Set();
  for (let t = lo; t < hi - E; t += step) s.add(Math.round(t * 1e4) / 1e4);
  s.add(hi);
  for (const b of breaks) if (b > lo + 0.002 && b < hi - 0.002) { s.add(Math.round((b - 0.001) * 1e4) / 1e4); s.add(Math.round((b + 0.001) * 1e4) / 1e4); }
  return [...s].sort((a, b) => a - b);
}

// the PV modules in a field [x1, z1, x2, z2] (plan metres): modules `w` wide along the ridge and `l` long across it (down the
// slope), in rows that fill the field, centred, each as its plan rectangle. Modules that touch a skylight are left out.
export function pvModules(R, field, skylights = [], w = 1.13, l = 1.72, gap = 0.02) {
  const X = R.ridge === 'x', [a, b, c, d] = field, [u0, u1, v0, v1] = X ? [a, c, b, d] : [b, d, a, c];
  const nu = Math.floor((u1 - u0 + gap) / (w + gap)), nv = Math.floor((v1 - v0 + gap) / (l + gap)), out = [];
  if (nu < 1 || nv < 1) return out;
  const su = u0 + (u1 - u0 - (nu * (w + gap) - gap)) / 2, svv = v0 + (v1 - v0 - (nv * (l + gap) - gap)) / 2;
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
    const p = [su + i * (w + gap), svv + j * (l + gap)], q = [p[0] + w, p[1] + l];
    const rect = X ? [p[0], p[1], q[0], q[1]] : [p[1], p[0], q[1], q[0]];
    if (skylights.some(s => rect[0] < s[2] + 0.05 && rect[2] > s[0] - 0.05 && rect[1] < s[3] + 0.05 && rect[3] > s[1] - 0.05)) continue;
    out.push(rect);
  }
  return out;
}

// how much a floor's room shows as a flat roof on top: the parts of `rects` that neither the floor above covers nor a
// roof stands on (cut into strips along the cut lines; each strip [x1, z1, x2, z2])
export function flatRoofs(rects, above = [], roofed = []) {
  const R = (rects || []).filter(r => r[2] - r[0] > E && r[3] - r[1] > E);
  if (!R.length) return [];
  const cover = [...above, ...roofed];
  const xs = [...new Set([...R, ...cover].flatMap(r => [r[0], r[2]]))].sort((a, b) => a - b), zs = [...new Set([...R, ...cover].flatMap(r => [r[1], r[3]]))].sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i < xs.length - 1; i++) for (let j = 0; j < zs.length - 1; j++) {
    const cx = (xs[i] + xs[i + 1]) / 2, cz = (zs[j] + zs[j + 1]) / 2;
    if (inRects(R, cx, cz) && !inRects(cover, cx, cz)) out.push([xs[i], zs[j], xs[i + 1], zs[j + 1]]);
  }
  // join cells in a row into strips
  out.sort((p, q) => p[1] - q[1] || p[0] - q[0]);
  const strips = [];
  for (const c of out) { const s = strips[strips.length - 1]; if (s && Math.abs(s[1] - c[1]) < E && Math.abs(s[3] - c[3]) < E && Math.abs(s[2] - c[0]) < E) s[2] = c[2]; else strips.push([...c]); }
  const merged = [];
  for (const c of strips.sort((p, q) => p[0] - q[0] || p[2] - q[2] || p[1] - q[1])) { const m = merged.find(s2 => Math.abs(s2[0] - c[0]) < E && Math.abs(s2[2] - c[2]) < E && Math.abs(s2[3] - c[1]) < E); if (m) m[3] = c[3]; else merged.push([...c]); }
  return merged;
}

export { roofHeight };
