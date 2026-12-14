import * as THREE from 'three';
import { MapControls } from 'three/addons/controls/MapControls.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { HorizontalTiltShiftShader } from 'three/addons/shaders/HorizontalTiltShiftShader.js';
import { VerticalTiltShiftShader } from 'three/addons/shaders/VerticalTiltShiftShader.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';

/* ---------- basics ---------- */
const $ = id => document.getElementById(id);
const Q = new URLSearchParams(location.search);
const FIXED_T = Q.get('t') ? new Date(Q.get('t')) : null; // preview another time
let shift = 0;                                             // set by "show the morning rush"
const now = () => (FIXED_T ? FIXED_T.getTime() + performance.now() : Date.now()) + shift;
const istSec = ms => ((ms / 1000 + 19800) % 86400 + 86400) % 86400;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const angDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const D2R = Math.PI / 180;
const DECK = 11;        // viaduct rail height, m
let LAT = 28.6328, LON = 77.2197; // replaced by the data's origin
let seed = 11;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const hhmm = s => { s = ((Math.round(s) % 86400) + 86400) % 86400; const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60; return `${(h % 12) || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`; };
const mins = s => s < 45 ? 'now' : `${Math.round(s / 60)} min`;
const inMins = s => s < 45 ? 'arriving now' : `in ${Math.round(s / 60)} min`;

/* ---------- renderer, camera, controls ---------- */
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
let pixelRatio = Math.min(devicePixelRatio, 2);
renderer.setPixelRatio(pixelRatio);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
$('app').appendChild(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(32, innerWidth / innerHeight, 5, 300000);
const controls = new MapControls(camera, renderer.domElement);
Object.assign(controls, { enableDamping: true, dampingFactor: 0.08, minDistance: 60, maxDistance: 110000, maxPolarAngle: 1.36, zoomToCursor: true });
camera.position.set(0, 90000, 40000);

const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { samples: 4, type: THREE.HalfFloatType }));
composer.addPass(new RenderPass(scene, camera));
const tiltH = new ShaderPass(HorizontalTiltShiftShader), tiltV = new ShaderPass(VerticalTiltShiftShader);
tiltH.uniforms.r.value = tiltV.uniforms.r.value = 0.5;
composer.addPass(tiltH); composer.addPass(tiltV); composer.addPass(new OutputPass());
let useComposer = true;
const lineMats = [];
let viewOff = [0, 0]; // camera view offset that keeps the target clear of the details card
function resize() {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); viewOff = [NaN, NaN];
  renderer.setSize(innerWidth, innerHeight); composer.setPixelRatio(pixelRatio); composer.setSize(innerWidth, innerHeight);
  for (const m of lineMats) m.resolution.set(innerWidth * pixelRatio, innerHeight * pixelRatio);
}
addEventListener('resize', resize); resize();

/* ---------- light and sky (sun follows real Delhi time) ---------- */
const hemi = new THREE.HemisphereLight(0xffffff, 0x8a8270, 1);
const sun = new THREE.DirectionalLight(0xffffff, 2.5);
sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0003;
scene.add(hemi, sun, sun.target);
scene.fog = new THREE.Fog(0xd5d8d6, 8000, 30000);
scene.background = new THREE.Color(0xd5d8d6);
let nightK = 0;
function sunPosition(date) {
  const n = date / 86400000 + 2440587.5 - 2451545.0;
  const L = (280.46 + 0.9856474 * n) % 360, g = ((357.528 + 0.9856003 * n) % 360) * D2R;
  const lam = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * D2R, eps = (23.439 - 4e-7 * n) * D2R;
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lam), Math.cos(lam)), dec = Math.asin(Math.sin(eps) * Math.sin(lam));
  const H = (((18.697374558 + 24.06570982441908 * n) % 24) * 15 + LON) * D2R - ra, la = LAT * D2R;
  const el = Math.asin(Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(H));
  const az = Math.atan2(-Math.sin(H), Math.tan(dec) * Math.cos(la) - Math.sin(la) * Math.cos(H));
  return { el: el / D2R, az };
}
const C = a => new THREE.Color(a);
const SKY_DAY = C('#d3dade'), SKY_DUSK = C('#e9b48e'), SKY_NIGHT = C('#111833');
const sunDir = new THREE.Vector3(0.4, 0.8, 0.3).normalize();
const glows = []; // [material, colour, strength at night]
function updateSky() {
  const { el, az } = sunPosition(new Date(now()));
  const day = smooth(-7, 7, el);
  nightK = 1 - smooth(-5, 3, el);
  const sky = SKY_DAY.clone().lerp(SKY_DUSK, (1 - smooth(2, 14, el)) * day * 0.7).lerp(SKY_NIGHT, 1 - day);
  scene.background.copy(sky); scene.fog.color.copy(sky);
  const lit = el > -2, e = lit ? Math.max(el, 14) * D2R : 50 * D2R, a = lit ? az : 200 * D2R;
  sunDir.set(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e));
  sun.intensity = lit ? 2.7 * smooth(-2, 10, el) : 0.35;
  sun.color.set(lit ? '#fff4e6' : '#9fb3ff').lerp(C('#ffc58f'), lit ? 1 - smooth(3, 25, el) : 0);
  hemi.intensity = 0.5 + 1.05 * day;
  hemi.color.set('#eef2f4').lerp(C('#4a5a8c'), 1 - day);
  hemi.groundColor.set('#9a8f74').lerp(C('#1b1b26'), 1 - day);
  for (const [m, c, k] of glows) m.emissive.set(c).multiplyScalar(k * nightK);
}

/* ---------- geometry helpers ---------- */
const V2 = (x, y) => new THREE.Vector2(x, y);
const pairs = (f, from = 0) => { const o = []; for (let i = from; i < f.length; i += 2) o.push([f[i], -f[i + 1]]); return o; }; // [x,north] -> [x,z]
function offsets(pts, h) { // left/right miter points of a polyline, half-width h
  const n = pts.length, L = [], R = [];
  for (let k = 0; k < n; k++) {
    const [x, z] = pts[k], p0 = pts[Math.max(k - 1, 0)], p1 = pts[Math.min(k + 1, n - 1)];
    let ax = k ? x - p0[0] : p1[0] - x, az = k ? z - p0[1] : p1[1] - z, bx = k < n - 1 ? p1[0] - x : ax, bz = k < n - 1 ? p1[1] - z : az;
    let l = Math.hypot(ax, az) || 1; ax /= l; az /= l; l = Math.hypot(bx, bz) || 1; bx /= l; bz /= l;
    let nx = -(az + bz), nz = ax + bx; l = Math.hypot(nx, nz);
    if (l < 1e-6) { nx = -az; nz = ax; l = 1; }
    nx /= l; nz /= l;
    const m = h / Math.max(nx * -az + nz * ax, 0.5);
    L.push([x + nx * m, z + nz * m]); R.push([x - nx * m, z - nz * m]);
  }
  return [L, R];
}
const dedupe = pts => pts.filter((p, k, a) => !k || Math.hypot(p[0] - a[k - 1][0], p[1] - a[k - 1][1]) > 0.05);

