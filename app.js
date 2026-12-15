import * as THREE from 'three';
import { MapControls } from 'three/addons/controls/MapControls.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { HorizontalTiltShiftShader } from 'three/addons/shaders/HorizontalTiltShiftShader.js';
import { VerticalTiltShiftShader } from 'three/addons/shaders/VerticalTiltShiftShader.js';

/* ---------- basics ---------- */
const $ = id => document.getElementById(id);
const Q = new URLSearchParams(location.search);
const AIRPORTS = await (await fetch('/airports.json?v=9')).json();
const CODE = (Q.get('a') || location.pathname.split('/')[1] || 'del').toLowerCase(), AP = AIRPORTS[CODE] || AIRPORTS.del, APC = AIRPORTS[CODE] ? CODE : 'del';
$('apSel').value = APC; $('apSel').onchange = e => { location.href = '/' + e.target.value; };
$('apName').textContent = `${AP.name}, ${AP.city}`; $('listTitle').textContent = `Planes around ${AP.iata}`;
document.title = `Udaan · ${AP.city} airport live in 3D`;
const API = Q.get('api') || `/api/flights?a=${APC}`;
const SAMPLE = Q.get('sample');            // test fixture in the api/flights format
const FIXED_T = Q.get('t') ? new Date(Q.get('t')) : null; // preview another time of day
const LAT = AP.lat, LON = AP.lon;          // the map's origin, as in tools/build_map.py
const KX = Math.cos(LAT * Math.PI / 180) * 111320, KY = 110574;
const ELEV_FT = AP.elev, FT = 0.3048, KT = 0.514444, D2R = Math.PI / 180;
const xz = (lat, lon) => [(lon - LON) * KX, -(lat - LAT) * KY];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const angDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
const now = () => (FIXED_T ? FIXED_T.getTime() + performance.now() : Date.now());
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = n => Math.round(n).toLocaleString('en-IN');
let seed = 7;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

/* ---------- renderer, camera, controls ---------- */
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
let pixelRatio = Math.min(devicePixelRatio, 2);
renderer.setPixelRatio(pixelRatio);
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
$('app').appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(32, innerWidth / innerHeight, 5, 150000);
const controls = new MapControls(camera, renderer.domElement);
Object.assign(controls, { enableDamping: true, dampingFactor: 0.08, minDistance: 40, maxDistance: 32000, maxPolarAngle: 1.36, zoomToCursor: true });
camera.position.set(0, 26000, 9000);
controls.target.set(0, 0, 0);