class Flat { // flat ground layer in one mesh
  constructor(keep) { this.p = []; this.i = []; this.keep = keep; this.tris = []; } // keep: remember triangles (for planting trees)
  poly(rings) {
    const rs = rings.map(r => pairs(r)).filter(r => r.length > 2);
    if (!rs.length) return;
    const cont = rs[0].map(p => V2(p[0], p[1])), holes = rs.slice(1).map(r => r.map(p => V2(p[0], p[1])));
    const all = cont.concat(...holes), b = this.p.length / 2;
    for (const v of all) this.p.push(v.x, v.y);
    for (const t of THREE.ShapeUtils.triangulateShape(cont, holes)) { this.i.push(b + t[0], b + t[1], b + t[2]); if (this.keep) this.tris.push([all[t[0]], all[t[1]], all[t[2]]]); }
  }
  ribbon(flat, w, from = 0) {
    const pts = dedupe(pairs(flat, from)); if (pts.length < 2) return;
    const [L, R] = offsets(pts, w / 2), b = this.p.length / 2;
    for (let k = 0; k < pts.length; k++) {
      this.p.push(L[k][0], L[k][1], R[k][0], R[k][1]);
      if (k) { const a = b + 2 * (k - 1); this.i.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    }
  }
  mesh(color, order) {
    const n = this.p.length / 2; if (!n) return null;
    const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), P = this.p, I = this.i;
    for (let k = 0; k < n; k++) { pos[3 * k] = P[2 * k]; pos[3 * k + 2] = P[2 * k + 1]; nor[3 * k + 1] = 1; }
    for (let k = 0; k < I.length; k += 3) {
      const a = I[k], b = I[k + 1], c = I[k + 2];
      if ((P[2 * b + 1] - P[2 * a + 1]) * (P[2 * c] - P[2 * a]) - (P[2 * b] - P[2 * a]) * (P[2 * c + 1] - P[2 * a + 1]) < 0) { I[k + 1] = c; I[k + 2] = b; }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); g.setIndex(I);
    const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color, depthWrite: false }));
    m.renderOrder = order; m.receiveShadow = true; m.matrixAutoUpdate = false; scene.add(m);
    return m;
  }
}

const tmpC = new THREE.Color();
class Solid { // coloured triangles in world space: boxes, prisms, viaduct decks
  constructor() { this.p = []; this.n = []; this.c = []; }
  tri(a, b, c, n, col) { this.p.push(...a, ...b, ...c); for (let k = 0; k < 3; k++) { this.n.push(...n); this.c.push(col.r, col.g, col.b); } }
  quad(a, b, c, d, col) { // a b c d counter-clockwise seen from outside
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]; const l = Math.hypot(...n) || 1; n = n.map(x => x / l);
    this.tri(a, b, c, n, col); this.tri(a, c, d, n, col);
  }
  prism(pts, y0, y1, wall, roof) { // vertical prism from a 2D outline [[x,z],...]
    let s = 0; for (let k = 0; k < pts.length; k++) { const a = pts[k], b = pts[(k + 1) % pts.length]; s += a[0] * b[1] - b[0] * a[1]; }
    if (s > 0) pts = pts.slice().reverse(); // walls face outwards
    const cw = new THREE.Color(wall), cr = new THREE.Color(roof);
    for (let k = 0; k < pts.length; k++) {
      const [ax, az] = pts[k], [bx, bz] = pts[(k + 1) % pts.length];
      this.quad([ax, y0, az], [bx, y0, bz], [bx, y1, bz], [ax, y1, az], cw);
    }
    for (const t of THREE.ShapeUtils.triangulateShape(pts.map(p => V2(p[0], p[1])), [])) {
      let [a, b, c] = t.map(i => pts[i]);
      if ((b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]) < 0) [b, c] = [c, b];
      this.tri([a[0], y1, a[1]], [b[0], y1, b[1]], [c[0], y1, c[1]], [0, 1, 0], cr);
    }
  }
  box(cx, cz, dx, dz, len, wid, y0, y1, wall, roof) { // box centred on cx,cz, long side along unit dx,dz
    const lx = dx * len / 2, lz = dz * len / 2, wx = -dz * wid / 2, wz = dx * wid / 2;
    this.prism([[cx - lx - wx, cz - lz - wz], [cx + lx - wx, cz + lz - wz], [cx + lx + wx, cz + lz + wz], [cx - lx + wx, cz - lz + wz]], y0, y1, wall, roof);
  }
  deck(pts, w, ytop, depth, side, top) { // viaduct deck along a polyline
    const [L, R] = offsets(pts, w / 2), cs = new THREE.Color(side), ct = new THREE.Color(top), yb = ytop - depth;
    for (let k = 1; k < pts.length; k++) {
      const l0 = L[k - 1], l1 = L[k], r0 = R[k - 1], r1 = R[k];
      this.quad([l0[0], ytop, l0[1]], [l1[0], ytop, l1[1]], [r1[0], ytop, r1[1]], [r0[0], ytop, r0[1]], ct);
      this.quad([l0[0], yb, l0[1]], [l1[0], yb, l1[1]], [l1[0], ytop, l1[1]], [l0[0], ytop, l0[1]], cs);
      this.quad([r1[0], yb, r1[1]], [r0[0], yb, r0[1]], [r0[0], ytop, r0[1]], [r1[0], ytop, r1[1]], cs);
      this.quad([r0[0], yb, r0[1]], [r1[0], yb, r1[1]], [l1[0], yb, l1[1]], [l0[0], yb, l0[1]], cs);
    }
  }
  mesh(mat, shadow = true) {
    if (!this.p.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, mat); m.castShadow = m.receiveShadow = shadow; m.matrixAutoUpdate = false; scene.add(m);
    return m;
  }
}
function paint(g, color) {
  if (g.index) g = g.toNonIndexed();
  if (g.attributes.uv) g.deleteAttribute('uv');
  tmpC.set(color);
  const n = g.attributes.position.count, c = new Float32Array(n * 3);
  for (let k = 0; k < n; k++) { c[3 * k] = tmpC.r; c[3 * k + 1] = tmpC.g; c[3 * k + 2] = tmpC.b; }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}

/* ---------- the city and the network ---------- */
const COL = { base: '#e7e1d2', green: '#b5c78a', water: '#8cc0d2', road: '#bcb7ac', major: '#a9a69f', rail: '#cdc3b6', runway: '#8b8d90' };
const CITY = ['#f1e7d6', '#ecdcc4', '#e5d3bb', '#f5f0e6', '#e8dccb', '#efdcc2', '#e0cfbb', '#f3e5d0', '#eed6cb', '#e9e5d9', '#dfe3e2', '#f0d9b5', '#e6c9b0', '#dcd8cf'];
const ROOF = ['#d8d4cc', '#cfcac1', '#e2ded6', '#c9c5bd', '#ddd5c8'];
const vcMat = new THREE.MeshLambertMaterial({ vertexColors: true });
const stationMat = new THREE.MeshLambertMaterial({ vertexColors: true });
glows.push([vcMat, '#ffc27a', 0.06], [stationMat, '#fff1d6', 0.35]);
let D, LINES = {}, stations = [], routes = [];

function buildCity(D) {
  const base = new THREE.Mesh(new THREE.CircleGeometry(150000, 64).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: COL.base, depthWrite: false }));
  base.renderOrder = -30; base.receiveShadow = true; scene.add(base);
  const green = new Flat(true); for (const r of D.green) green.poly(r); green.mesh(COL.green, -28);
  const water = new Flat(); for (const r of D.water) water.poly(r); for (const p of D.rivers) water.ribbon(p, 30); water.mesh(COL.water, -27);
  const rails = new Flat(); for (const p of D.rail) rails.ribbon(p, 6); rails.mesh(COL.rail, -26);
  const minor = new Flat(), major = new Flat();
  for (const p of D.roads.minor) minor.ribbon(p, 10); for (const p of D.roads.major) major.ribbon(p, 20);
  const mn = minor.mesh(COL.road, -25), mj = major.mesh(COL.major, -24);
  if (mn) glows.push([mn.material, '#ffb35c', 0.06]); if (mj) glows.push([mj.material, '#ffb35c', 0.12]); // street lights, kept subtle
  const rw = new Flat(); for (const r of D.runways) rw.poly([r]); rw.mesh(COL.runway, -23);

  // buildings along the lines, in tiles so the camera can skip what it can't see
  const tiles = new Map();
  for (const b of D.buildings) {
    const pts = []; for (let k = 1, x = 0, n = 0; k < b.length; k += 2) { x += b[k]; n += b[k + 1]; pts.push([x, -n]); } // stored as steps
    if (pts.length < 3) continue;
    const key = Math.floor(pts[0][0] / 2000) + ',' + Math.floor(pts[0][1] / 2000);
    let T = tiles.get(key); if (!T) tiles.set(key, T = new Solid());
    const h = Math.abs(Math.round(pts[0][0] * 7 + pts[0][1] * 13));
    T.prism(pts, 0, b[0], CITY[h % CITY.length], ROOF[h % ROOF.length]);
  }
  for (const T of tiles.values()) T.mesh(vcMat);

  // trees in the parks and the Ridge forest
  const area = t => Math.abs((t[1].x - t[0].x) * (t[2].y - t[0].y) - (t[2].x - t[0].x) * (t[1].y - t[0].y)) / 2;
  const total = green.tris.reduce((s, t) => s + area(t), 0), per = Math.max(300, total / 26000), spots = [];
  for (const [a, b, c] of green.tris) {
    for (let n = area([a, b, c]) / per; n > 0; n--) {
      if (rnd() > n) continue;
      let u = rnd(), v = rnd(); if (u + v > 1) { u = 1 - u; v = 1 - v; }
      spots.push([a.x + u * (b.x - a.x) + v * (c.x - a.x), a.y + u * (b.y - a.y) + v * (c.y - a.y)]);
    }
  }
  if (spots.length) {
    const crown = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), new THREE.MeshLambertMaterial({ flatShading: true }), spots.length);
    const trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.3, 0.4, 1, 5).translate(0, 0.5, 0), new THREE.MeshLambertMaterial({ color: '#7a6450' }), spots.length);
    const greens = ['#6f9a4c', '#7fa755', '#5f8a43', '#8aae5c', '#739b52'].map(C), M = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
    spots.forEach(([x, z], k) => {
      const s = 3 + rnd() * 3.5, h = 2.5 + rnd() * 2.5;
      M.compose(P3.set(x, h + s * 0.8, z), q.setFromEuler(e.set(0, rnd() * 6, 0)), S3.set(s, s * 1.05, s)); crown.setMatrixAt(k, M);
      crown.setColorAt(k, greens[k % greens.length]);
      M.compose(P3.set(x, 0, z), q.identity(), S3.set(1, h + s * 0.3, 1)); trunk.setMatrixAt(k, M);
    });
    crown.castShadow = true; crown.receiveShadow = true; scene.add(crown, trunk);
  }
}

function strip(solid, pts, a, b, y, col) { // flat band between lateral offsets a and b of a polyline (rails, parapet tops)
  let [La] = offsets(pts, a), [Lb] = offsets(pts, b), c = new THREE.Color(col);
  if (b > a) [La, Lb] = [Lb, La]; // keep the face pointing up
  for (let k = 1; k < pts.length; k++) solid.quad([La[k - 1][0], y, La[k - 1][1]], [La[k][0], y, La[k][1]], [Lb[k][0], y, Lb[k][1]], [Lb[k - 1][0], y, Lb[k - 1][1]], c);
}
function wall(solid, pts, off, y0, y1, th, col) { // a thin wall following a polyline at lateral offset off
  const [Lo] = offsets(pts, off + th / 2), [Li] = offsets(pts, off - th / 2), c = new THREE.Color(col);
  for (let k = 1; k < pts.length; k++) {
    const o0 = Lo[k - 1], o1 = Lo[k], i0 = Li[k - 1], i1 = Li[k];
    solid.quad([o0[0], y0, o0[1]], [o1[0], y0, o1[1]], [o1[0], y1, o1[1]], [o0[0], y1, o0[1]], c);
    solid.quad([i1[0], y0, i1[1]], [i0[0], y0, i0[1]], [i0[0], y1, i0[1]], [i1[0], y1, i1[1]], c);
    solid.quad([o0[0], y1, o0[1]], [o1[0], y1, o1[1]], [i1[0], y1, i1[1]], [i0[0], y1, i0[1]], c);
  }
}
function track(solid, pts, y) { // two rails on a slab
  for (const s of [1, -1]) strip(solid, pts, s * 0.68, s * 0.82, y + 0.22, '#5b5752');
  strip(solid, pts, -1.25, 1.25, y + 0.12, '#a9a49b');
}

function buildNetwork(D) {
  const solid = new Solid(), piers = [], segs = { solid: [], dash: [] };
  const lineCol = i => new THREE.Color(i >= 0 ? LINES[D.lineNames[i]] : '#8b8f96');
  for (const t of D.tracks) {
    const level = t[0], li = t[1], pts = dedupe(pairs(t, 2));
    if (pts.length < 2) continue;
    const y = level > 0 ? DECK : level < 0 ? 0.6 : 0.4, col = lineCol(li);
    for (let k = 1; k < pts.length; k++) (level < 0 ? segs.dash : segs.solid).push([pts[k - 1][0], y + 0.5, pts[k - 1][1], pts[k][0], y + 0.5, pts[k][1], col]);
    if (level > 0) { // one U-girder per track: deck, parapets, rails, and a pier every 30 m
      solid.deck(pts, 4.6, DECK, 2.0, '#d2cec6', '#b9b4ab');
      for (const s of [1, -1]) wall(solid, pts, s * 2.15, DECK, DECK + 1.3, 0.3, '#dcd8d0');
      track(solid, pts, DECK);
      for (let k = 1, acc = 15; k < pts.length; k++) {
        const [ax, az] = pts[k - 1], [bx, bz] = pts[k], l = Math.hypot(bx - ax, bz - az);
        for (; acc < l; acc += 30) piers.push([ax + (bx - ax) * acc / l, az + (bz - az) * acc / l, Math.atan2(bx - ax, bz - az)]);
        acc -= l;
      }
    } else if (level === 0) { solid.deck(pts, 4.4, 0.4, 0.4, '#b8ad9a', '#a89d8b'); track(solid, pts, 0.4); }
  }
  solid.mesh(vcMat);
  if (piers.length) {
    const pier = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.85, 1.0, 1, 10).translate(0, 0.5, 0), new THREE.MeshLambertMaterial({ color: '#d6d2ca' }), piers.length);
    const cap = new THREE.InstancedMesh(new THREE.BoxGeometry(4.4, 1.2, 2.2), new THREE.MeshLambertMaterial({ color: '#d0ccc4' }), piers.length);
    const M = new THREE.Matrix4(), q = new THREE.Quaternion();
    piers.forEach(([x, z, h], k) => {
      M.makeScale(1, DECK - 3.2, 1).setPosition(x, 0, z); pier.setMatrixAt(k, M);
      M.compose(P3.set(x, DECK - 2.6, z), q.setFromAxisAngle(Y, h), S3.set(1, 1, 1)); cap.setMatrixAt(k, M);
    });
    for (const m of [pier, cap]) { m.castShadow = m.receiveShadow = true; scene.add(m); }
  }
  // the coloured line over every track, a few pixels wide at any zoom; it fades out up close, where the real viaduct shows
  for (const [list, dashed] of [[segs.solid, false], [segs.dash, true]]) {
    if (!list.length) continue;
    const pos = [], col = [];
    for (const s of list) { pos.push(...s.slice(0, 6)); col.push(s[6].r, s[6].g, s[6].b, s[6].r, s[6].g, s[6].b); }
    const g = new LineSegmentsGeometry(); g.setPositions(pos); g.setColors(col);
    const m = new LineMaterial({ fog: true, vertexColors: true, linewidth: dashed ? 2.5 : 3.5, dashed, dashSize: 60, gapSize: 45, transparent: true, opacity: 1, depthWrite: false });
    m.resolution.set(innerWidth * pixelRatio, innerHeight * pixelRatio); lineMats.push(m); m.userData.dashed = dashed;
    const ls = new LineSegments2(g, m); if (dashed) ls.computeLineDistances();
    ls.renderOrder = 2; scene.add(ls);
  }

  // stations, one per platform pair: hall and platforms on the viaduct, platforms at grade, entrances over the underground ones
  const st = new Solid(), roof = new Solid();
  for (const s of stations) for (const [px, pn, level, hdg] of s.plat) {
    const x = px, z = -pn, dx = Math.sin(hdg), dz = -Math.cos(hdg); // hdg is measured from north
    if (level > 0) {
      st.box(x, z, dx, dz, 150, 24, DECK - 7, DECK - 2.8, '#ece7de', '#e4dfd5');          // concourse under the tracks
      for (const o of [-6.2, 6.2]) st.box(x - dz * o, z + dx * o, dx, dz, 150, 3.4, DECK - 1, DECK + 1.1, '#d9d3c7', '#ebe6dc'); // side platforms
      for (const o of [-60, -20, 20, 60]) for (const w of [-7.6, 7.6]) st.box(x + dx * o - dz * w, z + dz * o + dx * w, dx, dz, 0.5, 0.5, DECK + 1.1, DECK + 7.4, '#9aa3ab', '#9aa3ab');
      roof.box(x, z, dx, dz, 156, 19, DECK + 7.4, DECK + 8.1, '#c9cfd4', '#f1f3f4');
      for (const o of [-12, 12]) st.box(x + dx * o - dz * 13, z + dz * o + dx * 13, dz, -dx, 12, 4, 0, DECK - 2.8, '#e2ddd3', '#e2ddd3'); // stair towers
    } else if (level === 0) {
      for (const o of [-6, 6]) st.box(x - dz * o, z + dx * o, dx, dz, 140, 3.4, 0, 1.2, '#d9d3c7', '#e6e1d7');
      roof.box(x, z, dx, dz, 140, 17, 6, 6.7, '#c9cfd4', '#f1f3f4');
    } else {
      for (const o of [-45, 45]) { st.box(x + dx * o - dz * 14, z + dz * o + dx * 14, dx, dz, 9, 6, 0, 3.6, '#e8e2d6', '#e8e2d6'); st.box(x + dx * o - dz * 14, z + dz * o + dx * 14, dx, dz, 10, 7, 3.6, 4.4, '#c8102e', '#c8102e'); }
    }
  }
  st.mesh(stationMat);
  // see-through roofs, so a train stays visible while it waits at a station
  const rm = roof.mesh(new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, opacity: 0.5, depthWrite: false }), false);
  if (rm) { rm.renderOrder = 6; glows.push([rm.material, '#fff1d6', 0.5]); }

  // round markers that stay readable from far away
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.strokeStyle = '#1b1a22'; x.lineWidth = 9; x.beginPath(); x.arc(32, 32, 25, 0, 7); x.fill(); x.stroke();
  const tex = new THREE.CanvasTexture(c);
  for (const big of [false, true]) {
    const list = stations.filter(s => (s.lines.length > 1) === big);
    const g = new THREE.BufferGeometry().setFromPoints(list.map(s => new THREE.Vector3(s.x, s.y + 12, s.z)));
    const p = new THREE.Points(g, new THREE.PointsMaterial({ map: tex, size: (big ? 13 : 9) * pixelRatio, sizeAttenuation: false, transparent: true, alphaTest: 0.3, depthWrite: false }));
    p.renderOrder = 4; scene.add(p); markers.push(p);
  }
}
const markers = [];