const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { samples: 4, type: THREE.HalfFloatType }));
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(512, 512), 0.4, 0.35, 0.9); // only the lights are bright enough to glow
composer.addPass(bloom);
const tiltH = new ShaderPass(HorizontalTiltShiftShader), tiltV = new ShaderPass(VerticalTiltShiftShader);
tiltH.uniforms.r.value = tiltV.uniforms.r.value = 0.5;
composer.addPass(tiltH); composer.addPass(tiltV); composer.addPass(new OutputPass());
const grain = new ShaderPass({ // a light film grain, a touch more contrast and a soft vignette, after colour conversion
  uniforms: { tDiffuse: { value: null }, t: { value: 0 }, amt: { value: 0.045 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform float t, amt; varying vec2 vUv;
    float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main(){
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      c = mix(vec3(dot(c, vec3(0.299, 0.587, 0.114))), c, 1.06); // a little richer
      c = (c - 0.5) * 1.05 + 0.5;
      vec2 q = vUv - 0.5; c *= 1.0 - dot(q, q) * 0.35;
      c += (h(gl_FragCoord.xy + fract(t) * 97.0) - 0.5) * amt;
      gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
    }` });
composer.addPass(grain);
let useComposer = true;
function resize() {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight); composer.setPixelRatio(pixelRatio); composer.setSize(innerWidth, innerHeight);
}
addEventListener('resize', resize); resize();

/* ---------- light, sky, fog ---------- */
const hemi = new THREE.HemisphereLight(0xffffff, 0x8a8270, 1);
const sun = new THREE.DirectionalLight(0xffffff, 2.5);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.0003;
scene.add(hemi, sun, sun.target);
scene.fog = new THREE.Fog(0xd5d8d6, 8000, 30000);
scene.background = new THREE.Color(0xd5d8d6);
const weather = { qnh: 1013.25, vis: 10000, wind: 0, windDir: 0, ok: false };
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
const C = (a) => new THREE.Color(a);
const SKY_DAY = C('#cfd9de'), SKY_HAZE = C('#d9d2c2'), SKY_DUSK = C('#e9b48e'), SKY_NIGHT = C('#111833');
const sunDir = new THREE.Vector3(0.4, 0.8, 0.3).normalize();
function updateSky() {
  const { el, az } = sunPosition(new Date(now()));
  const day = smooth(-7, 7, el);
  nightK = 1 - smooth(-5, 3, el);
  const haze = 1 - clamp(weather.vis / 10000, 0.2, 1);
  const sky = SKY_DAY.clone().lerp(SKY_HAZE, haze).lerp(SKY_DUSK, (1 - smooth(2, 14, el)) * day * 0.7).lerp(SKY_NIGHT, 1 - day);
  scene.background.copy(sky); scene.fog.color.copy(sky);
  const lit = el > -2;
  const e = lit ? Math.max(el, 14) * D2R : 50 * D2R, a = lit ? az : 200 * D2R;
  sunDir.set(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e));
  sun.intensity = lit ? 2.7 * smooth(-2, 10, el) * (1 - haze * 0.35) : 0.35;
  sun.color.set(lit ? '#fff4e6' : '#9fb3ff').lerp(C('#ffc58f'), lit ? 1 - smooth(3, 25, el) : 0);
  hemi.intensity = 0.5 + 1.05 * day;
  hemi.color.set('#eef2f4').lerp(C('#4a5a8c'), 1 - day);
  hemi.groundColor.set('#9a8f74').lerp(C('#1b1b26'), 1 - day);
  for (const m of nightMats) m.opacity = clamp(nightK + haze * 0.4, 0, 1);
  for (const [m, c, k] of glows) m.emissive.set(c).multiplyScalar(k * nightK);
}

/* ---------- geometry helpers ---------- */
const V2 = (x, y) => new THREE.Vector2(x, y);
const pairs = f => { const o = []; for (let i = 0; i < f.length; i += 2) o.push([f[i], -f[i + 1]]); return o; }; // [x,north] -> [x,z]

class Flat { // flat ground layer: polygons, ribbons and rectangles in one mesh
  constructor() { this.p = []; this.i = []; this.tris = []; }
  poly(rings, keepTris) {
    const rs = rings.map(pairs).filter(r => r.length > 2);
    if (!rs.length) return;
    const cont = rs[0].map(p => V2(p[0], p[1])), holes = rs.slice(1).map(r => r.map(p => V2(p[0], p[1])));
    const tris = THREE.ShapeUtils.triangulateShape(cont, holes);
    const all = cont.concat(...holes), b = this.p.length / 2;
    for (const v of all) this.p.push(v.x, v.y);
    for (const t of tris) {
      this.i.push(b + t[0], b + t[1], b + t[2]);
      if (keepTris) this.tris.push([all[t[0]], all[t[1]], all[t[2]]]);
    }
  }
  ribbon(flat, w) {
    const pts = pairs(flat).filter((p, k, a) => !k || Math.hypot(p[0] - a[k - 1][0], p[1] - a[k - 1][1]) > 0.05);
    const n = pts.length; if (n < 2) return;
    const h = w / 2, b = this.p.length / 2;
    for (let k = 0; k < n; k++) {
      const [x, z] = pts[k];
      const p0 = pts[Math.max(k - 1, 0)], p1 = pts[Math.min(k + 1, n - 1)];
      let ax = k ? x - p0[0] : p1[0] - x, az = k ? z - p0[1] : p1[1] - z;
      let bx = k < n - 1 ? p1[0] - x : ax, bz = k < n - 1 ? p1[1] - z : az;
      let l = Math.hypot(ax, az); ax /= l; az /= l; l = Math.hypot(bx, bz); bx /= l; bz /= l;
      let nx = -(az + bz), nz = ax + bx; l = Math.hypot(nx, nz);
      if (l < 1e-6) { nx = -az; nz = ax; l = 1; }
      nx /= l; nz /= l;
      const m = h / Math.max(nx * -az + nz * ax, 0.5);
      this.p.push(x + nx * m, z + nz * m, x - nx * m, z - nz * m);
      if (k) { const a = b + 2 * (k - 1); this.i.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    }
  }
  rect(cx, cz, ux, uz, len, wid) { // centre, unit direction, length along it, width across
    const vx = -uz * wid / 2, vz = ux * wid / 2, lx = ux * len / 2, lz = uz * len / 2, b = this.p.length / 2;
    this.p.push(cx - lx + vx, cz - lz + vz, cx + lx + vx, cz + lz + vz, cx + lx - vx, cz + lz - vz, cx - lx - vx, cz - lz - vz);
    this.i.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  mesh(color, order, tex, scale = 160) {
    const n = this.p.length / 2; if (!n) return null;
    const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2);
    for (let k = 0; k < n; k++) { pos[3 * k] = this.p[2 * k]; pos[3 * k + 2] = this.p[2 * k + 1]; nor[3 * k + 1] = 1; uv[2 * k] = this.p[2 * k] / scale; uv[2 * k + 1] = this.p[2 * k + 1] / scale; }
    const I = this.i, P = this.p;
    for (let k = 0; k < I.length; k += 3) { // face up
      const a = I[k], b = I[k + 1], c = I[k + 2];
      const cy = (P[2 * b + 1] - P[2 * a + 1]) * (P[2 * c] - P[2 * a]) - (P[2 * b] - P[2 * a]) * (P[2 * c + 1] - P[2 * a + 1]);
      if (cy < 0) { I[k + 1] = c; I[k + 2] = b; }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(I);
    const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color, depthWrite: false, map: tex || null }));
    m.renderOrder = order; m.receiveShadow = true; m.matrixAutoUpdate = false;
    scene.add(m);
    return m;
  }
}

function prism(pts, y0, y1) { // closed vertical prism from a 2D outline [[x,z],...]
  let s = 0; for (let k = 0; k < pts.length; k++) { const a = pts[k], b = pts[(k + 1) % pts.length]; s += a[0] * b[1] - b[0] * a[1]; }
  if (s < 0) pts = pts.slice().reverse();
  const P = [], N = [];
  const tri = (a, b, c, n) => { P.push(...a, ...b, ...c); N.push(...n, ...n, ...n); };
  for (let k = 0; k < pts.length; k++) {
    const [ax, az] = pts[k], [bx, bz] = pts[(k + 1) % pts.length], l = Math.hypot(bx - ax, bz - az) || 1;
    const n = [(bz - az) / l, 0, -(bx - ax) / l];
    tri([ax, y0, az], [bx, y1, bz], [bx, y0, bz], n); tri([ax, y0, az], [ax, y1, az], [bx, y1, bz], n);
  }
  for (const t of THREE.ShapeUtils.triangulateShape(pts.map(p => V2(p[0], p[1])), [])) {
    let [a, b, c] = t.map(i => pts[i]);
    if ((b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]) < 0) [b, c] = [c, b];
    tri([a[0], y1, a[1]], [b[0], y1, b[1]], [c[0], y1, c[1]], [0, 1, 0]);
    tri([a[0], y0, a[1]], [c[0], y0, c[1]], [b[0], y0, b[1]], [0, -1, 0]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  return g;
}
const tmpC = new THREE.Color();
function paint(g, color) { // non-indexed geometry with one vertex colour
  if (g.index) g = g.toNonIndexed();
  if (g.attributes.uv) g.deleteAttribute('uv');
  tmpC.set(color);
  const n = g.attributes.position.count, c = new Float32Array(n * 3);
  for (let k = 0; k < n; k++) { c[3 * k] = tmpC.r; c[3 * k + 1] = tmpC.g; c[3 * k + 2] = tmpC.b; }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}

/* ---------- the airport ---------- */
const COL = { base: '#c9c7b0', urban: '#e4e0d6', grass: '#aebf8c', park: '#9cb87c', wood: '#7f9f66', water: '#86bccf', parking: '#d4d3cd',
  field: '#b7c792', apron: '#dedfdc', taxi: '#62666c', runway: '#404349', stop: '#7c7e81', road: '#a8a59e', major: '#94959a', rail: '#978c80', mark: '#f6f6f2', yellow: '#e9c440' };
const roofMat = new THREE.MeshLambertMaterial({ vertexColors: true }), cityRoofMat = new THREE.MeshLambertMaterial({ vertexColors: true }); // maps set once the textures exist
const bldMat = new THREE.MeshLambertMaterial({ vertexColors: true }), cityMat = new THREE.MeshLambertMaterial({ vertexColors: true }), bridgeMat = new THREE.MeshLambertMaterial({ vertexColors: true });
const nightMats = [], glows = [[cityMat, '#ffd6a0', 1.0], [bldMat, '#dfe8ff', 0.85]]; // materials that light up after dark (through their window maps)
const glow = (mesh, c, k) => mesh && glows.push([mesh.material, c, k]);
const CITY = ['#f1e7d6', '#ecdcc4', '#e5d3bb', '#f5f0e6', '#e8dccb', '#efdcc2', '#e0cfbb', '#f3e5d0', '#eed6cb', '#e9e5d9', '#dfe3e2', '#f0d9b5'];
const KIND = [null, ['#93abbd', '#eef1f2'], ['#dfe2e4', '#f1f2ef'], ['#e9e7df', '#f3f2ec']];
const places = [];

// Runways from OurAirports (end-to-end), snapped onto the OSM centrelines: [ends, lat1, lon1, lat2, lon2, width m, displaced ft at each end]
const ENDS = []; // landing ends: threshold point, landing direction, metres left to the far end
const RUNWAYS = [
  ['09', '27', 28.570499, 77.087997, 28.569799, 77.116997, 45, 0, 0],
  ['10', '28', 28.5672, 77.084801, 28.5585, 77.122498, 45, 0, 0],
  ['11L', '29R', 28.550125, 77.068176, 28.540747, 77.111877, 45, 0, 0],
  ['11R', '29L', 28.547171, 77.065491, 28.537729, 77.109528, 60, 2116, 2133],
];

// other airports: runway ends from the OpenStreetMap runway lines, in the same form as RUNWAYS (no displaced thresholds)
let bridgeMesh = null, bridgeLines = [];
const segDist = (x, z, [ax, az, bx, bz]) => { const dx = bx - ax, dz = bz - az, t = clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1), 0, 1); return Math.hypot(x - ax - t * dx, z - az - t * dz); };
function layoutBridges() {
  if (!bridgeMesh) return;
  const docked = []; // each parked plane's fuselage as a line, with its radius
  for (const p of planes.values()) if (p.fix.ground && p.fix.gs < 2) {
    const h = p.model.L * p.scale / 2, fx = Math.sin(p.yaw) * h, fz = -Math.cos(p.yaw) * h;
    docked.push([p.x - fx, p.z - fz, p.x + fx, p.z + fz, h * 0.11 + 0.6]);
  }
  const near = (x, z) => docked.some(d => segDist(x, z, d) < d[4]), far = q => Math.min(Infinity, ...docked.map(d => segDist(q[0], q[1], d)));
  const M = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), v = new THREE.Vector3(), sc = new THREE.Vector3();
  let n = 0;
  for (let line of bridgeLines) {
    if (far(line[0]) < far(line[line.length - 1])) line = line.slice().reverse(); // start from the terminal end, away from the planes
    for (let k = 1; k < line.length; k++) {
      const [ax, az] = line[k - 1]; let [bx, bz] = line[k], L = Math.hypot(bx - ax, bz - az), hit = false;
      if (L < 1) continue;
      for (let s = 0, steps = Math.ceil(L); s <= steps; s++) { const x = ax + (bx - ax) * s / steps, z = az + (bz - az) * s / steps; if (near(x, z)) { hit = true; L *= s / steps; bx = x; bz = z; break; } }
      if (L >= 1) { M.compose(v.set((ax + bx) / 2, 5, (az + bz) / 2), q.setFromAxisAngle(up, Math.atan2(bx - ax, bz - az)), sc.set(3.4, 3, L)); bridgeMesh.setMatrixAt(n++, M); }
      if (hit) break;
    }
  }
  bridgeMesh.count = n; bridgeMesh.instanceMatrix.needsUpdate = true;
}

function osmRunways(D) {
  const by = new Map();
  for (const r of D.runways) if (!r.s && /\//.test(r.ref)) { const g = by.get(r.ref) || { w: r.w, pts: [] }; g.pts.push(...pairs(r.p)); by.set(r.ref, g); }
  const out = [];
  for (const [ref, { w, pts }] of by) {
    let a = pts[0], b = pts[0], best = -1; // the two points furthest apart are the runway's ends
    for (const p of pts) for (const q of pts) { const d = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2; if (d > best) { best = d; a = p; b = q; } }
    if (best < 1200 ** 2) continue; // stray or mislabelled pieces, not a runway
    let [n1, n2] = ref.split('/').map(t => t.trim());
    const hdg = (Math.atan2(b[0] - a[0], -(b[1] - a[1])) / D2R + 360) % 360; // landing from a towards b
    if (Math.abs(angDiff(parseInt(n1) * 10 * D2R, hdg * D2R)) > Math.PI / 2) [n1, n2] = [n2, n1];
    const ll = ([x, z]) => [LAT - z / KY, LON + x / KX];
    out.push([n1, n2, ...ll(a), ...ll(b), w, 0, 0]);
  }
  return out;
}
// other airports: one camera view over the biggest terminal
function terminalView(D) {
  let best = 0;
  for (const b of D.buildings) if (b[1] === 1) {
    const p = pairs(b.slice(2)); let ar = 0, cx = 0, cz = 0;
    for (let k = 0; k < p.length; k++) { const [x0, z0] = p[k], [x1, z1] = p[(k + 1) % p.length]; ar += x0 * z1 - x1 * z0; cx += x0; cz += z0; }
    if (Math.abs(ar) > best) { best = Math.abs(ar); VIEWS.t3 = [[cx / p.length, cz / p.length], 1500, 0.95, 0.35]; }
  }
  document.querySelector('[data-view=t3]').textContent = 'Terminal';
  document.querySelector('[data-view=t3]').hidden = !best;
  document.querySelector('[data-view=t1]').hidden = true;
}

function numberTexture(txt) {
  const c = document.createElement('canvas'); c.width = 128; c.height = 256;
  const x = c.getContext('2d');
  x.fillStyle = '#fff'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.font = 'bold 104px Arial, Helvetica, sans-serif';
  const num = txt.replace(/[LRC]/, ''), side = txt.replace(/\d/g, '');
  x.save(); x.scale(0.62, 1); x.fillText(num, 64 / 0.62, side ? 70 : 128); x.restore();
  if (side) { x.save(); x.scale(0.62, 1); x.fillText(side, 64 / 0.62, 192); x.restore(); }
  const t = new THREE.CanvasTexture(c); t.anisotropy = 4; return t;
}

function buildAirport(D) {
  // base ground
  const baseGeo = new THREE.CircleGeometry(70000, 96).rotateX(-Math.PI / 2), bp = baseGeo.attributes.position, buv = baseGeo.attributes.uv;
  for (let k = 0; k < bp.count; k++) buv.setXY(k, bp.getX(k) / 160, bp.getZ(k) / 160);
  const base = new THREE.Mesh(baseGeo, new THREE.MeshLambertMaterial({ color: COL.base, depthWrite: false, map: groundTex }));
  base.renderOrder = -30; base.receiveShadow = true; scene.add(base);

  const layer = (list, color, order, keep, tex = groundTex, sc) => { const f = new Flat(); for (const r of list || []) f.poly(r, keep); f.m = f.mesh(color, order, tex, sc); return f; };
  layer(D.areas.urban, COL.urban, -29);
  layer(D.areas.grass, COL.grass, -28);
  const park = layer(D.areas.park, COL.park, -27, true);
  const wood = layer(D.areas.wood, COL.wood, -26, true);
  layer(D.areas.parking, COL.parking, -25);
  const water = new Flat(); for (const r of D.areas.water || []) water.poly(r); for (const d of D.drains) water.ribbon(d.p, d.w); water.mesh(COL.water, -24);
  layer(D.aerodrome.map(r => [r]), COL.field, -23, false, fieldTex, 200);
  const minor = new Flat(), major = new Flat();
  for (const [k, list] of Object.entries(D.roads)) if (k !== '_w') for (const p of list) (D.roads._w[k] >= 11 ? major : minor).ribbon(p, D.roads._w[k]);
  glow(minor.mesh(COL.road, -22), '#ffb35c', 0.12); glow(major.mesh(COL.major, -21), '#ffb35c', 0.35);
  const rail = new Flat(); for (const p of D.rail) rail.ribbon(p, 4); rail.mesh(COL.rail, -21);

  const taxi = new Flat(), taxiLine = new Flat(), taxiLights = [];
  for (const t of D.taxiways) {
    taxi.ribbon(t.p, t.w); taxiLine.ribbon(t.p, 0.7);
    const pts = pairs(t.p);
    for (let k = 1; k < pts.length; k++) {
      const [ax, az] = pts[k - 1], [bx, bz] = pts[k], l = Math.hypot(bx - ax, bz - az);
      for (let s = 0; s < l; s += 15) taxiLights.push(ax + (bx - ax) * s / l, 0.4, az + (bz - az) * s / l);
    }
  }
  for (const s of D.stands) if (s.length === 5) taxiLine.ribbon([s[0], s[1], s[3], s[4]], 0.5); // lead-in lines to the gates
  taxi.mesh(COL.taxi, -20, asphaltTex, 60);
  glow(layer(D.aprons, COL.apron, -19, false, concreteTex, 30).m, '#fff0d4', 0.12);
  const stop = new Flat(), rwy = new Flat();
  for (const r of D.runways) (r.s ? stop : rwy).ribbon(r.p, r.w);
  stop.mesh(COL.stop, -18, groundTex, 60); rwy.mesh(COL.runway, -17, asphaltTex, 40);
  taxiLine.mesh(COL.yellow, -16);

  // runway markings and lights
  const segs = [];
  for (const r of D.runways) if (!r.s) { const p = pairs(r.p); for (let k = 1; k < p.length; k++) segs.push([p[k - 1], p[k]]); }
  const snap = ([x, z]) => {
    let best = null, bd = 1e9;
    for (const [a, b] of segs) {
      const dx = b[0] - a[0], dz = b[1] - a[1], L = dx * dx + dz * dz, t = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / L, 0, 1);
      const px = a[0] + t * dx, pz = a[1] + t * dz, d = Math.hypot(x - px, z - pz);
      if (d < bd) { bd = d; best = [px, pz]; }
    }
    return bd < 40 ? best : [x, z];
  };
  const mark = new Flat(), edgeL = [], endL = [], centreL = [], approachL = [];
  for (const [e1, e2, la1, lo1, la2, lo2, w, d1, d2] of APC === 'del' ? RUNWAYS : osmRunways(D)) {
    const p1 = snap(xz(la1, lo1)), p2 = snap(xz(la2, lo2));
    const L = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]), ux = (p2[0] - p1[0]) / L, uz = (p2[1] - p1[1]) / L, vx = -uz, vz = ux;
    const at = (s, lat) => [p1[0] + ux * s + vx * lat, p1[1] + uz * s + vz * lat];
    for (const lat of [-(w / 2 - 0.8), w / 2 - 0.8]) { const [cx, cz] = at(L / 2, lat); mark.rect(cx, cz, ux, uz, L, 0.9); }
    for (let s = 0; s <= L; s += 30) for (const lat of [-w / 2 - 1, w / 2 + 1]) edgeL.push(...at(s, lat));
    for (let s = 15; s < L; s += 15) centreL.push(...at(s, 0));
    const ends = [[e1, 0, 1, d1 * FT], [e2, L, -1, d2 * FT]];
    for (const [name, s0, dir, disp] of ends) {
      const th = s0 + dir * disp, du = [ux * dir, uz * dir];
      { const [x, z] = at(th, 0); ENDS.push({ name, x, z, ux: du[0], uz: du[1], hdg: Math.atan2(du[0], -du[1]), far: L - disp }); }
      const bars = w >= 60 ? 8 : 6, gap = (w / 2 - 3 - 1.8) / bars;
      for (let j = 0; j < bars; j++) for (const sd of [-1, 1]) { const [cx, cz] = at(th + dir * 21, sd * (1.8 + gap * (j + 0.5))); mark.rect(cx, cz, du[0], du[1], 30, gap * 0.6); }
      for (const [d, n] of [[150, 3], [300, 3], [600, 2], [750, 2], [900, 1]]) for (let j = 0; j < n; j++) for (const sd of [-1, 1]) { const [cx, cz] = at(th + dir * (d + 11), sd * (9 + j * 3.3 + 0.9)); mark.rect(cx, cz, du[0], du[1], 22.5, 1.8); }
      for (const sd of [-1, 1]) { const [cx, cz] = at(th + dir * 422, sd * (w >= 60 ? 13.5 : 12)); mark.rect(cx, cz, du[0], du[1], 45, 6); }
      const tex = numberTexture(name), [cx, cz] = at(th + dir * 63, 0);
      const num = new THREE.Mesh(new THREE.PlaneGeometry(14, 28).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ map: tex, transparent: true, depthWrite: false }));
      num.position.set(cx, 0, cz); num.rotation.y = Math.atan2(-du[0], -du[1]); num.renderOrder = -15; num.receiveShadow = true; scene.add(num);
      for (let k = -w / 2; k <= w / 2; k += 4) { endL.push(...at(th - dir * 2, k), 0); endL.push(...at(s0 === 0 ? L + 2 : -2, k), 1); }
      for (let a = 30; a <= 900; a += 30) { approachL.push(...at(s0 - dir * a, 0)); if (a === 300) for (let k = -15; k <= 15; k += 3) approachL.push(...at(s0 - dir * a, k)); } // approach lights
    }
    for (let s = 110; s < L - 110; s += 50) { const [cx, cz] = at(s, 0); mark.rect(cx, cz, ux, uz, 30, 0.9); }
  }
  mark.mesh(COL.mark, -15);

  // night lights: runway edges and centreline (white), thresholds (green), ends (red), approach lights, taxiways (green)
  const y3 = arr => { const o = []; for (let k = 0; k < arr.length; k += 2) o.push(arr[k], 0.5, arr[k + 1]); return o; };
  lightPoints(y3(edgeL), '#fff7d6', 2.6, 1.5); lightPoints(y3(centreL), '#ffffff', 1.6, 1.1); lightPoints(y3(approachL), '#fff3c4', 3.2, 1.7);
  const grn = [], red = []; for (let k = 0; k < endL.length; k += 3) (endL[k + 2] ? red : grn).push(endL[k], 0.5, endL[k + 1]);
  lightPoints(grn, '#3dff7a', 3, 1.6); lightPoints(red, '#ff3b30', 3, 1.6);
  lightPoints(taxiLights, '#35e07a', 1.7, 1.3);

  // buildings, cut into tiles so the camera can skip what it can't see
  const tiles = new Map();
  for (const b of D.buildings) {
    const h = b[0], kind = b[1], pts = pairs(b.slice(2));
    if (pts.length < 3) continue;
    const key = (kind ? 'a' : 'c') + Math.floor(pts[0][0] / 1400) + ',' + Math.floor(pts[0][1] / 1400);
    let T = tiles.get(key); if (!T) tiles.set(key, T = { p: [], n: [], c: [], i: [], ri: [], u: [], city: !kind });
    const wall = kind ? KIND[kind][0] : CITY[Math.abs(Math.round(pts[0][0] * 7 + pts[0][1] * 13)) % CITY.length];
    const roof = kind ? KIND[kind][1] : wall;
    addBuilding(T, pts, h, wall, roof, !kind);
    // rooftop plant on the bigger roofs
    let ar = 0, x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let k = 0; k < pts.length; k++) { const a = pts[k], b2 = pts[(k + 1) % pts.length]; ar += a[0] * b2[1] - b2[0] * a[1]; x0 = Math.min(x0, a[0]); x1 = Math.max(x1, a[0]); z0 = Math.min(z0, a[1]); z1 = Math.max(z1, a[1]); }
    for (let n = Math.min(6, Math.floor(Math.abs(ar) / 2 / 450)); n > 0; n--) {
      const cx = x0 + (x1 - x0) * (0.2 + rnd() * 0.6), cz = z0 + (z1 - z0) * (0.2 + rnd() * 0.6), w = 1.5 + rnd() * 2.5, d = 1.5 + rnd() * 3;
      if (inRing(cx, cz, pts)) addBuilding(T, [[cx - w, cz - d], [cx + w, cz - d], [cx + w, cz + d], [cx - w, cz + d]], h + 1.2 + rnd(), '#bfc3c6', '#d3d6d8', false, h, true);
    }
  }
  for (const T of tiles.values()) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(T.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(T.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(T.c, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(T.u, 2));
    g.setIndex([...T.i, ...T.ri]); g.addGroup(0, T.i.length, 0); g.addGroup(T.i.length, T.ri.length, 1); g.computeBoundingSphere(); // walls, then roofs
    const m = new THREE.Mesh(g, T.city ? [cityMat, cityRoofMat] : [bldMat, roofMat]); m.castShadow = m.receiveShadow = true; m.matrixAutoUpdate = false; scene.add(m);
  }

  const M = new THREE.Matrix4();
  // jet bridges: laid out again whenever planes move, so a bridge docks at a parked plane's side instead of running through it
  bridgeLines = D.bridges.map(pairs).filter(p => p.length > 1);
  const nSegs = bridgeLines.reduce((n, p) => n + p.length - 1, 0);
  if (nSegs) {
    bridgeMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial({ color: '#d7dbdf' }), nSegs);
    bridgeMesh.castShadow = bridgeMesh.receiveShadow = true; scene.add(bridgeMesh); layoutBridges();
  }

  // trees in parks and woods
  const spots = [];
  const plant = (f, per) => { for (const [a, b, c] of f.tris) {
    const area = Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) / 2;
    let n = area / per; while (n > 0 && spots.length < 9000) { if (rnd() < n) { let u = rnd(), v = rnd(); if (u + v > 1) { u = 1 - u; v = 1 - v; }
      spots.push([a.x + u * (b.x - a.x) + v * (c.x - a.x), a.y + u * (b.y - a.y) + v * (c.y - a.y)]); } n -= 1; } } };
  plant(wood, 160); plant(park, 420);
  if (spots.length) {
    const crown = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), new THREE.MeshLambertMaterial({ flatShading: true }), spots.length);
    const trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.25, 0.35, 1, 5).translate(0, 0.5, 0), new THREE.MeshLambertMaterial({ color: '#7a6450' }), spots.length);
    const greens = ['#6f9a4c', '#7fa755', '#5f8a43', '#8aae5c', '#739b52'].map(C);
    spots.forEach(([x, z], k) => {
      const s = 2.4 + rnd() * 2.6, h = 2 + rnd() * 2;
      M.compose(new THREE.Vector3(x, h + s * 0.8, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rnd() * 6, 0)), new THREE.Vector3(s, s * 1.05, s)); crown.setMatrixAt(k, M);
      crown.setColorAt(k, greens[k % greens.length]);
      M.compose(new THREE.Vector3(x, 0, z), new THREE.Quaternion(), new THREE.Vector3(1, h + s * 0.3, 1)); trunk.setMatrixAt(k, M);
    });
    crown.castShadow = true; crown.receiveShadow = true; scene.add(crown, trunk);
  }

  // windsocks
  for (const [x, n] of D.socks) {
    const g = new THREE.Group(); g.position.set(x, 0, -n);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.15, 6, 6).translate(0, 3, 0), new THREE.MeshLambertMaterial({ color: '#e8e8e8' }));
    const sock = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.7, 4, 10, 1, true).rotateX(Math.PI / 2).translate(0, 0, 2), new THREE.MeshLambertMaterial({ color: '#ff6a1f', side: THREE.DoubleSide }));
    sock.position.y = 5.6; g.add(pole, sock); g.userData.sock = sock; socks.push(g); scene.add(g);
  }

  for (const [x, n, name] of D.labels) places.push({ x, z: -n, name: name.replace('Terminal ', 'T').replace('Freight T', 'Cargo t'), el: null });
}
const socks = [];

const WIN_U = 3.6 * 8, WIN_V = 3.3 * 8; // a window every 3.6 m, a floor every 3.3 m, 8 x 8 to a texture tile
function addBuilding(T, pts, h, wall, roof, city, y0 = 0, plain = false) {
  let s = 0; for (let k = 0; k < pts.length; k++) { const a = pts[k], b = pts[(k + 1) % pts.length]; s += a[0] * b[1] - b[0] * a[1]; }
  if (s < 0) pts = pts.slice().reverse();
  const cw = tmpC.set(wall), wr = cw.r, wg = cw.g, wb = cw.b;
  const cr = new THREE.Color(roof); if (city) cr.multiplyScalar(1.05);
  for (let k = 0, acc = 0; k < pts.length; k++) {
    const [ax, az] = pts[k], [bx, bz] = pts[(k + 1) % pts.length], l = Math.hypot(bx - ax, bz - az) || 1, nx = (bz - az) / l, nz = -(bx - ax) / l;
    const b = T.p.length / 3;
    T.p.push(ax, y0, az, bx, y0, bz, bx, h, bz, ax, h, az);
    const ao = y0 ? 0.86 : 0.66; // darker at the foot of the wall: cheap ambient occlusion
    for (let j = 0; j < 4; j++) { T.n.push(nx, 0, nz); j < 2 ? T.c.push(wr * ao, wg * ao, wb * ao) : T.c.push(wr, wg, wb); }
    const u0 = Math.round(acc / 3.6) * 3.6 / WIN_U, u1 = u0 + Math.max(1, Math.round(l / 3.6)) * 3.6 / WIN_U; // whole windows per wall
    if (plain) T.u.push(0.004, 0.004, 0.004, 0.004, 0.004, 0.004, 0.004, 0.004);
    else T.u.push(u0, 0.004, u1, 0.004, u1, h / WIN_V, u0, h / WIN_V);
    acc += l;
    T.i.push(b, b + 2, b + 1, b, b + 3, b + 2);
  }
  const b = T.p.length / 3;
  for (const [x, z] of pts) { T.p.push(x, h, z); T.n.push(0, 1, 0); T.c.push(cr.r, cr.g, cr.b); T.u.push(x / 24, z / 24); }
  for (const t of THREE.ShapeUtils.triangulateShape(pts.map(p => V2(p[0], p[1])), [])) {
    let [i, j, k] = t; const a = pts[i], q = pts[j], c = pts[k];
    if ((q[1] - a[1]) * (c[0] - a[0]) - (q[0] - a[0]) * (c[1] - a[1]) < 0) [j, k] = [k, j];
    T.ri.push(b + i, b + j, b + k);
  }
}

/* ---------- detail: textures, lights, cars, trees, clouds ---------- */
function speckle(x, n, amt) { // per-pixel grain, so surfaces read as material up close
  const d = x.getImageData(0, 0, n, n), a = d.data;
  for (let i = 0; i < a.length; i += 4) { const g = (rnd() - 0.5) * amt; a[i] += g; a[i + 1] += g; a[i + 2] += g; }
  x.putImageData(d, 0, 0);
}
function canvasTex(size, draw, repeat = true) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
// soft mottling for grass, soil and asphalt: values near white, so the layer colour stays in charge
const groundTex = canvasTex(256, (x, n) => {
  x.fillStyle = '#f0f0f0'; x.fillRect(0, 0, n, n);
  for (let i = 0; i < 1600; i++) {
    const r = 2 + rnd() * 16, v = 205 + Math.floor(rnd() * 50), cx = rnd() * n, cy = rnd() * n;
    x.fillStyle = `rgba(${v},${v},${v},0.18)`;
    for (const dx of [0, -n, n]) for (const dy of [0, -n, n]) { x.beginPath(); x.arc(cx + dx, cy + dy, r, 0, 7); x.fill(); } // drawn wrapped, so tiles join
  }
  speckle(x, n, 22);
});
// runways and taxiways: fine aggregate plus faint streaks along the direction of travel
const asphaltTex = canvasTex(256, (x, n) => {
  x.fillStyle = '#ededed'; x.fillRect(0, 0, n, n);
  for (let i = 0; i < 90; i++) { const v = 200 + Math.floor(rnd() * 55); x.fillStyle = `rgba(${v},${v},${v},0.22)`; x.fillRect(rnd() * n, 0, 1 + rnd() * 5, n); }
  speckle(x, n, 34);
});
// airport roofs: standing-seam metal, a seam every 0.75 m, panels a touch uneven (24 m to a tile)
roofMat.map = canvasTex(512, (x, n) => {
  x.fillStyle = '#f2f2f0'; x.fillRect(0, 0, n, n);
  for (let i = 0; i < 32; i++) { const v = 228 + Math.floor(rnd() * 22); x.fillStyle = `rgb(${v},${v},${v + 2})`; x.fillRect(i * n / 32, 0, n / 32, n); }
  x.fillStyle = 'rgba(120,124,130,0.55)'; for (let i = 0; i < 32; i++) x.fillRect(i * n / 32, 0, 2, n);
  x.fillStyle = 'rgba(255,255,255,0.6)'; for (let i = 0; i < 32; i++) x.fillRect(i * n / 32 + 2, 0, 1, n);
  speckle(x, n, 10);
});
// city roofs: cast concrete with damp stains and patched squares
cityRoofMat.map = canvasTex(512, (x, n) => {
  x.fillStyle = '#efede8'; x.fillRect(0, 0, n, n);
  for (let i = 0; i < 260; i++) { const v = 190 + Math.floor(rnd() * 60), r = 4 + rnd() * 40, cx = rnd() * n, cy = rnd() * n;
    const g = x.createRadialGradient(cx, cy, 0, cx, cy, r); g.addColorStop(0, `rgba(${v},${v - 4},${v - 10},0.35)`); g.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = g; x.fillRect(cx - r, cy - r, 2 * r, 2 * r); }
  x.strokeStyle = 'rgba(130,125,118,0.35)'; for (let i = 0; i < 40; i++) x.strokeRect(rnd() * n, rnd() * n, 20 + rnd() * 60, 20 + rnd() * 60);
  speckle(x, n, 26);
});
// the airfield's grass: mowing stripes over the usual mottling
const fieldTex = canvasTex(512, (x, n) => {
  x.drawImage(groundTex.image, 0, 0, n, n);
  for (let i = 0; i < 8; i++) { x.fillStyle = i % 2 ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.05)'; x.fillRect(0, i * n / 8, n, n / 8); }
  speckle(x, n, 16);
});
// concrete aprons: 7.5 m panels with joints
const concreteTex = canvasTex(256, (x, n) => {
  x.fillStyle = '#f5f5f3'; x.fillRect(0, 0, n, n);
  for (let i = 0; i < 400; i++) { const v = 225 + Math.floor(rnd() * 30); x.fillStyle = `rgba(${v},${v},${v},0.35)`; x.fillRect(rnd() * n, rnd() * n, 6 + rnd() * 30, 6 + rnd() * 30); }
  x.strokeStyle = 'rgba(150,150,150,0.55)'; x.lineWidth = 1.5;
  for (let k = 0; k <= 4; k++) { x.beginPath(); x.moveTo(k * n / 4, 0); x.lineTo(k * n / 4, n); x.moveTo(0, k * n / 4); x.lineTo(n, k * n / 4); x.stroke(); }
  speckle(x, n, 18);
});
// window grids for the walls (8 x 8 cells, one per window), and which windows are lit at night
function windowTex(glass, lit, share, tall) { // tall = a glass curtain wall with thin mullions; otherwise punched windows
  const cells = [], [x0, y0, w, h] = tall ? [1, 2, 30, 28] : [5, 9, 22, 15];
  for (let j = 0, on = false; j < 64; j++) cells.push(on = rnd() < (tall && on ? 0.9 : share)); // lit runs, like whole floors left on
  const map = canvasTex(256, (x, n) => {
    x.fillStyle = '#ffffff'; x.fillRect(0, 0, n, n); x.fillStyle = glass;
    for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) x.fillRect(i * 32 + x0, j * 32 + y0, w, h);
  });
  const emissive = canvasTex(256, (x, n) => {
    x.fillStyle = '#000'; x.fillRect(0, 0, n, n);
    for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) {
      x.fillStyle = cells[j * 8 + i] ? lit[(i + j) % lit.length] : tall ? '#1b2436' : '#000';
      x.fillRect(i * 32 + x0, j * 32 + y0, w, h);
    }
  });
  return [map, emissive];
}
const radialTex = (inner, outer) => canvasTex(128, (x, n) => {
  const g = x.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2);
  g.addColorStop(0, inner); g.addColorStop(1, outer); x.fillStyle = g; x.fillRect(0, 0, n, n);
}, false);
const cloudTex = canvasTex(256, (x, n) => { // a puffy cumulus: soft-edged puffs, then a grey underside
  for (let i = 0; i < 22; i++) {
    const cx = n * (0.2 + rnd() * 0.6), cy = n * (0.38 + rnd() * 0.24) - (0.5 - Math.abs(cx / n - 0.5)) * n * 0.25, r = n * (0.09 + rnd() * 0.12);
    const g = x.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.6, 'rgba(255,255,255,0.92)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(0, 0, n, n);
  }
  const g = x.createLinearGradient(0, n * 0.3, 0, n * 0.72); g.addColorStop(0, 'rgba(160,170,185,0)'); g.addColorStop(1, 'rgba(160,170,185,0.75)');
  x.globalCompositeOperation = 'source-atop'; x.fillStyle = g; x.fillRect(0, 0, n, n);
}, false);

function inRing(x, z, ring) { // ring: [[x,z],...]
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i], [xj, zj] = ring[j];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / ((zj - zi) || 1e-9) + xi) c = !c;
  }
  return c;
}

let pools, clouds = [], streetLights;
{ // lit windows: homes in warm light, the terminals and hangars in cool white
  const [cm, ce] = windowTex('#8e97a1', ['#ffd49a', '#ffc77a', '#ffe2b8'], 0.32, false), [bm, be] = windowTex('#5f7a92', ['#f1f5ff', '#e2ebff', '#fff3dc'], 0.5, true);
  Object.assign(cityMat, { map: cm, emissiveMap: ce }); Object.assign(bldMat, { map: bm, emissiveMap: be });
  cityMat.needsUpdate = bldMat.needsUpdate = true;
}
function addDetail(D) {
  const M = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), P = new THREE.Vector3(), S = new THREE.Vector3();
  const field = D.aerodrome.map(r => pairs(r));
  const onAirfield = (x, z) => field.some(r => inRing(x, z, r));

  // floodlight masts round the aprons, with pools of light on the concrete at night
  const masts = [];
  for (const poly of D.aprons) {
    const ring = pairs(poly[0]); if (ring.length < 3) continue;
    const cx = ring.reduce((s, p) => s + p[0], 0) / ring.length, cz = ring.reduce((s, p) => s + p[1], 0) / ring.length;
    for (let k = 0, acc = 40; k < ring.length; k++) {
      const [ax, az] = ring[k], [bx, bz] = ring[(k + 1) % ring.length], l = Math.hypot(bx - ax, bz - az);
      for (; acc < l; acc += 120) {
        const x = ax + (bx - ax) * acc / l, z = az + (bz - az) * acc / l, d = Math.hypot(cx - x, cz - z) || 1;
        if (!masts.some(m => Math.hypot(m[0] - x, m[1] - z) < 70)) masts.push([x, z, (cx - x) / d, (cz - z) / d]);
      }
      acc -= l;
    }
  }
  if (masts.length) {
    const pole = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.25, 0.45, 1, 6).translate(0, 0.5, 0), new THREE.MeshLambertMaterial({ color: '#9aa1a8' }), masts.length);
    const head = new THREE.InstancedMesh(new THREE.BoxGeometry(3.2, 1.2, 1.2), new THREE.MeshLambertMaterial({ color: '#5e6469', emissive: '#000' }), masts.length);
    glows.push([head.material, '#fff4dc', 1.1]);
    pools = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: radialTex('rgba(255,226,170,0.9)', 'rgba(255,226,170,0)'), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 }), masts.length);
    pools.renderOrder = -13;
    const tops = [];
    masts.forEach(([x, z, ix, iz], k) => {
      M.makeScale(1, 26, 1).setPosition(x, 0, z); pole.setMatrixAt(k, M);
      M.compose(P.set(x, 26.2, z), q.setFromAxisAngle(Y_UP, Math.atan2(ix, iz)), S.set(1, 1, 1)); head.setMatrixAt(k, M);
      M.compose(P.set(x + ix * 28, 0.3, z + iz * 28), q.identity(), S.set(110, 1, 110)); pools.setMatrixAt(k, M);
      tops.push(x, 26.2, z);
    });
    pole.castShadow = true; scene.add(pole, head, pools);
    lightPoints(tops, '#fff1d0', 4, 1.6);
  }

  // street lights along the main roads
  const lamps = [];
  for (const [k, list] of Object.entries(D.roads)) if (k !== '_w' && D.roads._w[k] >= 9) for (const f of list) {
    const pts = pairs(f), side = D.roads._w[k] / 2 + 1;
    for (let i = 1, acc = 0, alt = 1; i < pts.length; i++) {
      const [ax, az] = pts[i - 1], [bx, bz] = pts[i], l = Math.hypot(bx - ax, bz - az); if (!l) continue;
      for (; acc < l; acc += 42, alt = -alt) lamps.push(ax + (bx - ax) * acc / l - (bz - az) / l * side * alt, 9, az + (bz - az) * acc / l + (bx - ax) / l * side * alt);
      acc -= l;
    }
  }
  streetLights = lightPoints(lamps, '#ffb057', 2, 0.9);

  // red warning lights on tall buildings
  const tall = [];
  for (const b of D.buildings) if (b[0] > 28) { const p = pairs(b.slice(2)); tall.push(p[0][0], b[0] + 0.5, p[0][1]); }
  lightPoints(tall, '#ff3326', 2.6, 1.3, true);

  // cars in the car parks, in rows along each lot
  const cars = [];
  for (const poly of D.areas.parking || []) {
    const ring = pairs(poly[0]); if (ring.length < 3) continue;
    let bi = 0, bl = 0;
    for (let k = 0; k < ring.length; k++) { const l = Math.hypot(ring[(k + 1) % ring.length][0] - ring[k][0], ring[(k + 1) % ring.length][1] - ring[k][1]); if (l > bl) { bl = l; bi = k; } }
    const [ax, az] = ring[bi], [bx, bz] = ring[(bi + 1) % ring.length], ux = (bx - ax) / bl, uz = (bz - az) / bl, vx = -uz, vz = ux;
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const [x, z] of ring) { const u = (x - ax) * ux + (z - az) * uz, v = (x - ax) * vx + (z - az) * vz; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
    for (let v = v0 + 4, row = 0; v < v1 - 2; v += row % 2 ? 11 : 5.2, row++) for (let u = u0 + 2; u < u1 - 1.5; u += 2.7) {
      const x = ax + ux * u + vx * v, z = az + uz * u + vz * v;
      if (rnd() < 0.72 && inRing(x, z, ring) && cars.length < 14000) cars.push([x, z, Math.atan2(vx, vz) + (rnd() < 0.5 ? 0 : Math.PI)]);
    }
  }
  if (cars.length) {
    const g = mergeGeometries([paint(new THREE.BoxGeometry(1.8, 0.8, 4.4).translate(0, 0.65, 0), '#ffffff'), paint(new THREE.BoxGeometry(1.6, 0.6, 2.3).translate(0, 1.35, -0.2), '#5a6068')]);
    const im = new THREE.InstancedMesh(g, new THREE.MeshLambertMaterial({ vertexColors: true }), cars.length);
    const paints = ['#f4f4f4', '#f4f4f4', '#c9ccd0', '#9da2a8', '#2b2d31', '#8c1d1d', '#1f3c7a', '#e8e2d2', '#5a6b5a'].map(C);
    cars.forEach(([x, z, h], k) => { M.compose(P.set(x, 0, z), q.setFromAxisAngle(Y_UP, h), S.set(1, 1, 1)); im.setMatrixAt(k, M); im.setColorAt(k, paints[k % paints.length]); });
    im.receiveShadow = true; scene.add(im);
  }

  // trees: woods and parks, grass outside the airfield, gaps between houses, and avenues along the roads
  const busy = new Set(), key = (x, z) => Math.floor(x / 8) * 100003 + Math.floor(z / 8);
  for (const b of D.buildings) {
    const p = pairs(b.slice(2)); let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const [x, z] of p) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    for (let x = x0 - 3; x <= x1 + 3; x += 8) for (let z = z0 - 3; z <= z1 + 3; z += 8) busy.add(key(x, z));
  }
  for (const [k, list] of Object.entries(D.roads)) if (k !== '_w') for (const f of list) {
    const pts = pairs(f), w = D.roads._w[k];
    for (let i = 1; i < pts.length; i++) { const [ax, az] = pts[i - 1], [bx, bz] = pts[i], l = Math.hypot(bx - ax, bz - az); for (let s = 0; s <= l; s += 4) for (const o of [-w / 2, 0, w / 2]) busy.add(key(ax + (bx - ax) * s / l - (bz - az) / (l || 1) * o, az + (bz - az) * s / l + (bx - ax) / (l || 1) * o)); }
  }
  const spots = [], MAX = 32000;
  const tryTree = (x, z) => { if (spots.length < MAX && !busy.has(key(x, z)) && !onAirfield(x, z)) { busy.add(key(x, z)); spots.push([x, z]); } };
  const plantIn = (rings, per) => { for (const poly of rings || []) {
    const f = new Flat(); f.poly(poly, true);
    for (const [a, b, c] of f.tris) {
      const area = Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) / 2;
      for (let n = area / per; n > 0; n--) { if (rnd() > n) continue; let u = rnd(), v = rnd(); if (u + v > 1) { u = 1 - u; v = 1 - v; } tryTree(a.x + u * (b.x - a.x) + v * (c.x - a.x), a.y + u * (b.y - a.y) + v * (c.y - a.y)); }
    } } };
  plantIn(D.areas.wood, 110); plantIn(D.areas.park, 180);
  for (const [k, list] of Object.entries(D.roads)) if (['secondary', 'tertiary', 'primary', 'residential'].includes(k)) for (const f of list) {
    const pts = pairs(f), off = D.roads._w[k] / 2 + 4;
    for (let i = 1; i < pts.length; i++) { const [ax, az] = pts[i - 1], [bx, bz] = pts[i], l = Math.hypot(bx - ax, bz - az); if (!l) continue;
      for (let s = rnd() * 10; s < l; s += k === 'residential' ? 26 : 17) for (const sd of [1, -1]) if (rnd() < 0.8) tryTree(ax + (bx - ax) * s / l - (bz - az) / l * off * sd, az + (bz - az) * s / l + (bx - ax) / l * off * sd); }
  }
  plantIn(D.areas.grass, 380); plantIn(D.areas.urban, 900);
  if (spots.length) {
    const crown = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), new THREE.MeshLambertMaterial({ flatShading: true }), spots.length);
    const trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.25, 0.35, 1, 5).translate(0, 0.5, 0), new THREE.MeshLambertMaterial({ color: '#7a6450' }), spots.length);
    const greens = ['#6f9a4c', '#7fa755', '#5f8a43', '#8aae5c', '#739b52', '#567f3d', '#94b064'].map(C);
    spots.forEach(([x, z], k) => {
      const s = 2.2 + rnd() * 3, h = 2 + rnd() * 2.5;
      M.compose(P.set(x, h + s * 0.8, z), q.setFromEuler(e.set(0, rnd() * 6, 0)), S.set(s, s * (0.9 + rnd() * 0.3), s)); crown.setMatrixAt(k, M);
      crown.setColorAt(k, greens[Math.floor(rnd() * greens.length)]);
      M.compose(P.set(x, 0, z), q.identity(), S.set(1, h + s * 0.3, 1)); trunk.setMatrixAt(k, M);
    });
    crown.castShadow = true; crown.receiveShadow = true; scene.add(crown, trunk);
  }

  // a ring of cloud around the airport, seen when you zoom out
  for (let i = 0; i < 34; i++) {
    const a = rnd() * Math.PI * 2, r = 5400 + rnd() * 5000, s = 2600 + rnd() * 3200;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: cloudTex, transparent: true, depthWrite: false, opacity: 0, fog: false }));
    sp.position.set(Math.cos(a) * r, 900 + rnd() * 1400, Math.sin(a) * r); sp.scale.set(s, s * 0.6, 1); sp.renderOrder = 8;
    clouds.push(sp); scene.add(sp);
  }
}
const Y_UP = new THREE.Vector3(0, 1, 0);
const lightMats = [];
function lightPoints(arr, color, size, gain = 2, always = false) { // dots of light; bright enough to glow at night
  if (!arr.length) return null;
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
  const m = new THREE.PointsMaterial({ color, size: size * pixelRatio, sizeAttenuation: false, transparent: true, opacity: always ? 1 : 0, depthWrite: false, fog: false });
  m.color.multiplyScalar(gain); if (!always) nightMats.push(m);
  m.userData.size = size; lightMats.push(m);
  const p = new THREE.Points(g, m); p.renderOrder = 5; scene.add(p);
  return p;
}

/* ---------- aircraft models ---------- */
const AIRLINES = {
  IGO: ['IndiGo', '#20258f', '#20258f'], AIC: ['Air India', '#a3173a', '#a3173a', '#5c1230'], AXB: ['Air India Express', '#f26b21', '#0c7c7a'],
  AKJ: ['Akasa Air', '#ff6b1a', '#ff6b1a'], SEJ: ['SpiceJet', '#d71920', '#d71920'], LLR: ['Alliance Air', '#c8102e', '#9aa0a6'],
  SDG: ['Star Air', '#1b3d8f', '#f07c22'], FLG: ['Fly91', '#7e2f8e', '#7e2f8e'], BDA: ['Blue Dart', '#1d4aa8', '#ffcc00'],
  UAE: ['Emirates', '#d71921', '#f4f4f4'], ETD: ['Etihad', '#b4955f', '#b4955f', '#d8cfc0'], QTR: ['Qatar Airways', '#5c0632', '#c9ccd1'],
  SIA: ['Singapore Airlines', '#1f2a5c', '#1f2a5c'], THY: ['Turkish Airlines', '#c8102e', '#c9ccd1'], DLH: ['Lufthansa', '#0a1d3d', '#0a1d3d'],
  BAW: ['British Airways', '#1b2a5a', '#c9ccd1'], AFR: ['Air France', '#0b2a63', '#c9ccd1'], KLM: ['KLM', '#00a1de', '#c9ccd1'],
  UAL: ['United', '#1b3b86', '#1b3b86'], AAL: ['American', '#c0c5ca', '#c0c5ca'], ACA: ['Air Canada', '#1d1d1f', '#c9ccd1'],
  VIR: ['Virgin Atlantic', '#e10a0a', '#c9ccd1'], FDB: ['flydubai', '#1d4f91', '#f15a22'], ABY: ['Air Arabia', '#e2231a', '#c9ccd1'],
  GFA: ['Gulf Air', '#b4975a', '#c9ccd1'], OMA: ['Oman Air', '#8b6b3e', '#c9ccd1'], SVA: ['Saudia', '#9a7b4f', '#c9ccd1'],
  KAC: ['Kuwait Airways', '#0b4ea2', '#c9ccd1'], ALK: ['SriLankan', '#1b3f8f', '#c9ccd1'], BBC: ['Biman', '#c8102e', '#c9ccd1'],
  RNA: ['Nepal Airlines', '#c8102e', '#c9ccd1'], DRK: ['Drukair', '#f6a800', '#c9ccd1'], UZB: ['Uzbekistan Airways', '#00a3e0', '#c9ccd1'],
  CPA: ['Cathay Pacific', '#006564', '#c9ccd1'], THA: ['Thai Airways', '#4b0a63', '#c9ccd1'], MAS: ['Malaysia Airlines', '#003a70', '#c9ccd1'],
  JAL: ['Japan Airlines', '#e60012', '#c9ccd1'], ANA: ['ANA', '#13448f', '#13448f'], CES: ['China Eastern', '#c8102e', '#c9ccd1'],
  AFL: ['Aeroflot', '#1d3f8c', '#c9ccd1'], FDX: ['FedEx', '#4d148c', '#ff6600'], UPS: ['UPS', '#351c15', '#351c15', '#351c15'],
  AZG: ['Silk Way West', '#1b4d8f', '#c9ccd1'], IFC: ['Indian Air Force', '#8c949c', '#8c949c', '#8c949c'], ETH: ['Ethiopian', '#078930', '#c9ccd1'],
  KAL: ['Korean Air', '#7fb3dd', '#c9ccd1'], ARG: ['Ariana', '#1b3d8f', '#c9ccd1'], AFG: ['Ariana', '#1b3d8f', '#c9ccd1'], TGW: ['Scoot', '#ffd200', '#ffd200'],
};
// paint schemes beyond the tail colour: body, belly, a cheatline along the windows, and the colour of the name on the side.
// Colours and the name in plain type only, no logos.
const LIVERY = {
  IGO: { title: '#20258f' }, AIC: { belly: '#5c1230', stripe: '#c8a04a', title: '#a3173a' }, AXB: { title: '#f26b21' },
  AKJ: { title: '#ff6b1a' }, SEJ: { belly: '#d71920', title: '#d71920' }, LLR: { stripe: '#c8102e', title: '#c8102e' },
  SDG: { title: '#1b3d8f' }, FLG: { title: '#7e2f8e' }, BDA: { body: '#ffffff', belly: '#1d4aa8', title: '#1d4aa8' },
  UAE: { title: '#b08d3c' }, ETD: { body: '#efe8dc', belly: '#d8cfc0', title: '#8a6d3b' }, QTR: { body: '#e9eaeb', title: '#5c0632' },
  SIA: { stripe: '#f5b300', title: '#1f2a5c' }, THY: { title: '#c8102e' }, DLH: { title: '#0a1d3d' },
  BAW: { belly: '#1b2a5a', title: '#1b2a5a' }, AFR: { title: '#0b2a63' }, KLM: { body: '#00a1de', belly: '#f6f7f9', stripe: '#0b2a63', title: '#ffffff' },
  UAL: { belly: '#1b3b86', title: '#1b3b86' }, AAL: { body: '#d9dde1', title: '#1b3b86' }, ACA: { title: '#1d1d1f' },
  VIR: { body: '#e6e7ea', title: '#e10a0a' }, FDB: { belly: '#1d4f91', title: '#1d4f91' }, ABY: { title: '#e2231a' },
  GFA: { title: '#b4975a' }, OMA: { title: '#8b6b3e' }, SVA: { stripe: '#9a7b4f', title: '#1d4f91' }, KAC: { stripe: '#0b4ea2', title: '#0b4ea2' },
  ALK: { stripe: '#1b3f8f', title: '#1b3f8f' }, BBC: { stripe: '#c8102e', title: '#0b6a3a' }, CPA: { stripe: '#006564', title: '#006564' },
  THA: { title: '#4b0a63' }, MAS: { stripe: '#c8102e', title: '#003a70' }, JAL: { title: '#1d1d1f' }, ANA: { stripe: '#13448f', title: '#13448f' },
  ETH: { stripe: '#f6c300', title: '#078930' }, KAL: { body: '#c7dfef', belly: '#e9eef2', title: '#13448f' }, TGW: { title: '#1d1d1f' },
  FDX: { belly: '#c9ccd1', title: '#4d148c' }, UPS: { body: '#4a3328', belly: '#351c15', title: '#ffb500' }, IFC: { body: '#9aa1a8' },
};
const TYPES = {
  A19N: ['Airbus A319neo', 33.8], A319: ['Airbus A319', 33.8], A320: ['Airbus A320', 37.6], A20N: ['Airbus A320neo', 37.6], A321: ['Airbus A321', 44.5], A21N: ['Airbus A321neo', 44.5],
  B737: ['Boeing 737-700', 33.6], B738: ['Boeing 737-800', 39.5], B739: ['Boeing 737-900', 42.1], B38M: ['Boeing 737 MAX 8', 39.5], B39M: ['Boeing 737 MAX 9', 42.2],
  B752: ['Boeing 757-200', 47.3], B763: ['Boeing 767-300', 54.9], B772: ['Boeing 777-200', 63.7], B77L: ['Boeing 777-200LR', 63.7], B77W: ['Boeing 777-300ER', 73.9],
  B788: ['Boeing 787-8', 56.7], B789: ['Boeing 787-9', 62.8], B78X: ['Boeing 787-10', 68.3], B744: ['Boeing 747-400', 70.7], B748: ['Boeing 747-8', 76.3],
  A332: ['Airbus A330-200', 58.8], A333: ['Airbus A330-300', 63.7], A339: ['Airbus A330-900', 63.7], A359: ['Airbus A350-900', 66.8], A35K: ['Airbus A350-1000', 73.8],
  A388: ['Airbus A380', 72.7], A306: ['Airbus A300-600', 54.1], A310: ['Airbus A310', 46.7], MD11: ['MD-11', 61.6],
  AT72: ['ATR 72', 27.2], AT75: ['ATR 72-500', 27.2], AT76: ['ATR 72-600', 27.2], DH8D: ['Dash 8 Q400', 32.8], E75S: ['Embraer 175', 31.7], E75L: ['Embraer 175', 31.7],
  E190: ['Embraer 190', 36.2], E195: ['Embraer 195', 38.7], E290: ['Embraer E190-E2', 36.2], CRJ7: ['CRJ700', 32.5], CRJ9: ['CRJ900', 36.2],
  C17: ['C-17 Globemaster', 53], C130: ['C-130 Hercules', 29.8], C30J: ['C-130J Hercules', 34.4], IL76: ['Il-76', 46.6], B350: ['King Air 350', 14.2],
  C208: ['Cessna Caravan', 11.5], PC12: ['Pilatus PC-12', 14.4], GLF6: ['Gulfstream G650', 30.4], GLEX: ['Global Express', 30.3], CL60: ['Challenger 600', 20.9], F2TH: ['Falcon 2000', 20.2],
};
const WIDE = new Set('A332 A333 A338 A339 A359 A35K A388 B744 B748 B762 B763 B764 B772 B77L B77W B788 B789 B78X MD11 A306 A310 IL76 C17 A343 A346 B77F A400'.split(' '));
const QUAD = new Set('A388 B744 B748 A343 A346 IL76 C17 A400'.split(' '));
const PROP = new Set('AT72 AT75 AT76 AT43 AT45 AT46 DH8A DH8B DH8C DH8D C130 C30J D228 SF34 B350 C208 PC12 DHC6'.split(' '));

const models = new Map();
const VARIANT = { B742: 'hump', B744: 'hump', B748: 'hump', B74S: 'hump', A388: 'tall' };
const planeMat = new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 40, specular: '#34373c' });
const cabinMat = new THREE.MeshLambertMaterial({ color: '#1e232b' }); // cabin windows, lit from inside after dark
glows.push([cabinMat, '#ffd29a', 1.2], [planeMat, '#4a5263', 0.4]); // and the paint stays readable under floodlights
const AF = [[0, 0], [0.03, 0.45], [0.12, 0.85], [0.3, 1], [0.6, 0.78], [0.85, 0.36], [1, 0.05], [1, -0.03], [0.8, -0.16], [0.5, -0.3], [0.25, -0.36], [0.08, -0.28], [0.02, -0.14]]; // airfoil, leading edge first, upper then lower

// a tapered, swept lifting surface: span along x on side sd, chord along +z from the leading edge, thickness th of the chord
function surface(sd, span, c0, c1, sweep, th, dih = 0) {
  const n = AF.length, pos = [], idx = [];
  for (const [x, c, z0] of [[0, c0, 0], [span, c1, sweep]]) for (const [u, v] of AF) pos.push(sd * x, x * dih + v * th * c * 0.7, z0 + u * c);
  for (let k = 0; k < n; k++) { const a = k, b = (k + 1) % n, c = n + k, d = n + b; if (sd > 0) idx.push(a, b, c, b, d, c); else idx.push(a, c, b, b, c, d); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  const cap = [], tip = pos.slice(n * 3); // tip cap, wound both ways so it shows from either side
  for (let k = 1; k < n - 1; k++) for (const j of [0, k, k + 1, 0, k + 1, k]) cap.push(tip[j * 3], tip[j * 3 + 1], tip[j * 3 + 2]);
  const cg = new THREE.BufferGeometry(); cg.setAttribute('position', new THREE.Float32BufferAttribute(cap, 3)); cg.computeVertexNormals();
  return mergeGeometries([g.toNonIndexed(), cg]);
}

// the fuselage's cross-section along its length: [centre height, half width, half height] at t, from the nose (0) to the tail (1)
const bodyProfile = (r, ry, tn, tt) => t => {
  if (t < tn) { const u = t / tn, k = Math.sqrt(1 - (1 - u) ** 2.4); return [-0.3 * ry * (1 - u) ** 1.4, r * k, ry * k]; }
  if (t <= tt) return [0, r, ry];
  const u = (t - tt) / (1 - tt), top = ry * (1 - 0.12 * u), bot = -ry + 1.88 * ry * u ** 1.3, h = (top - bot) / 2; // the belly sweeps up into the tail cone
  return [(top + bot) / 2, r * h / ry, h];
};
// a patch of that surface over t in ts and angles in as (radians, from the side up), pushed out by grow; colour(t, sin) paints each quad
function bodyPatch(prof, L, ts, as, grow, colour) {
  const pos = [], idx = [], quads = [], n = as.length, wrap = as.length > 0 && Math.abs(as[n - 1] - as[0] - Math.PI * 2) < 1e-6;
  const m = wrap ? n - 1 : n; // a full ring shares its first and last column
  for (const t of ts) { const [yc, rx, rr] = prof(t); for (let j = 0; j < m; j++) pos.push((rx + grow) * Math.cos(as[j]), yc + (rr + grow) * Math.sin(as[j]), -L / 2 + t * L); }
  for (let i = 0; i < ts.length - 1; i++) for (let j = 0; j < n - 1; j++) {
    const a = i * m + j, b = i * m + (j + 1) % m;
    idx.push(a, b, a + m, b, b + m, a + m); quads.push((ts[i] + ts[i + 1]) / 2, Math.sin((as[j] + as[j + 1]) / 2));
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  const out = g.toNonIndexed(), col = new Float32Array(idx.length * 3);
  for (let q = 0; q < quads.length / 2; q++) { tmpC.set(colour(quads[2 * q], quads[2 * q + 1])); for (let v = 0; v < 6; v++) col.set([tmpC.r, tmpC.g, tmpC.b], (q * 6 + v) * 3); }
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return out;
}
const span = (a, b, n) => Array.from({ length: n + 1 }, (_, i) => a + (b - a) * i / n);
const lathe = (pts, sr, sl) => new THREE.LatheGeometry(pts.map(([a, b]) => new THREE.Vector2(a * sr, b * sl)), 16).rotateX(Math.PI / 2); // turned round the z axis

const titleMats = new Map();
function titleMat(ac, colour) {
  if (!titleMats.has(ac)) {
    const c = document.createElement('canvas'); c.width = 1024; c.height = 128;
    const x = c.getContext('2d'); let fs = 96; x.font = `700 ${fs}px "Instrument Sans", system-ui, sans-serif`;
    const name = AIRLINES[ac][0]; while (x.measureText(name).width > 1000 && fs > 30) x.font = `700 ${fs -= 6}px "Instrument Sans", system-ui, sans-serif`;
    x.fillStyle = colour; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(name, 512, 68);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
    titleMats.set(ac, new THREE.MeshLambertMaterial({ map: t, transparent: true, alphaTest: 0.3, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
  }
  return titleMats.get(ac);
}
function planeModel(type, ac) {
  const kind = QUAD.has(type) ? 'quad' : WIDE.has(type) ? 'wide' : PROP.has(type) ? 'prop' : 'narrow', variant = VARIANT[type] || '';
  const key = kind + variant + ac;
  if (models.has(key)) return models.get(key);
  const lv = AIRLINES[ac] || ['', '#8a93a0', '#c9ccd1'];
  const lvy = LIVERY[ac] || {}, white = '#f6f7f9', grey = '#c7cbd0', dark = '#2a2e35', glass = '#18202b', body = lvy.body || white, belly = lvy.belly || lv[3] || '#dde1e6';
  const wide = kind === 'wide' || kind === 'quad', prop = kind === 'prop';
  const L = wide ? 64 : prop ? 27 : 37.6, r = wide ? 2.9 : prop ? 1.35 : 2, ry = r * (variant === 'tall' ? 1.25 : 1.04), s = (wide ? 61 : prop ? 27 : 35.8) / 2;
  const tn = wide ? 0.1 : prop ? 0.085 : 0.11, tt = wide ? 0.72 : 0.7;
  const P = [], G = [], W = [], add = (g, c) => P.push(paint(g, c));

  // body with a painted belly, then the windscreen and cockpit side windows laid just over it
  const prof = bodyProfile(r, ry, tn, tt), ts = [];
  for (let i = 0; i <= 14; i++) ts.push(tn * (i / 14) ** 1.6);
  ts.push((tn + tt) / 2); // the straight middle needs no more rings
  for (let i = 0; i <= 12; i++) ts.push(tt + (1 - tt) * i / 12);
  const around = span(-Math.PI / 2, Math.PI * 1.5, 24), bellyLine = Math.asin(-0.42); // seams sit at the belly line, so it is crisp
  const seams = [bellyLine, Math.asin(0.02), Math.asin(0.14)].flatMap(a => [a, Math.PI - a]); // seams on every paint edge, so each is crisp
  const ring = [...new Set([...around, ...seams].map(a => +a.toFixed(6)))].sort((a, b) => a - b);
  P.push(bodyPatch(prof, L, ts, ring, 0, (t, sa) => sa < -0.42 ? belly : lvy.stripe && sa > 0.02 && sa < 0.14 && t > tn ? lvy.stripe : body));
  if (variant !== 'hump') for (const sd of [1, -1]) for (const [t0, t1, a0, a1] of [[0.56, 0.8, 1.05, 1.42], [0.66, 0.9, 0.22, 0.98]]) { // front pane, side window
    const as = span(a0, a1, 6).map(a => sd > 0 ? a : Math.PI - a);
    P.push(bodyPatch(prof, L, span(t0 * tn, t1 * tn, 4), sd > 0 ? as : as.reverse(), 0.03, () => glass));
  }
  if (variant === 'hump') add(new THREE.SphereGeometry(1, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2).scale(r * 0.66, r * 0.62, 0.17 * L).translate(0, r * 0.62, -0.3 * L), white);

  // wings with flap-track fairings, a fairing where they meet the body, and winglets
  const wy = prop ? 0.88 * r : -0.45 * r, cr = (prop ? 0.11 : 0.2) * L, ct = cr * (prop ? 0.6 : 0.28), sw = prop ? 0.04 * s : 0.5 * s, wz = prop ? -0.08 * L : -0.13 * L, dih = prop ? 0.01 : 0.085;
  const wingAt = f => [wy + f * s * dih, wz + sw * f, cr + (ct - cr) * f]; // height, leading edge, chord at a fraction of the span
  if (!prop) add(new THREE.SphereGeometry(1, 16, 10).scale(r * 0.92, r * 0.42, cr * 0.72).translate(0, -r * 0.62, wz + cr * 0.45), belly);
  for (const sd of [1, -1]) {
    add(surface(sd, s, cr, ct, sw, prop ? 0.14 : 0.12, dih).translate(0, wy, wz), grey);
    if (!prop) for (const f of wide ? [0.2, 0.36, 0.52, 0.68] : [0.24, 0.44, 0.64]) {
      const [y, z, c] = wingAt(f), k = wide ? 1.4 : 1;
      add(new THREE.SphereGeometry(1, 6, 4).scale(0.22 * k, 0.32 * k, 1.5 * k).translate(sd * f * s, y - 0.22 * k, z + c * 0.92), grey);
    }
    if (kind !== 'quad' && !prop) { const h = wide ? 3 : 2.4; add(surface(sd, h, ct, ct * 0.35, ct * 0.55, 0.08).rotateZ(sd * (Math.PI / 2 - 0.3)).translate(sd * s, wy + s * dih, wz + sw), lv[1]); }

    // engines on pylons: silver lip, painted cowl, fan and spinner, grey core and exhaust cone
    for (const f of kind === 'quad' ? [0.28, 0.5] : prop ? [0.34] : [wide ? 0.31 : 0.33]) {
      const [y, z] = wingAt(f), ex = sd * f * s;
      if (prop) {
        const ey = y - 0.35, ez = z - 1.6;
        add(lathe([[0.05, 0], [0.35, 0.15], [0.5, 0.5], [0.56, 1.2], [0.5, 3.2], [0.3, 4], [0.08, 4.4]], 1, 1).translate(ex, ey, ez), lv[2]);
        add(new THREE.ConeGeometry(0.3, 0.8, 12).rotateX(-Math.PI / 2).translate(ex, ey, ez - 0.35), grey);
        for (let b = 0; b < 6; b++) add(new THREE.BoxGeometry(0.2, 1.7, 0.05).rotateY(0.55).translate(0, 1.0, 0).rotateZ(b * Math.PI / 3 + 0.3).translate(ex, ey, ez - 0.2), dark);
        continue;
      }
      const re = wide ? 1.55 : 1.0, le = wide ? 6.2 : 4.3, ey = y - re * 1.12, ez = z - le * 0.55;
      const part = (pts, c) => add(lathe(pts, re, le).translate(ex, ey, ez), c);
      part([[0.8, 0.07], [0.83, 0.012], [0.9, 0], [0.96, 0.03]], '#d9dde2');
      part([[0.96, 0.03], [1, 0.13], [0.99, 0.4], [0.9, 0.6], [0.8, 0.68]], lv[2]);
      part([[0.76, 0.3], [0.8, 0.07]], '#5a5f67');
      part([[0.8, 0.68], [0.66, 0.7], [0.6, 0.84], [0.47, 0.97]], '#a7adb4');
      part([[0.42, 0.97], [0.22, 1.07], [0.01, 1.15]], '#53585f');
      add(new THREE.CircleGeometry(re * 0.77, 20).rotateY(Math.PI).translate(ex, ey, ez + 0.3 * le), '#2b2f35');
      add(new THREE.ConeGeometry(re * 0.24, re * 0.45, 14).rotateX(-Math.PI / 2).translate(ex, ey, ez + 0.3 * le - re * 0.22), '#cfd3d8');
      const top = ey + re * 0.85, ph = y - top + 0.4;
      add(new THREE.BoxGeometry(re * 0.2, ph, le * 0.85).translate(ex, top + ph / 2 - 0.2, ez + le * 0.6), '#d9dce0');
    }
  }

  // fin and tailplane
  const hf = (wide ? 0.17 : 0.2) * L, fz = 0.31 * L, fc = 0.18 * L;
  add(surface(1, hf, fc, fc * 0.42, hf * 0.75, 0.1).rotateZ(Math.PI / 2).translate(0, 0.55 * ry, fz), lv[1]);
  const hs = (prop ? 0.13 : 0.17) * L, hz = prop ? fz + hf * 0.75 : 0.39 * L, hc = 0.1 * L, hy = prop ? 0.55 * ry + hf : 0.35 * r;
  for (const sd of [1, -1]) add(surface(sd, hs, hc, hc * 0.4, hs * 0.5, 0.09, prop ? 0 : 0.07).translate(0, hy, hz), prop ? lv[1] : grey);

  // doors and cabin windows (the windows glow after dark)
  const doors = wide ? [0.14, 0.32, 0.5, 0.68] : prop ? [0.18, 0.66] : [0.155, 0.655];
  for (const sd of [1, -1]) {
    for (const t of doors) add(new THREE.PlaneGeometry(0.85, 1.85).rotateY(sd * Math.PI / 2).translate(sd * (r * 0.997 + 0.03), ry * 0.06, -L / 2 + t * L), '#ccd1d7');
    for (const sa of variant === 'tall' ? [0.04, 0.6] : [0.28]) for (let z = -L / 2 + (tn + 0.06) * L; z < -L / 2 + (tt - 0.01) * L; z += 0.53) {
      if (doors.some(t => Math.abs(-L / 2 + t * L - z) < 0.9)) continue;
      W.push(new THREE.PlaneGeometry(wide ? 0.32 : 0.27, wide ? 0.42 : 0.36).rotateY(sd * Math.PI / 2).translate(sd * (r * Math.sqrt(1 - sa * sa) + 0.025), ry * sa, z));
    }
  }

  // landing gear (put away in flight): nose leg, and main legs under the wings; bogies on the big jets
  const gy = -ry - (wide ? 2.1 : prop ? 0.95 : 1.55), tire = '#24272c', hub = '#b9bec5', strut = '#9da3ab';
  const wheel = (x, y, z, wr, w) => { G.push(paint(new THREE.CylinderGeometry(wr, wr, w, 14).rotateZ(Math.PI / 2).translate(x, y, z), tire), paint(new THREE.CylinderGeometry(wr * 0.55, wr * 0.55, w + 0.04, 10).rotateZ(Math.PI / 2).translate(x, y, z), hub)); };
  const leg = (x, y0, y1, z, w) => G.push(paint(new THREE.CylinderGeometry(w, w, y0 - y1, 8).translate(x, (y0 + y1) / 2, z), strut));
  const nz = -L / 2 + (prop ? 0.1 : 0.13) * L, nwr = wide ? 0.6 : prop ? 0.3 : 0.38, nw = nwr * 0.65;
  leg(0, -ry * 0.8, gy + nwr, nz, wide ? 0.16 : 0.1);
  for (const sd of [1, -1]) wheel(sd * (nw / 2 + 0.08), gy + nwr, nz, nwr, nw);
  const mz = wz + cr * 0.6, mwr = wide ? 0.66 : prop ? 0.42 : 0.57, mw = mwr * 0.65, gx = (prop ? 1.5 : 1.9) * r;
  for (const sd of [1, -1]) {
    const x = sd * gx, ax = gy + mwr, topY = prop ? -ry * 0.6 : wy + gx * dih;
    if (prop) add(new THREE.SphereGeometry(1, 12, 8).scale(0.6, 0.55, 2.6).translate(sd * r * 0.92, -ry * 0.62, mz), belly);
    leg(x, topY, ax, mz, wide ? 0.2 : 0.13);
    if (wide) {
      G.push(paint(new THREE.BoxGeometry(0.28, 0.28, 2.3).translate(x, ax, mz), strut));
      for (const dz of [-0.85, 0.85]) for (const dx of [-1, 1]) wheel(x + dx * (mw / 2 + 0.1), ax, mz + dz, mwr, mw);
      if (kind === 'quad') { leg(sd * 0.55 * r, -ry * 0.8, ax, mz + 2.6, 0.2); for (const dx of [-1, 1]) wheel(sd * 0.55 * r + dx * (mw / 2 + 0.1), ax, mz + 2.6, mwr, mw); }
    } else for (const dx of [-1, 1]) wheel(x + dx * (mw / 2 + 0.07), ax, mz, mwr, mw);
  }
  const lights = [[0, gy + nwr * 2.6, nz - 0.2], ...[1, -1].map(sd => [sd * r * 1.25, wy + r * 1.25 * dih - 0.05, wz + 0.25])]; // landing and taxi lights

  // the airline's name on both sides, in plain type, leaning with the hull
  let title = null;
  if (AIRLINES[ac]) {
    const a = Math.asin(0.55), w = L * (wide ? 0.28 : 0.32), h = w / 8, zc = -L / 2 + (variant === 'hump' ? 0.45 : 0.3) * L, T = [];
    for (const sd of [1, -1]) T.push(new THREE.PlaneGeometry(w, h).rotateY(sd * Math.PI / 2).rotateZ(sd * a).translate(sd * (r + 0.05) * Math.cos(a), (ry + 0.05) * Math.sin(a), zc));
    title = { geo: mergeGeometries(T), mat: titleMat(ac, lvy.title || lv[1]) };
  }
  const geo = mergeGeometries(P);
  const m = { title, geo, gear: mergeGeometries(G), cabin: mergeGeometries(W), lights, L, lift: -gy + 0.02,
    tip: [s, wy + s * dih, wz + sw + ct * 0.5], fin: [0, 0.55 * ry + hf, fz + hf * 0.75 + fc * 0.21] };
  models.set(key, m);
  return m;
}

/* ---------- live planes ---------- */
const planes = new Map();
const tagsEl = $('tags');
let selected = null, following = false, lastData = 0, failures = 0, firstData = true;
const beaconGeo = new THREE.SphereGeometry(0.4, 6, 4), beaconMat = new THREE.MeshBasicMaterial({ color: '#ff2d2d', fog: false });
const navGeo = new THREE.SphereGeometry(0.25, 6, 4), bright = c => new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(3), fog: false });
const navRed = bright('#ff2a2a'), navGreen = bright('#2aff5a'), navWhite = bright('#ffffff');
const ring = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ff6a2b', transparent: true, opacity: 0.9, depthWrite: false }));
ring.renderOrder = -10; ring.visible = false; scene.add(ring);
const dropLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 1, 0)]), new THREE.LineDashedMaterial({ color: '#ff6a2b', dashSize: 0.05, gapSize: 0.04 }));
dropLine.computeLineDistances(); dropLine.visible = false; scene.add(dropLine);

const aglOf = a => a.alt === 'ground' ? 0 : a.alt == null ? null : Math.max(0, (a.alt + (weather.qnh - 1013.25) * 27.3 - ELEV_FT) * FT);

function ingest(j, recv) {
  const lag = clamp(recv - (j.now || recv), 0, 10000);
  const seenHex = new Set();
  for (const a of j.ac || []) {
    if (a.c && a.c[0] === 'C') continue;             // ground vehicles and obstacles
    if (!a.t && !a.r) continue;                      // no type or registration: test beacons like "TWR", not aircraft
    const [x, z] = xz(a.lat, a.lon), dist = Math.hypot(x, z);
    let agl = aglOf(a);
    if (agl == null || dist > 60000 || agl > 7000) continue;
    const gs = (a.gs || 0) * KT;
    const ground = a.alt === 'ground' || (agl < 25 && gs < 41);
    if (ground) agl = 0;
    const fix = { t: recv - lag - (a.seen || 0) * 1000, x, z, agl, gs, trk: (a.trk ?? a.hdg ?? 0) * D2R, hdg: a.hdg != null ? a.hdg * D2R : null, vr: (a.vr || 0) * FT / 60, ground, alt: a.alt };
    let p = planes.get(a.h);
    if (!p) { p = makePlane(a, fix); planes.set(a.h, p); }
    else if (fix.t <= p.fix.t) { p.seen = recv; seenHex.add(a.h); continue; } // an older position than we have (the feeds disagree): ignore it, or the plane jumps back
    if (!ground) p.lastAir = recv;
    fix.app = approach(fix, recv - p.lastAir < 120000);
    if (p.fix && p.fix !== fix) { // note the moments we watch happen: pushback, take-off, touchdown
      const o = p.fix;
      if (o.ground && !fix.ground) p.tookOff = fix.t;
      else if (!o.ground && fix.ground) p.landed = fix.t;
      else if (o.ground && fix.ground && o.gs < 1 && fix.gs >= 1.5 && !p.pushed) p.pushed = fix.t;
      if (fix.ground && fix.gs < 1 && !(o.ground && o.gs < 1)) p.parkedAt = fix.t;
    }
    p.fix = fix; p.seen = recv; p.a = a; seenHex.add(a.h);
  }
  for (const [h, p] of planes) if (recv - p.seen > 45000) removePlane(h, p);
  layoutBridges();
  lastData = recv;
  $('count').textContent = planes.size;
  if (selected) showSheet(selected);
  if (!$('list').hidden && $('list').classList.contains('open')) renderList();
}

function makePlane(a, fix) {
  const code = (a.f || '').slice(0, 3).toUpperCase();
  const ac = /^[A-Z]{3}\d/.test(a.f || '') ? code : '';
  const m = planeModel(a.t, ac), len = (TYPES[a.t] || [0, a.c === 'A1' ? 10 : a.c === 'A2' ? 20 : 38])[1];
  const mesh = new THREE.Mesh(m.geo, planeMat); mesh.castShadow = true;
  const gear = new THREE.Mesh(m.gear, planeMat); gear.castShadow = true;
  for (const l of m.lights) { const s = new THREE.Mesh(navGeo, navWhite); s.position.set(...l); gear.add(s); }
  mesh.add(gear, new THREE.Mesh(m.cabin, cabinMat));
  if (m.title) mesh.add(new THREE.Mesh(m.title.geo, m.title.mat));
  for (const [mat, x] of [[navRed, -1], [navGreen, 1]]) { const l = new THREE.Mesh(navGeo, mat); l.position.set(m.tip[0] * x, m.tip[1], m.tip[2]); mesh.add(l); } // wingtip lights
  const strobe = new THREE.Mesh(navGeo, navWhite); strobe.position.set(...m.fin); strobe.scale.setScalar(1.3); mesh.add(strobe);
  const beacon = new THREE.Mesh(beaconGeo, beaconMat); beacon.position.set(0, 2.2 * (m.L / 37.6), 0);
  const body = new THREE.Group(); body.add(mesh, beacon); body.rotation.order = 'YXZ';
  scene.add(body);
  const tag = document.createElement('button'); tag.className = 'tag'; tag.type = 'button';
  tag.addEventListener('click', e => { e.stopPropagation(); select(a.h); });
  tagsEl.appendChild(tag);
  const yaw = fix.ground && fix.gs < 1 && fix.hdg != null ? fix.hdg : fix.trk;
  return { hex: a.h, body, mesh, beacon, gear, strobe, tag, airline: ac, model: m, scale: len / m.L, born: Date.now(), x: fix.x, z: fix.z, agl: fix.agl, yaw, turn: 0, pitch: 0, lastAir: 0, tagText: '' };
}
function removePlane(h, p) {
  scene.remove(p.body); p.tag.remove(); planes.delete(h);
  if (selected === h) closeSheet();
}

function phase(p) {
  const f = p.fix, kn = f.gs / KT;
  if (p.sim) return p.sim[3] === 0 ? [p.sim[4] < 120 ? 'Landing' : 'Arriving', '#2f6fdb'] : p.sim[3] === 1 ? ['Landing roll', '#ff6a2b'] : ['Taxiing', '#d99a12'];
  if (f.ground) {
    if (kn < 3) return ['Parked', '#8a8f98'];
    if (kn < 40) return ['Taxiing', '#d99a12'];
    return Date.now() - p.lastAir < 120000 ? ['Landing roll', '#ff6a2b'] : ['Taking off', '#ff6a2b'];
  }
  const d = Math.hypot(p.x, p.z), closing = -(Math.sin(f.trk) * p.x - Math.cos(f.trk) * p.z) > 0;
  if (f.vr < -1.5 && closing) return [d < 9000 && f.agl < 700 ? 'Landing' : 'Arriving', '#2f6fdb'];
  if (f.vr > 1.5 && !closing) return ['Departing', '#18a957'];
  return ['Flying nearby', '#7b61c9'];
}

/* ---------- landing model ----------
   Receivers near DEL lose planes low on final, so a plane lined up with a runway is flown down
   to touchdown and braked along the runway from its last fix instead of freezing in mid-air. */
const TD = 350, DECEL = 1.7, VTAXI = 9;  // touchdown metres past threshold, braking m/s², rollout exit speed
function approach(f, justLanded) { // also catches a landing roll that the ground receivers report late
  if (f.ground ? !justLanded || f.gs < 15 : f.agl > 1000 || f.vr > 1) return null;
  let best = null;
  for (const r of ENDS) {
    const dx = f.x - r.x, dz = f.z - r.z, s = dx * r.ux + dz * r.uz, c = -dx * r.uz + dz * r.ux;
    if (s < -25000 || s > r.far - 300 || Math.abs(angDiff(f.trk, r.hdg)) > 0.45) continue;
    if (Math.abs(c) > (f.ground ? 60 : 150 + Math.max(-s, 0) * 0.08) || f.agl > 120 + Math.max(TD - s, 0) * 0.11) continue;
    if (!best || Math.abs(c) < Math.abs(best.c)) best = { r, s, c };
  }
  return best;
}
// -> [x, z, agl, 0 airborne | 1 braking | 2 rolled out, seconds to touchdown]
function landing(f, age) {
  const { r, s: s0, c: c0 } = f.app, v = f.ground ? f.gs : Math.max(f.gs, 55), s1 = Math.max(s0, TD), tAir = (s1 - s0) / v;
  let s, agl, st, gs = v;
  if (age < tAir) { s = s0 + v * age; agl = f.agl * (s1 - s) / (s1 - s0); st = 0; }
  else {
    const t = age - tAir, tb = (v - VTAXI) / DECEL, u = Math.min(t, tb);
    s = Math.min(s1 + v * u - DECEL * u * u / 2 + VTAXI * Math.max(0, t - tb), r.far - 150); agl = 0; st = t < tb ? 1 : 2; gs = v - DECEL * u;
  }
  const c = c0 * clamp((s1 - s) / (s1 - s0 || 1), 0, 1);
  return [r.x + r.ux * s - r.uz * c, r.z + r.uz * s + r.ux * c, agl, st, tAir - age, gs];
}
// what to show: simulated values while a landing is being flown, the last fix otherwise
function shown(p) {
  const f = p.fix, s = p.sim;
  if (s) return { ground: s[3] > 0, alt: p.agl / FT + ELEV_FT, gs: s[5], vr: s[3] ? 0 : f.vr };
  return { ground: f.ground, alt: f.alt, gs: f.gs, vr: f.vr };
}

function airlineName(p) { return (AIRLINES[p.airline] || [''])[0]; }
function typeName(t) { return TYPES[t] ? TYPES[t][0] : t || 'Unknown type'; }
function callsign(a) { return a.f || a.r || a.h.toUpperCase(); }

const last = { t: performance.now() };
function animatePlanes(dt, camDist) {
  const T = Date.now(), kh = 1 - Math.exp(-dt / 0.5);
  const blink = (T % 1300) < 130;
  for (const p of planes.values()) {
    const f = p.fix, age = clamp((T - f.t) / 1000, 0, f.app ? 240 : f.ground ? 5 : 20);
    const moving = f.gs > (f.ground ? 1 : 0);
    let px = f.x + (moving ? Math.sin(f.trk) * f.gs * age : 0), pz = f.z - (moving ? Math.cos(f.trk) * f.gs * age : 0);
    let pa = f.ground ? 0 : Math.max(0, f.agl + f.vr * age);
    p.sim = f.app && landing(f, age);
    if (p.sim) [px, pz, pa] = p.sim;
    // a new fix (or the landing model taking over) moves the target: keep the plane where it is and fold the difference
    // into an offset that drains away smoothly, never faster than the plane itself moves, so it never twitches or slides backwards
    if (f !== p.lastFix || !!p.sim !== p.lastSim) {
      const v = p.v || [0, 0, 0]; // carry this frame's motion through the switch
      p.lastFix = f; p.lastSim = !!p.sim;
      p.off = Math.hypot(px - p.x, pz - p.z) > 2500 ? [0, 0, 0] : [p.x + v[0] * dt - px, p.z + v[1] * dt - pz, p.agl + v[2] * dt - pa];
    } else if (p.tgt) p.v = [(px - p.tgt[0]) / dt, (pz - p.tgt[1]) / dt, (pa - p.tgt[2]) / dt];
    p.tgt = [px, pz, pa];
    const o = p.off, drain = 1 - Math.exp(-dt / 1.6), lim = Math.max(f.gs * 0.5, 6) * dt, h = Math.hypot(o[0], o[1]) * drain;
    const cut = h > lim ? lim / h : 1;
    o[0] -= o[0] * drain * cut; o[1] -= o[1] * drain * cut; o[2] -= o[2] * drain;
    p.x = px + o[0]; p.z = pz + o[1]; p.agl = Math.max(0, pa + o[2]);
    const want = p.sim ? f.app.r.hdg : moving && (!f.ground || f.gs > 3) ? f.trk : f.hdg ?? p.yaw, d = angDiff(want, p.yaw) * kh;
    p.yaw += d; p.turn += (d / Math.max(dt, 1e-3) - p.turn) * kh;
    const onGround = f.ground || (p.sim && p.sim[3] > 0);
    const pitchWant = onGround ? 0 : p.sim ? (pa < 15 ? 0.07 : 0.02) : clamp(Math.atan2(f.vr, Math.max(f.gs, 40)) * 0.8 + (pa < 60 && f.vr < 0 ? 0.05 : 0), -0.2, 0.25);
    p.pitch += (pitchWant - p.pitch) * kh;
    const boost = onGround ? clamp(camDist / 2600, 1, 2.2) : clamp(camDist / 1100, 1, 6);
    const sc = p.scale * boost;
    p.mesh.scale.setScalar(sc); p.beacon.scale.setScalar(sc * (1 + nightK)); p.beacon.position.y = 2.2 * p.model.L / 37.6 * sc; p.beacon.visible = blink;
    p.strobe.visible = (T % 1100) > 1000; // white strobe
    p.gear.visible = onGround || !!p.sim || p.agl < 300 || (f.vr < -1 && p.agl < 1100); // wheels down near the ground and on approach
    for (const l of p.gear.children) l.visible = !onGround || f.gs > 2; // landing and taxi lights on once it moves
    p.body.position.set(p.x, p.agl + p.model.lift * sc, p.z);
    p.body.rotation.set(p.pitch, -p.yaw, onGround ? 0 : clamp(-p.turn * 8, -0.45, 0.45));
  }
}

/* ---------- labels ---------- */
const signs = [];
let labelsOn = true;
const v3 = new THREE.Vector3();
function project(x, y, z) {
  v3.set(x, y, z).project(camera);
  return v3.z < 1 && Math.abs(v3.x) < 1.15 && Math.abs(v3.y) < 1.15 ? [(v3.x + 1) / 2 * innerWidth, (1 - v3.y) / 2 * innerHeight] : null;
}
function updateTags(camDist) {
  const showParked = camDist < 3800;
  for (const p of planes.values()) {
    const f = p.fix, [ph, col] = phase(p), isSel = p.hex === selected;
    const show = isSel || !f.ground || f.gs > 1 || showParked;
    const s = show && project(p.body.position.x, p.body.position.y + 12 * p.mesh.scale.x, p.body.position.z);
    if (!s) { if (p.tag.style.display !== 'none') p.tag.style.display = 'none'; continue; }
    const sh = shown(p), alt = sh.ground ? '' : fmt(sh.alt) + ' ft';
    const text = `<i style="--c:${col}"></i>${esc(callsign(p.a))}${alt ? `<small>${alt}</small>` : ''}`;
    if (text !== p.tagText) { p.tag.innerHTML = text; p.tagText = text; p.tag.setAttribute('aria-label', `${callsign(p.a)}, ${ph}`); }
    p.tag.classList.toggle('sel', isSel);
    p.tag.style.display = '';
    p.tag.style.transform = `translate(${s[0].toFixed(1)}px,${s[1].toFixed(1)}px) translate(-50%,-100%)`;
    p.tag.style.zIndex = isSel ? 3 : f.ground ? 1 : 2;
  }
  for (const sg of signs) { // taxiway names, like the yellow-on-black signs beside them
    if (!sg.el) { sg.el = document.createElement('div'); sg.el.className = 'twy'; sg.el.textContent = sg.ref; tagsEl.appendChild(sg.el); }
    const s = labelsOn && camDist < 2800 && camDist > 120 && project(sg.x, 2, sg.z);
    sg.el.style.display = s ? '' : 'none';
    if (s) sg.el.style.transform = `translate(${s[0].toFixed(1)}px,${s[1].toFixed(1)}px) translate(-50%,-50%)`;
  }
  for (const pl of places) {
    if (!pl.el) { pl.el = document.createElement('div'); pl.el.className = 'place'; pl.el.textContent = pl.name; tagsEl.appendChild(pl.el); }
    const s = labelsOn && camDist < 9000 && camDist > 250 && project(pl.x, 40, pl.z);
    pl.el.style.display = s ? '' : 'none';
    if (s) pl.el.style.transform = `translate(${s[0].toFixed(1)}px,${s[1].toFixed(1)}px) translate(-50%,-50%)`;
  }
}

/* ---------- selection, sheet, list ---------- */
function select(hex, follow) {
  if (!planes.has(hex)) return;
  selected = hex; showSheet(hex);
  if (follow) setFollow(true);
  else if (!following) { const p = planes.get(hex); flyTo([p.x, p.z], p.fix.ground ? 420 : 1400, 0.95, null, 1200); }
}
function showSheet(hex) {
  const p = planes.get(hex); if (!p) return;
  const a = p.a, sh = shown(p), [ph, col] = phase(p);
  $('callsign').textContent = callsign(a);
  $('airline').textContent = [airlineName(p), typeName(a.t)].filter(Boolean).join(' · ');
  $('phase').style.setProperty('--c', col); $('phase').querySelector('span').textContent = ph;
  const facts = [
    ['Altitude', sh.ground ? 'On ground' : fmt(sh.alt) + ' ft'], ['Speed', fmt(sh.gs / KT) + ' kn'], [`From ${AP.iata}`, (Math.hypot(p.x, p.z) / 1000).toFixed(1) + ' km'],
    ['Heading', fmt(((p.yaw / D2R) % 360 + 360) % 360) + '°'], ['Climb', sh.ground ? '—' : (sh.vr > 0 ? '+' : '') + fmt(sh.vr / FT * 60) + ' ft/min'], ['Reg', a.r || '—'],
  ];
  const hm = t => new Date(t).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
  if (p.pushed) facts.push(['Pushed back', hm(p.pushed)]);
  if (p.tookOff) facts.push(['Took off', hm(p.tookOff)]);
  if (p.landed) facts.push(['Landed', hm(p.landed)]);
  if (sh.ground && sh.gs < 1 && p.parkedAt > p.born + 5000) facts.push(['Parked since', hm(p.parkedAt)]); // only if we saw it arrive
  if (!sh.ground && ph !== 'Departing' && sh.gs > 30) { // inbound: a rough arrival time at its current speed, plus the approach
    const mins = Math.hypot(p.x, p.z) / sh.gs / 60 + (p.sim ? 0 : 3);
    if (mins < 60 && /Arriving|Landing/.test(ph)) facts.push(['Lands about', hm(Date.now() + mins * 60000)]);
  }
  $('facts').innerHTML = facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('') + `<div class="route"><dt>Route</dt><dd id="route">${esc(typeof routes.get((p.a.f || '').trim()) === 'string' ? routes.get((p.a.f || '').trim()) : '…')}</dd></div>`;
  routeFor(p);

  $('track').href = `https://globe.adsb.fi/?icao=${encodeURIComponent(a.h)}`;
  $('sheet').classList.add('open');
}
const routes = new Map(); // callsign -> text, looked up once
async function routeFor(p) {
  const cs = (p.a.f || '').trim(), set = t => { if (selected === p.hex && $('route')) $('route').textContent = t; };
  if (!cs || SAMPLE) return set('—');
  if (!routes.has(cs)) routes.set(cs, fetch(`/api/route?cs=${encodeURIComponent(cs)}&lat=${p.a.lat}&lon=${p.a.lon}`).then(r => r.json()).then(j =>
    j.airports?.length >= 2 ? j.airports.map(a => `${a.city || a.name} (${a.iata})`).join(' → ') : 'Not known').catch(() => 'Not known'));
  const t = await routes.get(cs); routes.set(cs, t); set(t);
}
function closeSheet() { selected = null; setFollow(false); $('sheet').classList.remove('open'); ring.visible = dropLine.visible = false; }
function setFollow(on) {
  following = on && !!selected;
  $('follow').classList.toggle('on', following); $('follow').textContent = following ? 'Following · tap to stop' : 'Follow this plane';
  controls.enablePan = !following;
  controls.touches.ONE = following ? THREE.TOUCH.ROTATE : THREE.TOUCH.PAN;
  controls.mouseButtons.LEFT = following ? THREE.MOUSE.ROTATE : THREE.MOUSE.PAN;
  if (following) { const p = planes.get(selected); const d = camera.position.distanceTo(controls.target); flyTo([p.x, p.z], clamp(d, 160, p.fix.ground ? 380 : innerWidth < 640 ? 520 : 750), null, null, 900); }
}
$('close').onclick = closeSheet;
$('follow').onclick = () => setFollow(!following);

const ORDER = ['Landing', 'Arriving', 'Landing roll', 'Taking off', 'Departing', 'Taxiing', 'Parked', 'Flying nearby'];
function renderList() {
  const groups = new Map(ORDER.map(k => [k, []]));
  for (const p of planes.values()) groups.get(phase(p)[0]).push(p);
  let html = '';
  for (const [k, list] of groups) {
    if (!list.length) continue;
    list.sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z));
    html += `<h3>${k} · ${list.length}</h3>` + list.map(p => {
      const f = p.fix, col = phase(p)[1];
      const right = f.ground ? (f.gs > 1 ? fmt(f.gs / KT) + ' kn' : '') : fmt(f.alt) + ' ft';
      return `<button type="button" data-h="${esc(p.hex)}"><i style="--c:${col}"></i><b>${esc(callsign(p.a))}</b><em>${right}</em><span>${esc([airlineName(p), typeName(p.a.t)].filter(Boolean).join(' · '))}</span></button>`;
    }).join('');
  }
  $('rows').innerHTML = html || `<p>${lastData ? `No planes around ${AP.city} right now.` : 'Waiting for live flights…'}</p>`;
}
function toggleList(open) {
  $('list').classList.toggle('open', open); $('listBtn').setAttribute('aria-expanded', open); $('listBtn').classList.toggle('on', open);
  if (open) { renderList(); $('sheet').classList.remove('open'); }
  else if (selected) $('sheet').classList.add('open');
}
$('listBtn').onclick = () => toggleList(!$('list').classList.contains('open'));
$('listClose').onclick = () => toggleList(false);
$('rows').onclick = e => { const b = e.target.closest('button[data-h]'); if (b) { toggleList(false); select(b.dataset.h); } };

function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 3200); }