/* ---------- timetable ---------- */
// route: { line, to, from, st:[[station, arr, dep, dist]], starts:[secs], pts:[[x,z]], d:[dist], h:[height], dur }
function pose(r, dist, out) { // point on a route path at a distance: x, y, z and heading
  const d = r.d; let lo = 0, hi = d.length - 1;
  dist = clamp(dist, d[0], d[hi]);
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (d[m] <= dist) lo = m; else hi = m; }
  const u = (dist - d[lo]) / ((d[hi] - d[lo]) || 1), a = r.pts[lo], b = r.pts[hi];
  out.x = a[0] + (b[0] - a[0]) * u; out.z = a[1] + (b[1] - a[1]) * u; out.y = r.h[lo] + (r.h[hi] - r.h[lo]) * u;
  out.hdg = Math.atan2(b[0] - a[0], b[1] - a[1]);
  return out;
}
// where a trip is T seconds after it left its first station
function tripState(r, T) {
  const st = r.st;
  let k = 1; while (k < st.length && st[k][1] <= T) k++;
  if (k === st.length) return { d: st[k - 1][3], at: k - 1, next: k - 1, v: 0 };
  const a = st[k - 1];
  if (T <= a[2]) return { d: a[3], at: k - 1, next: k, v: 0 };
  const b = st[k], dur = b[1] - a[2], u = (T - a[2]) / dur;
  const e = u - Math.sin(2 * Math.PI * u) / (2 * Math.PI); // speed up out of a station, brake into the next
  return { d: a[3] + (b[3] - a[3]) * e, at: -1, next: k, v: (b[3] - a[3]) / dur * (1 - Math.cos(2 * Math.PI * u)) };
}
function activeTrips(t) { // every train running at IST second t, after-midnight trips included
  const out = [];
  for (const r of routes) for (const day of [0, 86400]) {
    const tt = t + day, s = r.starts;
    let lo = 0, hi = s.length; // first start >= tt - dur
    while (lo < hi) { const m = (lo + hi) >> 1; if (s[m] < tt - r.dur) lo = m + 1; else hi = m; }
    for (let i = lo; i < s.length && s[i] <= tt; i++) out.push({ r, start: s[i], T: tt - s[i], key: r.id + ':' + s[i], id: r.ids?.[i] });
  }
  return out;
}

/* ---------- trains ---------- */
const CAR = 21.8, LEN = 20.6, W = 3.1, MAXCARS = 4000, MAXCABS = 1600;
const carCount = line => ({ Red: 8, Yellow: 8, Blue: 8, Violet: 6, Pink: 6, Magenta: 6, Green: 6, Orange: 6, Gray: 4, Aqua: 4, Rapid: 3 }[line] || 6);
const boxAt = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
const DOORS = [-7.6, -2.55, 2.55, 7.6], WINS = [[-9.9, -8.6], [-6.6, -3.55], [-1.55, 1.55], [3.55, 6.6], [8.6, 9.9]];
function carParts(cab) { // a stainless-steel metro car along +Z: body, glass and the line-coloured stripe; a cab car has its nose at +Z
  const hw = W / 2, zMax = cab ? LEN / 2 - 2 : LEN / 2;
  const shell = new THREE.Shape();
  shell.moveTo(-hw, 1.05); shell.lineTo(hw, 1.05); shell.lineTo(hw, 3.3); shell.quadraticCurveTo(hw, 3.85, hw - 0.55, 3.85);
  shell.lineTo(-hw + 0.55, 3.85); shell.quadraticCurveTo(-hw, 3.85, -hw, 3.3); shell.closePath();
  const steel = '#dfe3e6', body = [
    paint(new THREE.ExtrudeGeometry(shell, { depth: zMax + LEN / 2, bevelEnabled: false, curveSegments: 4 }).translate(0, 0, -LEN / 2), steel),
    paint(boxAt(2.6, 0.75, LEN - 1.2, 0, 0.65, 0), '#2b2d31'),
    paint(boxAt(2.3, 0.6, 2.8, 0, 0.35, -7.3), '#1c1d20'), paint(boxAt(2.3, 0.6, 2.8, 0, 0.35, 7.3), '#1c1d20'),
    paint(boxAt(1.7, 0.35, 3.2, 0, 4.02, -4.5), '#c3c8cd'), paint(boxAt(1.7, 0.35, 3.2, 0, 4.02, cab ? 3 : 4.5), '#c3c8cd'),
  ];
  const doors = DOORS.filter(z => !cab || z < zMax - 1);
  for (const z of doors) for (const s of [1, -1]) body.push(paint(boxAt(0.05, 2.15, 1.35, s * (hw + 0.02), 2.2, z), '#c5cacf'));
  for (const z of cab ? [-LEN / 2 - 0.3] : [-LEN / 2 - 0.3, LEN / 2 + 0.3]) body.push(paint(boxAt(2.2, 2.5, 0.6, 0, 2.4, z), '#3a3c40')); // gangway
  const win = [], stripe = [];
  for (const [a, b0] of WINS) { const b = Math.min(b0, zMax - 0.4); if (b - a > 0.5) for (const s of [1, -1]) win.push(boxAt(0.05, 0.95, b - a, s * (hw + 0.03), 2.75, (a + b) / 2)); }
  for (const z of doors) for (const s of [1, -1]) win.push(boxAt(0.05, 0.8, 0.5, s * (hw + 0.05), 2.75, z));
  for (const s of [1, -1]) stripe.push(boxAt(0.05, 0.32, zMax + LEN / 2, s * (hw + 0.035), 1.62, (zMax - LEN / 2) / 2));
  if (cab) { // the nose: a side profile pushed across the car's width, a sloped windscreen, headlights and a coloured front
    const n = new THREE.Shape(); n.moveTo(zMax, 1.05); n.lineTo(LEN / 2, 1.05); n.lineTo(LEN / 2, 2.1); n.lineTo(zMax + 0.7, 3.85); n.lineTo(zMax, 3.85); n.closePath();
    body.push(paint(new THREE.ExtrudeGeometry(n, { depth: W, bevelEnabled: false }).rotateY(-Math.PI / 2).translate(hw, 0, 0), steel));
    const sz = LEN / 2 - zMax - 0.7, sy = 1.75;
    win.push(new THREE.BoxGeometry(W - 0.5, Math.hypot(sz, sy) * 0.7, 0.05).rotateX(-Math.atan2(sz, sy)).translate(0, 2.1 + sy * 0.5, LEN / 2 - sz * 0.5 + 0.05));
    for (const s of [1, -1]) win.push(boxAt(0.35, 0.18, 0.06, s * 1.05, 1.5, LEN / 2 + 0.05));
    stripe.push(boxAt(W - 0.2, 0.5, 0.05, 0, 1.78, LEN / 2 + 0.03));
  }
  return [mergeGeometries(body), mergeGeometries(win), mergeGeometries(stripe)];
}
const bodyMat = new THREE.MeshLambertMaterial({ vertexColors: true });
const winMat = new THREE.MeshLambertMaterial({ color: '#1f2630' });
const stripeMat = new THREE.MeshLambertMaterial({ color: '#fff' });
glows.push([winMat, '#ffe2a8', 0.9]);
const mkInst = (g, m, n) => { const im = new THREE.InstancedMesh(g, m, n); im.count = 0; im.frustumCulled = false; im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); scene.add(im); return im; };
const mkSet = (cab, n) => { const [b, w, s] = carParts(cab); const set = [mkInst(b, bodyMat, n), mkInst(w, winMat, n), mkInst(s, stripeMat, n)]; set[0].castShadow = true; set[2].setColorAt(0, tmpC.set('#fff')); return set; };
const cars = mkSet(false, MAXCARS), cabs = mkSet(true, MAXCABS);
const ghost = mkInst(new THREE.BoxGeometry(4, 2, LEN).translate(0, 1, 0), new THREE.MeshBasicMaterial({ color: '#fff', transparent: true, opacity: 0.8, depthWrite: false }), MAXCARS);
ghost.renderOrder = 3; ghost.setColorAt(0, tmpC); // underground trains show through the ground, over the dashed line
// from far away a train is a coloured dot
const MAXT = 800, dotPos = new Float32Array(MAXT * 3), dotCol = new Float32Array(MAXT * 3);
const dotGeo = new THREE.BufferGeometry();
dotGeo.setAttribute('position', new THREE.BufferAttribute(dotPos, 3).setUsage(THREE.DynamicDrawUsage));
dotGeo.setAttribute('color', new THREE.BufferAttribute(dotCol, 3).setUsage(THREE.DynamicDrawUsage));
const dotTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.strokeStyle = '#111'; x.lineWidth = 10; x.beginPath(); x.arc(32, 32, 24, 0, 7); x.fill(); x.stroke(); return new THREE.CanvasTexture(c); })();
const dots = new THREE.Points(dotGeo, new THREE.PointsMaterial({ map: dotTex, vertexColors: true, size: 11, sizeAttenuation: false, transparent: true, alphaTest: 0.3, depthWrite: false, fog: false }));
dots.frustumCulled = false; dots.renderOrder = 5; scene.add(dots);

let trains = [];                // this frame's running trains
const trainMap = new Map();     // key -> train
let selTrain = null, selStation = null, mode = 'free'; // free | follow | ride
const WHITE = new THREE.Color('#fff'), M4 = new THREE.Matrix4(), Q4 = new THREE.Quaternion(), S3 = new THREE.Vector3(), P3 = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0);
const tmpPose = {}, poseF = {}, poseB = {}, EUL = new THREE.Euler();
function updateTrains(t, camDist) {
  trains = activeTrips(t); trainMap.clear();
  const boost = mode === 'free' ? clamp(camDist / 2200, 1, 9) : 1, pitch = CAR * boost;
  let n = 0, c = 0, g = 0;
  const put = (set, i, col) => { for (const im of set) im.setMatrixAt(i, M4); set[2].setColorAt(i, tmpC.set(col)); };
  for (const tr of trains) {
    const s = tripState(tr.r, tr.T), nc = carCount(tr.r.line), half = nc * pitch / 2;
    tr.s = s; trainMap.set(tr.key, tr);
    const col = LINES[tr.r.line] || '#888';
    for (let i = 0; i < nc; i++) {
      // place each car between its two ends on the track, so it follows curves and slopes instead of a single point's direction
      const cd = s.d + half - (i + 0.5) * pitch, f = pose(tr.r, cd + LEN / 2 * boost, poseF), bk = pose(tr.r, cd - LEN / 2 * boost, poseB);
      const p = tmpPose; p.x = (f.x + bk.x) / 2; p.y = (f.y + bk.y) / 2; p.z = (f.z + bk.z) / 2; p.hdg = Math.atan2(f.x - bk.x, f.z - bk.z);
      if (i === 0) tr.head = { ...p }; if (i === Math.floor(nc / 2)) tr.mid = { ...p };
      const cab = i === 0 || i === nc - 1, back = i === nc - 1 && i > 0, slope = Math.atan2(f.y - bk.y, Math.hypot(f.x - bk.x, f.z - bk.z));
      Q4.setFromEuler(EUL.set(back ? slope : -slope, p.hdg + (back ? Math.PI : 0), 0, 'YXZ')); S3.set(boost, boost, boost);
      if (p.y < 0) {
        if (g >= MAXCARS) continue;
        M4.compose(P3.set(p.x, 1.2, p.z), Q4, S3); ghost.setMatrixAt(g, M4); ghost.setColorAt(g, tmpC.set(col).lerp(WHITE, 0.2)); g++;
      } else {
        M4.compose(P3.set(p.x, p.y, p.z), Q4, S3);
        if (cab && c < MAXCABS) put(cabs, c++, col); else if (!cab && n < MAXCARS) put(cars, n++, col);
      }
    }
  }
  for (const im of cars) im.count = n; for (const im of cabs) im.count = c; ghost.count = g;
  for (const im of [...cars, ...cabs, ghost]) { im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true; }
  let m = 0;
  if (camDist > 2500 && mode !== 'ride') for (const tr of trains) {
    if (m >= MAXT) break;
    dotPos.set([tr.mid.x, Math.max(tr.mid.y, 0.6) + 16 * boost, tr.mid.z], 3 * m); tmpC.set(LINES[tr.r.line] || '#888'); dotCol.set([tmpC.r, tmpC.g, tmpC.b], 3 * m); m++;
  }
  dotGeo.setDrawRange(0, m); dotGeo.attributes.position.needsUpdate = dotGeo.attributes.color.needsUpdate = true;
  dots.material.size = 11 * pixelRatio;
}
const trainNo = tr => tr.id ?? tr.start;
const nextText = tr => { // "At Rajiv Chowk" or "Rajiv Chowk in 2 min"
  const r = tr.r, s = tr.s, nm = i => stations[r.st[i][0]].name;
  if (s.at === r.st.length - 1) return `Terminating at ${nm(s.at)}`;
  return s.at >= 0 ? `At ${nm(s.at)}` : `${nm(s.next)}, ${inMins(r.st[s.next][1] - tr.T)}`;
};