$('watch').onclick = () => {
  const ps = [...planes.values()];
  const by = name => ps.filter(p => phase(p)[0] === name).sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z));
  const fin = ps.filter(p => p.sim && p.sim[3] === 0).sort((a, b) => (a.sim[4] < 20) - (b.sim[4] < 20) || a.sim[4] - b.sim[4]);
  const pick = fin[0] || by('Landing roll')[0] || by('Arriving').find(p => p.fix.agl < 2500) || by('Arriving')[0];
  if (pick) { toggleList(false); select(pick.hex, true); toast(pick.sim && pick.sim[3] === 0 ? `Following ${callsign(pick.a)} to runway ${pick.fix.app.r.name}, touchdown in about ${Math.max(5, Math.round(pick.sim[4] / 5) * 5)}s` : `Following ${callsign(pick.a)} in to land`); return; }
  const alt = by('Taking off')[0] || by('Taxiing')[0] || by('Departing')[0];
  if (alt) { toggleList(false); select(alt.hex, true); toast(`No arrivals right now. Following ${callsign(alt.a)}, ${phase(alt)[0].toLowerCase()}`); return; }
  toast(lastData ? 'Nothing is moving right now. Try again in a minute.' : 'Waiting for live flights…');
};

/* ---------- camera moves ---------- */
const VIEWS = { all: [[0, 120], 7800, 0.86, 0], t3: [[-860, 140], 1500, 0.95, 0.35], t1: [[2330, -1110], 1250, 0.95, -0.3] };
let tween = null;
function flyTo(t, dist, polar, az, ms) {
  const sph = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
  tween = { t0: performance.now(), ms, from: { x: controls.target.x, y: controls.target.y, z: controls.target.z, r: sph.radius, p: sph.phi, a: sph.theta },
    to: { x: t[0], z: t[1], r: dist, p: polar ?? sph.phi, a: az == null ? sph.theta : sph.theta + angDiff(az, sph.theta) } };
}
function stepTween(T) {
  if (!tween) return;
  let u = clamp((T - tween.t0) / tween.ms, 0, 1); u = u < 0.5 ? 4 * u ** 3 : 1 - (-2 * u + 2) ** 3 / 2;
  const f = tween.from, t = tween.to, L = (a, b) => a + (b - a) * u;
  let tx = L(f.x, t.x), tz = L(f.z, t.z), ty = L(f.y, 0);
  if (following && selected && planes.has(selected)) { const p = planes.get(selected); tx = L(f.x, p.x); tz = L(f.z, p.z); ty = L(f.y, p.body.position.y); }
  controls.target.set(tx, ty, tz);
  camera.position.setFromSpherical(new THREE.Spherical(L(f.r, t.r), L(f.p, t.p), L(f.a, t.a))).add(controls.target);
  camera.lookAt(controls.target);
  if (u >= 1) tween = null;
}
for (const b of document.querySelectorAll('[data-view]')) b.onclick = () => { setFollow(false); const v = VIEWS[b.dataset.view]; flyTo(v[0], v[1], v[2], v[3], 1400); };
controls.addEventListener('start', () => { tween = null; });