/* ---------- labels: station names and train numbers ---------- */
const tagsEl = $('tags'), v3 = new THREE.Vector3(), trainTags = new Map();
function project(x, y, z) {
  v3.set(x, y, z).project(camera);
  return v3.z < 1 && Math.abs(v3.x) < 1.1 && Math.abs(v3.y) < 1.1 ? [(v3.x + 1) / 2 * innerWidth, (1 - v3.y) / 2 * innerHeight] : null;
}
const place = (el, p) => { el.style.display = ''; el.style.transform = `translate(${p[0].toFixed(1)}px,${p[1].toFixed(1)}px) translate(-50%,-100%)`; };
function updateLabels(camDist) {
  const tx = controls.target.x, tz = controls.target.z;
  for (const s of stations) {
    const d = Math.hypot(s.x - tx, s.z - tz); // keep labels to the area in view, not the whole horizon
    const show = s === selStation || (s.lines.length > 1 ? camDist < 22000 && d < camDist * 4 + 3000 : camDist < 7000 && d < camDist * 2 + 1500);
    const p = show && project(s.x, s.y + 16, s.z);
    if (p) place(s.el, p); else if (s.el.style.display !== 'none') s.el.style.display = 'none';
  }
  for (const [key, el] of trainTags) if (!trainMap.has(key)) { el.remove(); trainTags.delete(key); }
  for (const tr of trains) {
    const sel = tr.key === selTrain, near = camDist < 3200 && Math.hypot(tr.mid.x - tx, tr.mid.z - tz) < camDist * 1.6 + 600;
    let el = trainTags.get(tr.key);
    const p = (sel || near) && mode !== 'ride' && project(tr.mid.x, Math.max(tr.mid.y, 1) + 9, tr.mid.z);
    if (!p) { if (el) el.style.display = 'none'; continue; }
    if (!el) {
      el = document.createElement('button'); el.type = 'button'; el.className = 'tr';
      el.innerHTML = `<i class="dot" style="--c:${LINES[tr.r.line]}"></i>${esc(trainNo(tr))}`;
      el.setAttribute('aria-label', `Train ${trainNo(tr)}, ${tr.r.line} Line towards ${tr.r.to}`);
      el.onclick = () => selectTrain(tr.key, 'follow'); trainTags.set(tr.key, el); tagsEl.appendChild(el);
    }
    el.classList.toggle('sel', sel); place(el, p);
  }
}

/* ---------- sheet: a train or a station ---------- */
const lineChip = l => `<span><i class="dot" style="--c:${LINES[l] || '#888'}"></i>${esc(l)}</span>`;
function openSheet() { $('sheet').classList.add('open'); }
function closeSheet() { selTrain = selStation = null; setMode('free'); $('sheet').classList.remove('open'); for (const s of stations) s.el.classList.remove('sel'); }
$('close').onclick = closeSheet;
addEventListener('keydown', e => { if (e.key === 'Escape') { closeSheet(); togglePanel(false); } });
function setMode(m) {
  mode = selTrain ? m : 'free';
  controls.enabled = mode !== 'ride'; controls.enablePan = mode === 'free';
  controls.touches.ONE = mode === 'follow' ? THREE.TOUCH.ROTATE : THREE.TOUCH.PAN;
  controls.mouseButtons.LEFT = mode === 'follow' ? THREE.MOUSE.ROTATE : THREE.MOUSE.PAN;
  $('sheet').classList.toggle('riding', mode === 'ride'); $('sheet').classList.toggle('compact', mode === 'follow');
  if (selTrain && trainMap.has(selTrain)) showTrain(selTrain);
}
function showTrain(key) {
  const tr = trainMap.get(key); if (!tr) return;
  const r = tr.r, s = tr.s, t0 = tr.start;
  $('title').innerHTML = `<i class="dot" style="--c:${LINES[r.line]}"></i> Train ${esc(trainNo(tr))}`;
  $('sub').textContent = `${r.line} Line · towards ${r.to}`;
  const name = i => stations[r.st[i][0]].name, T = tr.T;
  const big = s.at >= 0 && s.at < r.st.length - 1 ? `At ${name(s.at)}, leaving in ${Math.max(1, Math.round(r.st[s.at][2] - T))}s` : `Next: ${nextText(tr)}`;
  const rows = [];
  for (let i = s.at >= 0 ? s.at + 1 : s.next; i < r.st.length && rows.length < 6; i++) rows.push(`<div class="row"><span>${esc(name(i))}</span><b>${hhmm(t0 + r.st[i][1])}</b></div>`);
  $('body').innerHTML = `<div class="big">${esc(s.at === r.st.length - 1 ? nextText(tr) : big)}</div>${rows.join('')}<p class="note">${Math.round(s.v * 3.6)} km/h · trip ${esc(trainNo(tr))} in the DMRC timetable</p>`;
  $('act').textContent = mode === 'follow' ? 'Stop following' : 'Follow'; $('act').classList.toggle('on', mode === 'follow');
  $('act').onclick = () => { setMode(mode === 'follow' ? 'free' : 'follow'); if (mode === 'follow') frameTrain(); };
  $('act2').hidden = false; $('act2').textContent = mode === 'ride' ? 'Stop riding' : 'Ride in the cab view'; $('act2').classList.toggle('on', mode === 'ride');
  $('act2').onclick = () => { setMode(mode === 'ride' ? 'follow' : 'ride'); if (mode === 'follow') frameTrain(); };
  openSheet();
}
function departures(s, t) { // next trains from a station, grouped by line and direction
  const groups = new Map();
  for (const r of routes) r.st.forEach((e, k) => {
    if (e[0] !== s.i || k === r.st.length - 1) return;
    const key = r.line + '|' + r.to;
    let g = groups.get(key); if (!g) groups.set(key, g = { line: r.line, to: r.to, times: [] });
    for (const day of [0, 86400]) {
      const want = t + day - e[2]; let lo = 0, hi = r.starts.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (r.starts[m] < want) lo = m + 1; else hi = m; }
      for (let i = lo; i < Math.min(lo + 3, r.starts.length); i++) g.times.push({ dt: r.starts[i] + e[2] - t - day, key: r.id + ':' + r.starts[i] });
    }
  });
  for (const g of groups.values()) g.times = g.times.filter(x => x.dt < 4 * 3600).sort((a, b) => a.dt - b.dt).slice(0, 3);
  return [...groups.values()].sort((a, b) => a.line.localeCompare(b.line) || a.to.localeCompare(b.to));
}
function showStation(s) {
  const t = istSec(now());
  $('title').textContent = s.name;
  $('sub').innerHTML = s.lines.map(lineChip).join('') + `<span>${s.level > 0 ? 'Elevated' : s.level < 0 ? 'Underground' : 'At ground level'}</span>`;
  const deps = departures(s, t);
  $('body').innerHTML = deps.length ? deps.map(g => `<h3><i class="dot" style="--c:${LINES[g.line]}"></i>${esc(g.line)} towards ${esc(g.to)}</h3><div class="row"><span>${g.times.length ? g.times.map(x => mins(x.dt)).join(', ') : 'No more trains tonight'}</span><b>${g.times.length ? hhmm(t + g.times[0].dt) : ''}</b></div>`).join('')
    + '<p class="note">From the DMRC timetable. Real trains may be a few minutes off.</p>'
    : '<p class="note">No timetable for this station yet. It may be newer than the 2023 timetable.</p>';
  const soonest = deps.flatMap(g => g.times).filter(x => trainMap.has(x.key)).sort((a, b) => a.dt - b.dt)[0];
  $('act').textContent = soonest ? 'Follow the next train in' : ''; $('act').classList.remove('on'); $('act2').hidden = true;
  $('act').onclick = () => { if (soonest) selectTrain(soonest.key, 'follow'); };
  openSheet();
}
function selectStation(s, fly = true) {
  selTrain = null; setMode('free'); selStation = s;
  for (const o of stations) o.el.classList.toggle('sel', o === s);
  showStation(s);
  if (fly) flyTo([s.x, s.z], 1300, 0.95, null, 1300);
}
function frameTrain() { // swing the camera in close, a little behind and to the side of the train
  const tr = trainMap.get(selTrain); if (!tr) return;
  flyTo([tr.mid.x, tr.mid.z], innerWidth < 640 ? 330 : 250, 1.1, -tr.head.hdg + Math.PI * 0.8, 1300);
}
function selectTrain(key, m = 'follow') {
  if (!trainMap.has(key)) return;
  selStation = null; for (const o of stations) o.el.classList.remove('sel');
  selTrain = key; togglePanel(false); setMode(m);
  if (m === 'follow') frameTrain();
  showTrain(key);
}

function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 3500); }

$('ride').onclick = () => {
  const c = controls.target, moving = trains.filter(tr => tr.s.at < 0 && tr.head.y > 0);
  const pool = moving.length ? moving : trains;
  if (!pool.length) { toast('No trains are running right now'); return; }
  pool.sort((a, b) => Math.hypot(a.mid.x - c.x, a.mid.z - c.z) - Math.hypot(b.mid.x - c.x, b.mid.z - c.z));
  const tr = pool[Math.floor(rnd() * Math.min(5, pool.length))];
  selectTrain(tr.key, 'ride');
  toast(`Riding train ${trainNo(tr)}, ${tr.r.line} Line towards ${tr.r.to}`);
};

/* ---------- panel: trains by number, stations, lines ---------- */
let panelMode = 'trains', lastPanel = 0;
function togglePanel(open, m = panelMode) {
  panelMode = m;
  $('panel').classList.toggle('open', open);
  for (const [id, pm] of [['trainsBtn', 'trains'], ['findBtn', 'stations']]) { const on = open && panelMode === pm; $(id).classList.toggle('on', on); $(id).setAttribute('aria-expanded', on); }
  $('q').placeholder = panelMode === 'trains' ? 'Train number, line or station' : 'Search stations';
  $('q').setAttribute('aria-label', $('q').placeholder);
  if (open) { $('q').value = ''; renderResults(); }
}
const panelOpen = m => $('panel').classList.contains('open') && panelMode === m;
$('trainsBtn').onclick = () => togglePanel(!panelOpen('trains'), 'trains');
$('findBtn').onclick = () => togglePanel(!panelOpen('stations'), 'stations');
$('panelClose').onclick = () => togglePanel(false);
$('q').oninput = renderResults;
function renderResults() {
  const q = $('q').value.trim().toLowerCase();
  let html = '';
  if (panelMode === 'trains') {
    const list = trains.filter(tr => !q || `${trainNo(tr)} ${tr.r.line} ${tr.r.to} ${nextText(tr)}`.toLowerCase().includes(q))
      .sort((a, b) => a.r.line.localeCompare(b.r.line) || trainNo(a) - trainNo(b));
    html = `<h3>${list.length} of ${trains.length} trains running · tap one to follow it</h3>` + (list.length ? list.slice(0, 400).map(tr =>
      `<button type="button" data-tr="${esc(tr.key)}"${tr.key === selTrain ? ' class="on"' : ''}><i class="dot" style="--c:${LINES[tr.r.line]}"></i><b>${esc(trainNo(tr))}<small>${esc(tr.r.line)} · to ${esc(tr.r.to)}</small></b><em>${esc(nextText(tr))}</em></button>`).join('')
      : `<p>${trains.length ? 'No running train matches.' : 'No trains are running right now.'}</p>`);
  } else {
    if (!q) {
      const count = {}; for (const tr of trains) count[tr.r.line] = (count[tr.r.line] || 0) + 1;
      html += '<h3>Lines</h3>' + Object.keys(LINES).filter(l => routes.some(r => r.line === l)).map(l => `<button type="button" data-line="${esc(l)}"><i class="dot" style="--c:${LINES[l]}"></i><b>${esc(l)} Line</b><em>${count[l] || 0} trains now</em></button>`).join('');
    }
    const list = stations.filter(s => !q || s.name.toLowerCase().includes(q)).sort((a, b) => a.name.localeCompare(b.name));
    html += `<h3>${q ? 'Stations' : 'All stations'}</h3>` + (list.length ? list.map(s => `<button type="button" data-st="${s.i}">${s.lines.map(l => `<i class="dot" style="--c:${LINES[l]}"></i>`).join('')}<b>${esc(s.name)}</b></button>`).join('') : '<p>No station matches.</p>');
  }
  $('results').innerHTML = html; lastPanel = performance.now();
}
$('results').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.tr) return selectTrain(b.dataset.tr, 'follow');
  togglePanel(false);
  if (b.dataset.st) selectStation(stations[+b.dataset.st]); else fitLine(b.dataset.line);
};
function fitLine(l) {
  const pts = stations.filter(s => s.lines.includes(l)); if (!pts.length) return;
  closeSheet();
  const xs = pts.map(s => s.x), zs = pts.map(s => s.z), w = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs));
  flyTo([(Math.max(...xs) + Math.min(...xs)) / 2, (Math.max(...zs) + Math.min(...zs)) / 2], w * 1.7 + 3000, 0.7, null, 1500);
  toast(`${l} Line`);
}

/* ---------- camera moves ---------- */
let tween = null, VIEWS = {};
function flyTo(t, dist, polar, az, ms) {
  const sph = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
  tween = { t0: performance.now(), ms, from: { x: controls.target.x, z: controls.target.z, r: sph.radius, p: sph.phi, a: sph.theta },
    to: { x: t[0], z: t[1], r: dist, p: polar ?? sph.phi, a: az == null ? sph.theta : sph.theta + angDiff(az, sph.theta) } };
}
function stepTween(T) {
  if (!tween) return;
  let u = clamp((T - tween.t0) / tween.ms, 0, 1); u = u < 0.5 ? 4 * u ** 3 : 1 - (-2 * u + 2) ** 3 / 2;
  const f = tween.from, t = tween.to, L = (a, b) => a + (b - a) * u, tr = mode === 'follow' && trainMap.get(selTrain);
  const tx = tr ? tr.mid.x : t.x, tz = tr ? tr.mid.z : t.z, ty = tr ? Math.max(tr.mid.y, 0) : 0;
  controls.target.set(L(f.x, tx), L(0, ty), L(f.z, tz));
  camera.position.setFromSpherical(new THREE.Spherical(L(f.r, t.r), L(f.p, t.p), L(f.a, t.a))).add(controls.target);
  camera.lookAt(controls.target);
  if (u >= 1) tween = null;
}
for (const b of document.querySelectorAll('[data-view]')) b.onclick = () => { closeSheet(); const v = VIEWS[b.dataset.view]; if (v) flyTo(v[0], v[1], v[2], v[3], 1500); };
controls.addEventListener('start', () => { tween = null; });

let down = null;
renderer.domElement.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
renderer.domElement.addEventListener('pointerup', e => {
  if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6 || mode === 'ride') return;
  let best = null, bd = 36;
  for (const tr of trains) for (const p of [tr.head, tr.mid]) {
    const s = project(p.x, Math.max(p.y, 0.6), p.z); if (!s) continue;
    const d = Math.hypot(s[0] - e.clientX, s[1] - e.clientY); if (d < bd) { bd = d; best = { tr }; }
  }
  for (const st of stations) {
    const s = project(st.x, st.y + 12, st.z); if (!s) continue;
    const d = Math.hypot(s[0] - e.clientX, s[1] - e.clientY) + 6; if (d < bd) { bd = d; best = { st }; }
  }
  if (best?.tr) selectTrain(best.tr.key, 'follow'); else if (best?.st) selectStation(best.st, false);
});