// tap a plane in the 3D view
let down = null;
renderer.domElement.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
renderer.domElement.addEventListener('pointerup', e => {
  if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return;
  let best = null, bd = 34;
  for (const p of planes.values()) { const s = project(p.body.position.x, p.body.position.y, p.body.position.z); if (s) { const d = Math.hypot(s[0] - e.clientX, s[1] - e.clientY); if (d < bd) { bd = d; best = p; } } }
  if (best) select(best.hex);
});

/* ---------- data feeds ---------- */
function setStatus(cls, text) { const s = $('status'); s.className = cls; $('statusText').textContent = text; }
async function poll() {
  let wait = 4000;
  if (!document.hidden) {
    try {
      const url = SAMPLE || `${API}&b=${Math.floor(Date.now() / 2000)}`;
      const r = await fetch(url);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      ingest(j, Date.now()); failures = 0;
      if (firstData) { firstData = false; if (!planes.size) toast(`No planes around ${AP.city} right now`); }
    } catch (e) {
      failures++; wait = Math.min(30000, 4000 * 2 ** failures);
      console.warn('flights', e);
    }
  }
  if (!(SAMPLE && lastData)) setTimeout(poll, wait);
}
function statusTick() {
  if (selected && $('sheet').classList.contains('open')) showSheet(selected);
  if (failures && (!lastData || Date.now() - lastData > 20000)) setStatus('down', 'Live flights unavailable, retrying');
  else if (!lastData) setStatus('', 'Connecting to live flights…');
  else { const s = Math.round((Date.now() - lastData) / 1000); setStatus('live', `${planes.size} planes nearby · ${SAMPLE ? 'sample data' : s < 3 ? 'live' : `updated ${s}s ago`}`); }
  $('ops').textContent = lastData ? opsText() : ''; // two lines: runways, then counts
}
function opsText() { // which runways are in use, from the planes on them right now
  const land = {}, dep = {}; let moving = 0, parked = 0;
  for (const p of planes.values()) {
    const f = p.fix, ph = phase(p)[0];
    if (ph === 'Parked') parked++; else if (Math.hypot(p.x, p.z) < 12000) moving++;
    if (f.app) land[f.app.r.name] = (land[f.app.r.name] || 0) + 1;
    else if ((ph === 'Taking off' || ph === 'Departing') && p.agl < 900) for (const r of ENDS) {
      const dx = p.x - r.x, dz = p.z - r.z, s = dx * r.ux + dz * r.uz, c = -dx * r.uz + dz * r.ux;
      if (Math.abs(angDiff(f.trk, r.hdg)) < 0.3 && Math.abs(c) < 400 && s > -300 && s < r.far + 9000) { dep[r.name] = (dep[r.name] || 0) + 1; break; }
    }
  }
  const top = o => Object.keys(o).sort((a, b) => o[b] - o[a]).slice(0, 2).join(' and ');
  const parts = [land && top(land) && `Landing on ${top(land)}`, top(dep) && `taking off from ${top(dep)}`].filter(Boolean);
  const head = parts.length ? parts.join(', ') : 'No arrivals or departures right now';
  return `${head[0].toUpperCase()}${head.slice(1)}\n${moving} moving, ${parked} parked`;
}
$('labelsBtn').onclick = () => { labelsOn = !labelsOn; $('labelsBtn').setAttribute('aria-pressed', labelsOn); };
$('turnBtn').onclick = () => { controls.autoRotate = !controls.autoRotate; controls.autoRotateSpeed = 0.5; $('turnBtn').setAttribute('aria-pressed', controls.autoRotate); };
setInterval(statusTick, 1000);