/* ---------- clock and status ---------- */
const IST = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', weekday: 'short' });
function tick() {
  $('clock').innerHTML = `${esc(IST.format(new Date(now())))} in Delhi${shift || FIXED_T ? '<small>Preview time</small>' : '<small>Real time</small>'}`;
  const n = trains.length, s = $('status');
  if (n) { s.className = 'live'; $('statusText').textContent = `${n} trains running`; }
  else if (routes.length) {
    s.className = ''; $('statusText').innerHTML = 'Closed for the night · <button type="button" id="rush">Show 8:45 am</button>';
    $('rush').onclick = () => { const t = istSec(now()); shift += ((8.75 * 3600 - t + 86400) % 86400) * 1000; updateSky(); toast('Showing 8:45 am'); };
  }
  if (selTrain) { if (trainMap.has(selTrain)) showTrain(selTrain); else { toast('That train reached the end of its line'); closeSheet(); } }
  else if (selStation) showStation(selStation);
  if (panelOpen('trains') && performance.now() - lastPanel > 2500) renderResults();
}
setInterval(tick, 1000);
setInterval(updateSky, 30000);

/* ---------- frame loop ---------- */
let last = performance.now(), slow = 0, frames = 0, started = 0;
const camGoal = new THREE.Vector3(), lookGoal = new THREE.Vector3();
function frame(T) {
  requestAnimationFrame(frame);
  const dt = Math.min((T - last) / 1000, 0.1); last = T;
  stepTween(T);
  let camDist = camera.position.distanceTo(controls.target);
  updateTrains(istSec(now()), camDist);
  const tr = selTrain && trainMap.get(selTrain);
  if (tr && mode === 'ride') { // cab view: just behind and above the train
    const h = tr.mid, k = 1 - Math.exp(-dt / 0.35), dx = Math.sin(tr.head.hdg), dz = Math.cos(tr.head.hdg), y = Math.max(h.y, 0.6);
    camGoal.set(h.x - dx * 150, y + 55, h.z - dz * 150); lookGoal.set(h.x + dx * 20, y, h.z + dz * 20);
    if (camera.position.distanceTo(camGoal) > 3000) camera.position.copy(camGoal); else camera.position.lerp(camGoal, k);
    controls.target.lerp(lookGoal, k); camera.lookAt(controls.target);
  } else if (tr && mode === 'follow' && !tween) { // keep the train centred; you can still turn and zoom around it
    const ty = Math.max(tr.mid.y, 0), dx = tr.mid.x - controls.target.x, dy = ty - controls.target.y, dz = tr.mid.z - controls.target.z;
    controls.target.x += dx; controls.target.y += dy; controls.target.z += dz; camera.position.x += dx; camera.position.y += dy; camera.position.z += dz;
  }
  if (!tween && mode !== 'ride') controls.update();
  camDist = camera.position.distanceTo(controls.target);
  camera.near = clamp(camDist * 0.02, 1, 80); camera.far = camDist * 10 + 60000; camera.updateProjectionMatrix();
  scene.fog.near = camDist * 1.4; scene.fog.far = camDist * 4 + 20000;
  const half = clamp(camDist * 0.75, 150, 9000), sc = sun.shadow.camera;
  sun.target.position.copy(controls.target); sun.position.copy(controls.target).addScaledVector(sunDir, half * 2 + 3000);
  if (sc.right !== half) { sc.left = sc.bottom = -half; sc.right = sc.top = half; sc.far = half * 4 + 7000; sc.updateProjectionMatrix(); sun.shadow.normalBias = half / 600; }
  const near = smooth(350, 2600, camDist);
  for (const m of lineMats) m.opacity = m.userData.dashed ? 0.4 + 0.5 * near : near; // the drawn line gives way to the real viaduct up close
  for (const p of markers) p.visible = camDist > 500;
  const blur = mode === 'ride' ? 0.4 : smooth(400, 6000, camDist) * (1 - smooth(12000, 30000, camDist)) * 1.4 + 0.3; // no blur on the network map
  tiltH.uniforms.h.value = blur / innerWidth; tiltV.uniforms.v.value = blur / innerHeight;
  // keep what you're looking at clear of the details card: shift the view up on phones, right on wider screens
  const sh = $('sheet'), open = sh.classList.contains('open'), ox = open && innerWidth >= 640 ? -(sh.offsetWidth + 12) / 2 : 0, oy = open && innerWidth < 640 ? sh.offsetHeight * 0.45 : 0;
  if (ox !== viewOff[0] || oy !== viewOff[1]) { viewOff = [ox, oy]; if (ox || oy) camera.setViewOffset(innerWidth, innerHeight, ox, oy, innerWidth, innerHeight); else camera.clearViewOffset(); }
  if (useComposer) composer.render(); else renderer.render(scene, camera);
  updateLabels(camDist);
  if (started && T - started > 4000 && useComposer) { // drop the blur pass if the device can't keep up
    frames++; slow += dt > 0.045 ? 1 : 0;
    if (frames > 120) { if (slow > 60) { useComposer = false; pixelRatio = Math.min(pixelRatio, 1.5); renderer.setPixelRatio(pixelRatio); resize(); } frames = slow = 0; }
  }
}

/* ---------- start ---------- */
async function load() {
  const r = await fetch('/data/metro.json?v=4'); // bump with app.js?v= in index.html when the data format changes
  if (!r.ok) throw new Error('map ' + r.status);
  const total = +r.headers.get('content-length') || 0, reader = r.body.getReader(), chunks = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read(); if (done) break;
    chunks.push(value); got += value.length;
    $('bar').firstElementChild.style.width = (total ? Math.min(95, got / total * 95) : Math.min(90, got / 60000)) + '%';
    $('loadText').textContent = `Loading the network… ${(got / 1e6).toFixed(1)} MB`;
  }
  return JSON.parse(new TextDecoder().decode(await new Blob(chunks).arrayBuffer()));
}
(async () => {
  try {
    D = await load();
    [LAT, LON] = D.origin; LINES = D.lines;
    stations = D.stations.map(([x, n, name, level, lines, hdg, plat], i) => ({ i, x, z: -n, y: level > 0 ? DECK : 0, name, level, lines: lines ? lines.split('|') : [], hdg, plat: plat || [[x, n, level, hdg]] }));
    routes = D.routes.map(r => {
      const pts = pairs(r.p);
      return { ...r, pts, dur: r.st[r.st.length - 1][2] };
    });
    $('loadText').textContent = 'Building viaducts, tunnels and stations…';
    await new Promise(r => setTimeout(r, 30));
    buildCity(D); buildNetwork(D);
    for (const s of stations) {
      const el = document.createElement('button'); el.type = 'button'; el.className = 'st' + (s.lines.length > 1 ? ' big' : ''); el.textContent = s.name;
      el.onclick = () => selectStation(s); s.el = el; tagsEl.appendChild(el);
    }
    const find = n => stations.find(s => s.name.toLowerCase().startsWith(n));
    const cp = find('rajiv chowk') || stations[0], kg = find('kashmere gate') || stations[0];
    const xs = stations.map(s => s.x), zs = stations.map(s => s.z);
    const cx = (Math.max(...xs) + Math.min(...xs)) / 2, cz = (Math.max(...zs) + Math.min(...zs)) / 2;
    VIEWS = { all: [[cx, cz], 72000, 0.62, 0], cp: [[cp.x, cp.z], 1500, 0.95, 0.5], kg: [[kg.x, kg.z], 1600, 0.95, -0.4] };
  } catch (e) {
    console.error(e); $('loadText').textContent = 'The metro map could not load. Refresh to try again.'; return;
  }
  updateSky(); $('loader').classList.add('gone');
  const v = VIEWS.all; controls.target.set(v[0][0], 0, v[0][1]); camera.position.set(v[0][0] - 8000, 95000, v[0][1] + 60000); controls.update();
  flyTo(v[0], v[1], v[2], v[3], 2400);
  requestAnimationFrame(T => { last = T; started = T; frame(T); });
  tick();
})();