const WMO = { 0: 'Clear', 1: 'Mostly clear', 2: 'Partly cloudy', 3: 'Overcast', 45: 'Fog', 48: 'Fog', 51: 'Drizzle', 53: 'Drizzle', 55: 'Drizzle', 61: 'Rain', 63: 'Rain', 65: 'Heavy rain', 80: 'Showers', 81: 'Showers', 82: 'Heavy showers', 95: 'Thunderstorm', 96: 'Thunderstorm', 99: 'Thunderstorm' };
async function weatherPoll() {
  try {
    const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${LAT}&longitude=${LON}&current=temperature_2m,visibility,pressure_msl,wind_speed_10m,wind_direction_10m,weather_code`);
    const c = (await r.json()).current;
    Object.assign(weather, { qnh: c.pressure_msl || 1013.25, vis: c.visibility ?? 10000, wind: c.wind_speed_10m || 0, windDir: c.wind_direction_10m || 0, ok: true });
    let cond = WMO[c.weather_code] || '';
    if (c.weather_code <= 3 && weather.vis < 5000) cond = weather.vis < 1500 ? 'Smog' : 'Haze';
    weather.text = `${Math.round(c.temperature_2m)}°C · ${cond}`;
    weather.sub = `Vis ${(weather.vis / 1000).toFixed(1)} km · wind ${Math.round(weather.wind)} km/h`;
    for (const g of socks) g.rotation.y = -(weather.windDir + 180) * D2R + Math.PI;
    clockTick();
  } catch (e) { console.warn('weather', e); }
  setTimeout(weatherPoll, 15 * 60000);
}
const IST = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });
function clockTick() {
  $('wx').innerHTML = `${esc(IST.format(new Date(now())))} in ${AP.city}${weather.ok ? `<small>${esc(weather.text)}</small><small>${esc(weather.sub)}</small>` : ''}`;
}
setInterval(() => { clockTick(); updateSky(); }, 30000);

/* ---------- frame loop ---------- */
let slow = 0, frames = 0, started = 0;
function frame(T) {
  requestAnimationFrame(frame);
  const dt = Math.min((T - last.t) / 1000, 0.1); last.t = T;
  stepTween(T);
  const camDist = camera.position.distanceTo(controls.target);
  animatePlanes(dt, camDist);
  if (following && selected && planes.has(selected) && !tween) {
    const p = planes.get(selected), d = v3.set(p.x, p.body.position.y, p.z).sub(controls.target); // track the plane itself, height included
    controls.target.add(d); camera.position.add(d);
  } else { controls.target.x = clamp(controls.target.x, -9000, 9000); controls.target.z = clamp(controls.target.z, -9000, 9000); } // planes can be followed past the map's edge
  if (!tween) controls.update();
  camera.near = clamp(camDist * 0.02, 1, 50); camera.far = camDist * 12 + 40000; camera.updateProjectionMatrix();
  scene.fog.near = camDist * (0.9 + weather.vis / 20000); scene.fog.far = camDist * (2.2 + weather.vis / 4000) + 4000;

  // shadows follow the view: crisp up close, wide when zoomed out
  const half = clamp(camDist * 0.75, 120, 8000), sc = sun.shadow.camera;
  sun.target.position.copy(controls.target);
  sun.position.copy(controls.target).addScaledVector(sunDir, half * 2 + 3000);
  if (sc.right !== half) { sc.left = sc.bottom = -half; sc.right = sc.top = half; sc.far = half * 4 + 7000; sc.updateProjectionMatrix(); sun.shadow.normalBias = half / 600; }

  if (selected && planes.has(selected)) {
    const p = planes.get(selected), s = p.mesh.scale.x * p.model.L * 0.62;
    ring.visible = true; ring.position.set(p.x, 0, p.z); ring.scale.setScalar(s);
    dropLine.visible = p.agl > 20; dropLine.position.set(p.x, 0, p.z); dropLine.scale.set(1, p.agl, 1);
  }
  bloom.enabled = nightK > 0.05; bloom.strength = 0.15 + 0.4 * nightK;
  if (pools) pools.material.opacity = nightK * 0.22;
  const lk = clamp(1800 / camDist, 0.4, 1.15); // lights shrink as you pull back, so the far view stays crisp
  for (const m of lightMats) m.size = m.userData.size * pixelRatio * lk;
  const cloudK = smooth(4500, 10000, camDist) * smooth(3500, 5500, camera.position.y) * 0.95; // only from high up, so they never block a low view // clouds frame the airport from far out, and clear as you zoom in
  for (const c of clouds) { c.material.opacity = cloudK; c.visible = cloudK > 0.01; c.material.color.set(nightK > 0.5 ? '#5d6478' : '#ffffff'); }
  const blur = clamp((camDist - 300) / 6000, 0, 1) * 1.5 + 0.3;
  tiltH.uniforms.h.value = blur / innerWidth; tiltV.uniforms.v.value = blur / innerHeight;
  grain.uniforms.t.value = T / 1000;
  if (useComposer) composer.render(); else renderer.render(scene, camera);
  updateTags(camDist);

  // drop the expensive bits once if the device can't keep up
  if (started && T - started > 4000 && useComposer) {
    frames++; slow += dt > 0.045 ? 1 : 0;
    if (frames > 120) { if (slow > 60) { useComposer = false; pixelRatio = Math.min(pixelRatio, 1.5); renderer.setPixelRatio(pixelRatio); resize(); } frames = slow = 0; }
  }
}

/* ---------- start ---------- */
async function loadMap() {
  const r = await fetch(`/data/${APC}.json?v=9`);
  if (!r.ok) throw new Error('map ' + r.status);
  const total = +r.headers.get('content-length') || 0, reader = r.body.getReader(), chunks = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read(); if (done) break;
    chunks.push(value); got += value.length;
    $('bar').firstElementChild.style.width = (total ? Math.min(95, got / total * 95) : Math.min(90, got / 20000)) + '%';
    $('loadText').textContent = `Loading the airport… ${(got / 1e6).toFixed(1)} MB`;
  }
  return JSON.parse(new TextDecoder().decode(await new Blob(chunks).arrayBuffer()));
}
(async () => {
  try {
    const D = await loadMap();
    $('loadText').textContent = `Building runways, terminals and ${D.buildings.length.toLocaleString('en-IN')} buildings…`;
    await new Promise(r => setTimeout(r, 30));
    buildAirport(D); addDetail(D);
    for (const [x, n, ref] of D.taxirefs || []) signs.push({ x, z: -n, ref, el: null });
    if (APC !== 'del') terminalView(D);
  } catch (e) {
    console.error(e); $('loadText').textContent = 'The airport map could not load. Refresh to try again.'; return;
  }
  updateSky(); clockTick();
  $('loader').classList.add('gone');
  camera.position.set(-6000, 24000, 16000); controls.update();
  const v = VIEWS.all; flyTo(v[0], v[1], v[2], v[3], 2600);
  requestAnimationFrame(T => { last.t = T; started = T; frame(T); });
  poll(); weatherPoll();
})();
