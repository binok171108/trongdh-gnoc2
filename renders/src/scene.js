import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';

/* =====================================================================
   Study / TV wall system — modelled from the dimensioned elevation.
   All source dimensions are in mm; the scene works in metres.
   ===================================================================== */

const CEIL = 2.960;   // 2960.0 overall height

// ---------------------------------------------------------------- utils
function rr(w, h, r) {
  // rounded rectangle shape, r = [topRight, topLeft, bottomLeft, bottomRight]
  const [a, b, c, d] = Array.isArray(r) ? r : [r, r, r, r];
  const hw = w / 2, hh = h / 2;
  const s = new THREE.Shape();
  s.moveTo(-hw + b, hh);
  s.lineTo(hw - a, hh);
  if (a) s.quadraticCurveTo(hw, hh, hw, hh - a); else s.lineTo(hw, hh);
  s.lineTo(hw, -hh + d);
  if (d) s.quadraticCurveTo(hw, -hh, hw - d, -hh); else s.lineTo(hw, -hh);
  s.lineTo(-hw + c, -hh);
  if (c) s.quadraticCurveTo(-hw, -hh, -hw, -hh + c); else s.lineTo(-hw, -hh);
  s.lineTo(-hw, hh - b);
  if (b) s.quadraticCurveTo(-hw, hh, -hw + b, hh); else s.lineTo(-hw, hh);
  return s;
}

function slabGeo(w, h, d, r, bevel) {
  const bv = Math.min(bevel, d / 2.5);
  const geo = new THREE.ExtrudeGeometry(rr(w, h, r), {
    depth: Math.max(d - 2 * bv, 1e-4),
    bevelEnabled: true, bevelSize: bv, bevelThickness: bv,
    bevelSegments: 2, curveSegments: 14, steps: 1,
  });
  geo.translate(0, 0, -d / 2 + bv);
  geo.computeVertexNormals();
  return geo;
}

const root = new THREE.Group();

/** Box from world extents. axis = extrusion direction (rounding happens in the
 *  other two axes). r = corner radii in the shape plane. */
function bx(mat, X, Y, Z, opt = {}) {
  const axis = opt.axis || 'z';
  const w = X[1] - X[0], h = Y[1] - Y[0], d = Z[1] - Z[0];
  const bevel = opt.bevel ?? 0.0035;
  let geo;
  if (axis === 'z') geo = slabGeo(w, h, d, opt.r ?? 0.004, bevel);
  else if (axis === 'y') { geo = slabGeo(w, d, h, opt.r ?? 0.004, bevel); geo.rotateX(Math.PI / 2); }
  else { geo = slabGeo(d, h, w, opt.r ?? 0.004, bevel); geo.rotateY(Math.PI / 2); }
  const m = new THREE.Mesh(geo, mat);
  m.position.set((X[0] + X[1]) / 2, (Y[0] + Y[1]) / 2, (Z[0] + Z[1]) / 2);
  (opt.parent || root).add(m);
  return m;
}

// ------------------------------------------------------------ textures
function cvs(size = 1024) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return [c, c.getContext('2d')];
}

function woodTexture() {
  const [c, g] = cvs(2048);
  g.fillStyle = '#a98a63'; g.fillRect(0, 0, 2048, 2048);
  const ph = 2048 / 8;                      // 8 planks per tile
  for (let i = 0; i < 8; i++) {
    const y = i * ph;
    const v = 0.86 + Math.random() * 0.28;
    const base = [172 * v, 141 * v, 106 * v];
    g.fillStyle = `rgb(${base.map(n => n | 0).join(',')})`;
    g.fillRect(0, y, 2048, ph);
    // grain
    for (let k = 0; k < 190; k++) {
      const gy = y + Math.random() * ph;
      const amp = 2 + Math.random() * 7;
      const alpha = 0.03 + Math.random() * 0.09;
      g.strokeStyle = Math.random() > 0.72
        ? `rgba(255,236,206,${alpha})` : `rgba(96,66,38,${alpha})`;
      g.lineWidth = 0.6 + Math.random() * 2.1;
      g.beginPath();
      g.moveTo(-20, gy);
      for (let x = 0; x <= 2100; x += 60) {
        g.lineTo(x, gy + Math.sin(x * 0.006 + k) * amp * 0.35 + Math.sin(x * 0.021 + k * 3) * amp * 0.15);
      }
      g.stroke();
    }
    // plank seam + end joints
    g.fillStyle = 'rgba(60,40,22,0.32)';
    g.fillRect(0, y, 2048, 2.5);
    const jx = (i % 2 ? 0.36 : 0.72) * 2048;
    g.fillRect(jx, y, 2.5, ph);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 16;
  return t;
}

function noiseTexture(strength = 20, size = 512) {
  const [c, g] = cvs(size);
  const img = g.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    const n = 128 + (Math.random() - 0.5) * strength * 2 +
      Math.sin(i * 0.37) * strength * 0.3;
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = n;
    img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// ----------------------------------------------------------- materials
const TEAL = 0x2a656e, TEAL_D = 0x1e4d55;
const M = {
  teal: new THREE.MeshPhysicalMaterial({
    color: TEAL, roughness: 0.30, metalness: 0.0,
    clearcoat: 0.7, clearcoatRoughness: 0.16,
  }),
  tealDark: new THREE.MeshPhysicalMaterial({
    color: TEAL_D, roughness: 0.36, clearcoat: 0.5, clearcoatRoughness: 0.22,
  }),
  white: new THREE.MeshPhysicalMaterial({
    color: 0xe4dfd6, roughness: 0.50, metalness: 0.0, clearcoat: 0.25,
    clearcoatRoughness: 0.4,
  }),
  whiteIn: new THREE.MeshStandardMaterial({ color: 0xdedad3, roughness: 0.7 }),
  graphite: new THREE.MeshPhysicalMaterial({
    color: 0x2c3135, roughness: 0.32, metalness: 0.15,
    clearcoat: 0.45, clearcoatRoughness: 0.25,
  }),
  alu: new THREE.MeshStandardMaterial({ color: 0xd5d2ca, roughness: 0.34, metalness: 0.55 }),
  black: new THREE.MeshPhysicalMaterial({ color: 0x121417, roughness: 0.22, metalness: 0.2, clearcoat: 0.6 }),
  led: new THREE.MeshBasicMaterial({ color: 0xfff2dc }),
  fabric: new THREE.MeshStandardMaterial({ color: 0xa9a091, roughness: 0.95 }),
  ceramicW: new THREE.MeshPhysicalMaterial({ color: 0xf0ece4, roughness: 0.35, clearcoat: 0.5 }),
  ceramicT: new THREE.MeshPhysicalMaterial({ color: 0x8d6a52, roughness: 0.55 }),
  leaf: new THREE.MeshStandardMaterial({ color: 0x4d6b45, roughness: 0.75, side: THREE.DoubleSide }),
  stem: new THREE.MeshStandardMaterial({ color: 0x5a6b4a, roughness: 0.8 }),
  carcass: new THREE.MeshStandardMaterial({ color: 0x6f7477, roughness: 0.62, metalness: 0.05 }),
  glassScreen: new THREE.MeshPhysicalMaterial({ color: 0x0b0e12, roughness: 0.08, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.03 }),
};

// ====================================================================
//  SHELL — floor, walls, ceiling
// ====================================================================
const wallBump = noiseTexture(14, 512); wallBump.repeat.set(8, 6);
const matWall = new THREE.MeshStandardMaterial({
  color: 0xd2ccbf, roughness: 0.95, bumpMap: wallBump, bumpScale: 0.14,
});
const matCeil = new THREE.MeshStandardMaterial({ color: 0xece9e3, roughness: 0.98 });

const wood = woodTexture(); wood.repeat.set(3.0, 5.2);
const woodBump = noiseTexture(26, 512); woodBump.repeat.set(30, 26);
const matFloor = new THREE.MeshPhysicalMaterial({
  map: wood, roughness: 0.26, metalness: 0.0,
  clearcoat: 0.55, clearcoatRoughness: 0.24,
  bumpMap: woodBump, bumpScale: 0.05,
});

const floor = new THREE.Mesh(new THREE.PlaneGeometry(16, 14), matFloor);
floor.rotation.x = -Math.PI / 2; floor.position.set(2.4, 0, 3.0);
root.add(floor);

const ceil = new THREE.Mesh(new THREE.PlaneGeometry(14, 12), matCeil);
ceil.rotation.x = Math.PI / 2; ceil.position.set(2.4, CEIL, 2.6);
root.add(ceil);

// back wall (z = 0) + side walls; the left wall carries a window
bx(matWall, [-0.14, 5.08], [0, CEIL], [-0.14, 0], { r: 0, bevel: 0.001 });
bx(matWall, [4.94, 5.08], [0, CEIL], [0, 7.4], { axis: 'x', r: 0, bevel: 0.001 });

const WIN = { z0: 1.35, z1: 3.55, y0: 0.60, y1: 2.36 };   // opening in the left wall
{
  const sh = new THREE.Shape();
  sh.moveTo(0, 0); sh.lineTo(7.4, 0); sh.lineTo(7.4, CEIL); sh.lineTo(0, CEIL); sh.closePath();
  const hole = new THREE.Path();
  hole.moveTo(WIN.z0, WIN.y0); hole.lineTo(WIN.z1, WIN.y0);
  hole.lineTo(WIN.z1, WIN.y1); hole.lineTo(WIN.z0, WIN.y1); hole.closePath();
  sh.holes.push(hole);
  const g = new THREE.ExtrudeGeometry(sh, { depth: 0.14, bevelEnabled: false });
  g.rotateY(-Math.PI / 2);            // shape-x -> +z, extrusion -> -x
  root.add(new THREE.Mesh(g, matWall));
}
// window reveal, slim frame and a blown-out exterior
const matSky = new THREE.MeshBasicMaterial({ color: 0xf4f8ff });
const sky = new THREE.Mesh(new THREE.PlaneGeometry(WIN.z1 - WIN.z0 + 0.4, WIN.y1 - WIN.y0 + 0.4), matSky);
sky.rotation.y = Math.PI / 2; sky.position.set(-0.17, (WIN.y0 + WIN.y1) / 2, (WIN.z0 + WIN.z1) / 2);
root.add(sky);
const zc = (WIN.z0 + WIN.z1) / 2;
bx(M.alu, [-0.03, 0.01], [WIN.y0, WIN.y1], [zc - 0.016, zc + 0.016], { axis: 'x', r: 0 });
bx(M.alu, [-0.03, 0.01], [WIN.y0, WIN.y0 + 0.03], [WIN.z0, WIN.z1], { axis: 'y', r: 0 });
bx(M.alu, [-0.03, 0.01], [WIN.y1 - 0.03, WIN.y1], [WIN.z0, WIN.z1], { axis: 'y', r: 0 });
bx(M.alu, [-0.03, 0.01], [WIN.y0, WIN.y1], [WIN.z0, WIN.z0 + 0.03], { axis: 'x', r: 0 });
bx(M.alu, [-0.03, 0.01], [WIN.y0, WIN.y1], [WIN.z1 - 0.03, WIN.z1], { axis: 'x', r: 0 });
// skirting
bx(M.white, [0.005, 4.94], [0, 0.075], [0, 0.014], { r: 0 });
bx(M.white, [0.005, 0.02], [0, 0.075], [0.014, 7.2], { axis: 'x', r: 0 });
bx(M.white, [4.925, 4.94], [0, 0.075], [0.014, 7.2], { axis: 'x', r: 0 });

// ====================================================================
//  A — STANDING BOOKCASE (left)  600 wide
//      4 open bays: 3 × 426.7 + 350 top. Each bay steps in depth — a deep
//      600 compartment against the wall and a narrow 350 one that lines up
//      with the wall shelves. Back panels alternate teal / grey.
// ====================================================================
const CU = { x0: 0.0, x1: 0.60, z1: 0.60, zn: 0.35, y0: 0.75 };
const T = 0.025;                                    // board thickness
const DIV = [0.400, 0.418];                         // vertical divider
const bays = [0.4267, 0.4267, 0.4267, 0.350];       // 426.7 ×3 + top box
const R_W = [0.055, 0.030, 0, 0];                   // rounded front edges
const R_N = [0.100, 0.030, 0, 0];
const SIDE = 0.022;

let y = CU.y0;
const cuLevels = [y];
const shelfPair = (yy) => {
  bx(M.white, [CU.x0, DIV[1]], [yy, yy + T], [0, CU.z1], { axis: 'y', r: R_W });
  bx(M.white, [DIV[1], CU.x1], [yy, yy + T], [0, CU.zn], { axis: 'y', r: R_N });
};
shelfPair(y);
y += T;
for (const b of bays) {
  y += b;
  shelfPair(y);
  cuLevels.push(y);
  y += T;
}
const CU_TOP = y;                                   // ≈ 2.48
// outer side panel with the swept front edge, and the full-depth divider
bx(M.white, [CU.x1 - SIDE, CU.x1], [CU.y0, CU_TOP], [0, CU.zn], { axis: 'x', r: [0, 0.13, 0, 0] });
bx(M.white, [DIV[0], DIV[1]], [CU.y0 + T, CU_TOP - T], [0.02, CU.z1], { axis: 'x', r: [0, 0.05, 0, 0] });
// alternating back panels, bottom bay first
for (let i = 0; i < bays.length; i++) {
  const mat = i % 2 ? M.teal : M.carcass;
  bx(mat, [CU.x0, DIV[0]], [cuLevels[i], cuLevels[i + 1]], [0.014, 0.032], { r: 0.002 });
  bx(mat, [DIV[1], CU.x1 - SIDE], [cuLevels[i], cuLevels[i + 1]], [0.014, 0.032], { r: 0.002 });
}

// ====================================================================
//  B — WALL SHELVES   3100 run · upper 382.5 (350 deep) · lower 300
// ====================================================================
const SH = { x0: 0.62, x1: 3.72 };                  // 3100.0
const UP = { y0: 2.0775, y1: 2.4600, d: 0.350 };    // 682.5 total with the lower box
const LO = { x0: 1.95, x1: 3.72, y0: 1.7775, y1: 2.0775, d: 0.300 };
const BT = 0.025;

// upper box
bx(M.white, [SH.x0, SH.x1], [UP.y1 - BT, UP.y1], [0, UP.d], { axis: 'y', r: [0.02, 0.02, 0, 0] });
bx(M.white, [SH.x0, SH.x1], [UP.y0, UP.y0 + BT], [0, UP.d], { axis: 'y', r: [0.02, 0.02, 0, 0] });
bx(M.white, [SH.x0, SH.x0 + BT], [UP.y0, UP.y1], [0, UP.d], { axis: 'x', r: [0.02, 0.02, 0, 0] });
bx(M.white, [SH.x1 - BT, SH.x1], [UP.y0, UP.y1], [0, UP.d], { axis: 'x', r: [0.02, 0.02, 0, 0] });
bx(M.teal, [1.580, 2.4604], [UP.y0 + BT, UP.y1 - BT], [0.012, 0.030], { r: 0.006 });   // 880.4

// lower box
bx(M.white, [LO.x0, LO.x1], [LO.y1 - BT, LO.y1], [0, LO.d], { axis: 'y', r: [0.02, 0.02, 0, 0] });
bx(M.white, [LO.x0, LO.x1], [LO.y0, LO.y0 + BT], [0, LO.d], { axis: 'y', r: [0.02, 0.02, 0, 0] });
bx(M.white, [LO.x0, LO.x0 + BT], [LO.y0, LO.y1], [0, LO.d], { axis: 'x', r: [0.02, 0.02, 0, 0] });
bx(M.white, [LO.x1 - BT, LO.x1], [LO.y0, LO.y1], [0, LO.d], { axis: 'x', r: [0.02, 0.02, 0, 0] });
bx(M.teal, [2.52, 3.12], [LO.y0 + BT, LO.y1 - BT], [0.012, 0.030], { r: 0.006 });      // 600.0

// LED strips tucked behind the front edge of each shelf
bx(M.led, [SH.x0 + 0.10, SH.x1 - 0.10], [UP.y0 + 0.004, UP.y0 + 0.012], [UP.d - 0.055, UP.d - 0.035], { r: 0.002 });
bx(M.led, [LO.x0 + 0.08, LO.x1 - 0.08], [LO.y0 + 0.004, LO.y0 + 0.012], [LO.d - 0.050, LO.d - 0.032], { r: 0.002 });

// ====================================================================
//  C — FLOATING DESK   1100 clear run past the bookcase · 120 top · 600 deep
// ====================================================================
const DK = { x0: 0.0, x1: 1.70, z1: 0.62, top: 0.750, th: 0.120 };   // 600 + 1100
bx(M.teal, [DK.x0, DK.x1], [DK.top - DK.th, DK.top - 0.018], [0, DK.z1],
  { axis: 'y', r: [0.16, 0, 0, 0], bevel: 0.006 });
bx(M.graphite, [DK.x0, DK.x1], [DK.top - 0.018, DK.top], [0, DK.z1],
  { axis: 'y', r: [0.16, 0, 0, 0], bevel: 0.004 });
// drawer box below (two fronts, handle-less with a shadow gap)
bx(M.tealDark, [0.03, 1.06], [DK.top - DK.th - 0.150, DK.top - DK.th - 0.004], [0.02, DK.z1 - 0.045], { axis: 'y', r: [0.02, 0.02, 0, 0] });
bx(M.black, [0.540, 0.550], [DK.top - DK.th - 0.146, DK.top - DK.th - 0.004], [DK.z1 - 0.055, DK.z1 - 0.0435], { r: 0, bevel: 0.0008 });

// ====================================================================
//  D — CREDENZA   1800 × 550 h · 4 doors
// ====================================================================
const CR = { x0: 1.85, x1: 3.65, z1: 0.46, h: 0.550 };
bx(M.tealDark, [CR.x0 + 0.03, CR.x1 - 0.03], [0, 0.055], [0.03, CR.z1 - 0.05], { axis: 'y', r: 0.01 });  // plinth
bx(M.teal, [CR.x0, CR.x1], [0.055, CR.h - 0.030], [0, CR.z1], { axis: 'y', r: [0.055, 0.055, 0, 0] });
bx(M.graphite, [CR.x0 - 0.006, CR.x1 + 0.006], [CR.h - 0.030, CR.h], [0, CR.z1 + 0.008], { axis: 'y', r: [0.06, 0.06, 0, 0] });
// door joints
for (let i = 1; i < 4; i++) {
  const x = CR.x0 + (CR.x1 - CR.x0) * i / 4;
  bx(M.black, [x - 0.005, x + 0.005], [0.070, CR.h - 0.034], [CR.z1 - 0.012, CR.z1 + 0.0015], { r: 0, bevel: 0.0008 });
}

// ====================================================================
//  E — TALL WARDROBE   600 wide × 600 deep
//      one framed door per compartment: 587.5 / 1282.5 / 982.5
// ====================================================================
const WD = { x0: 4.30, x1: 4.90, z1: 0.60 };
bx(M.carcass, [WD.x0, WD.x1], [0, CEIL], [0, WD.z1 - 0.028], { axis: 'y', r: [0.035, 0.035, 0, 0] });
bx(M.carcass, [WD.x0 - 0.002, WD.x0 + 0.002], [0, CEIL], [0.02, WD.z1 - 0.03], { axis: 'x', r: 0 });
// carcass built as two stacked boxes — seam at the top door division
bx(M.black, [WD.x0 - 0.003, WD.x0 + 0.001], [2.3225, 2.3265], [0.02, WD.z1 - 0.03], { axis: 'y', r: 0, bevel: 0.0008 });

// vertical chain, floor to ceiling: 57.5 + 982.5 + 1282.5 + 587.5 + 50 = 2960
const RAIL = 0.0575, TOP = 0.050;
const doors = [[RAIL, RAIL + 0.9825], [RAIL + 0.9825, RAIL + 0.9825 + 1.2825],
[CEIL - TOP - 0.5875, CEIL - TOP]];
const FS = 0.044, FR = 0.024;                        // stile / rail face widths
const GAP = 0.0016;                                  // shadow gap between leaves
const ZP = [WD.z1 - 0.030, WD.z1 - 0.010];           // teal panel slab
const ZF = [WD.z1 - 0.026, WD.z1];                   // frame sits proud of the panel
const dx0 = WD.x0 + 0.008, dx1 = WD.x1 - 0.008;
for (const [a0, b0] of doors) {
  const a = a0 + GAP, b = b0 - GAP;
  bx(M.teal, [dx0, dx1], [a, b], ZP, { axis: 'y', r: 0.004 });
  bx(M.alu, [dx0, dx0 + FS], [a, b], ZF, { axis: 'y', r: 0.004 });          // stiles
  bx(M.alu, [dx1 - FS, dx1], [a, b], ZF, { axis: 'y', r: 0.004 });
  bx(M.alu, [dx0, dx1], [a, a + FR], ZF, { axis: 'y', r: 0.004 });          // rails
  bx(M.alu, [dx0, dx1], [b - FR, b], ZF, { axis: 'y', r: 0.004 });
}
bx(M.white, [WD.x0, WD.x1], [0, RAIL], ZF, { axis: 'y', r: 0.003 });        // 57.5 bottom rail
bx(M.white, [WD.x0, WD.x1], [CEIL - TOP, CEIL], ZF, { axis: 'y', r: 0.003 });  // 50 top rail

// ====================================================================
// wall-hung TV, centred on the credenza
bx(M.black, [2.15, 3.35], [0.80, 1.50], [0.026, 0.052], { r: 0.008, bevel: 0.002 });
bx(M.glassScreen, [2.162, 3.338], [0.812, 1.488], [0.052, 0.054], { r: 0.006, bevel: 0.001 });

// ====================================================================
//  PROPS
// ====================================================================
const bookCols = [0xc9c1b2, 0xa8563f, 0x5d6b57, 0x2c3b4d, 0xd8cbb4, 0x7c4a3a, 0x38566b];
function books(x, y, z, n, dir = 1, scale = 1) {
  let cx = x;
  for (let i = 0; i < n; i++) {
    const w = (0.022 + Math.random() * 0.026) * scale;
    const h = (0.20 + Math.random() * 0.09) * scale;
    const d = (0.15 + Math.random() * 0.035) * scale;
    const m = new THREE.MeshStandardMaterial({ color: bookCols[(Math.random() * bookCols.length) | 0], roughness: 0.8 });
    const b = bx(m, [cx, cx + w], [y, y + h], [z, z + d], { r: 0.004, bevel: 0.002 });
    if (i === n - 1) { b.rotation.z = dir * 0.16; b.position.x -= dir * 0.012; b.position.y -= 0.006; }
    cx += w + 0.0035;
  }
  return cx;
}
function stack(x, y, z, n, w = 0.20, d = 0.15) {
  let cy = y;
  for (let i = 0; i < n; i++) {
    const h = 0.022 + Math.random() * 0.014;
    const m = new THREE.MeshStandardMaterial({ color: bookCols[(Math.random() * bookCols.length) | 0], roughness: 0.82 });
    bx(m, [x, x + w], [cy, cy + h], [z, z + d], { axis: 'y', r: 0.006, bevel: 0.002 })
      .rotation.y = (Math.random() - 0.5) * 0.14;
    cy += h + 0.001;
  }
  return cy;
}
function vase(x, z, h, rTop, rBelly, mat) {
  const pts = [];
  for (let i = 0; i <= 14; i++) {
    const t = i / 14;
    const r = rBelly * (0.42 + 0.58 * Math.sin(Math.PI * (0.18 + t * 0.72))) * (1 - t * 0.25) + rTop * t * 0.55;
    pts.push(new THREE.Vector2(Math.max(r, 0.012), t * h));
  }
  const m = new THREE.Mesh(new THREE.LatheGeometry(pts, 40), mat);
  m.position.set(x, 0, z);
  root.add(m);
  return m;
}
function branches(x, y, z, n, len, spread = 0.28) {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + Math.random();
    const tilt = spread * (0.5 + Math.random() * 0.8);
    const L = len * (0.7 + Math.random() * 0.55);
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.0035, 0.006, L, 6), M.stem);
    stem.position.y = L / 2;
    const arm = new THREE.Group();
    arm.rotation.set(Math.sin(a) * tilt, 0, Math.cos(a) * tilt);
    arm.add(stem);
    for (let k = 2; k < 8; k++) {
      const t = k / 8;
      const leaf = new THREE.Mesh(new THREE.CircleGeometry(0.032 * (1.1 - t * 0.45), 12), M.leaf);
      leaf.scale.set(0.55, 1, 1);
      leaf.position.set(0, L * t, 0);
      leaf.rotation.set(-1.1 + Math.random() * 0.5, k * 2.4, 0.5 - Math.random());
      arm.add(leaf);
    }
    g.add(arm);
  }
  root.add(g);
  return g;
}

// corner unit — books & ceramics on the 426.7 bays
books(0.045, cuLevels[1] + T, 0.14, 6, 1, 0.92);
vase(0.255, 0.34, 0.20, 0.045, 0.075, M.ceramicT).position.y = cuLevels[1] + T;
books(0.150, cuLevels[2] + T, 0.16, 5, 1, 0.86);
vase(0.505, 0.17, 0.155, 0.04, 0.058, M.ceramicW).position.y = cuLevels[2] + T;
books(0.045, cuLevels[3] + T, 0.13, 4, 1, 0.8);
stack(0.20, cuLevels[3] + T, 0.20, 3, 0.16, 0.13);
vase(0.505, 0.18, 0.15, 0.038, 0.052, M.ceramicT).position.y = cuLevels[1] + T;

// wall shelves
books(0.88, UP.y0 + BT, 0.09, 7, 1, 1.0);
stack(1.27, UP.y0 + BT, 0.10, 4, 0.19, 0.15);
const v1 = vase(2.66, 0.16, 0.26, 0.05, 0.085, M.ceramicW); v1.position.y = UP.y0 + BT;
branches(2.66, UP.y0 + BT + 0.25, 0.16, 4, 0.19, 0.34);
books(2.98, UP.y0 + BT, 0.10, 6, -1, 0.95);
const v2 = vase(3.46, 0.15, 0.17, 0.055, 0.07, M.ceramicT); v2.position.y = UP.y0 + BT;
books(2.06, LO.y0 + BT, 0.08, 5, 1, 0.85);
stack(3.18, LO.y0 + BT, 0.09, 3, 0.18, 0.14);
const v3 = vase(3.52, 0.14, 0.155, 0.04, 0.06, M.ceramicW); v3.position.y = LO.y0 + BT;

// credenza top
const v4 = vase(2.10, 0.24, 0.34, 0.06, 0.105, M.ceramicW); v4.position.y = CR.h;
branches(2.10, CR.h + 0.33, 0.24, 5, 0.30, 0.32);
stack(2.95, CR.h, 0.16, 3, 0.24, 0.18);
const bowl = new THREE.Mesh(new THREE.SphereGeometry(0.085, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2.4), M.ceramicT);
bowl.rotation.x = Math.PI; bowl.position.set(3.35, CR.h + 0.055, 0.22); root.add(bowl);

// desk — monitor, keyboard, mug, plant
const MON = { x: 1.20, y: DK.top, z: 0.17 };
bx(M.graphite, [MON.x - 0.075, MON.x + 0.075], [MON.y, MON.y + 0.012], [MON.z - 0.06, MON.z + 0.06], { axis: 'y', r: 0.03 });
bx(M.alu, [MON.x - 0.018, MON.x + 0.018], [MON.y + 0.012, MON.y + 0.20], [MON.z - 0.012, MON.z + 0.012], { axis: 'y', r: 0.006 });
bx(M.black, [MON.x - 0.28, MON.x + 0.28], [MON.y + 0.16, MON.y + 0.50], [MON.z - 0.012, MON.z + 0.006], { r: 0.010, bevel: 0.002 });
bx(M.glassScreen, [MON.x - 0.272, MON.x + 0.272], [MON.y + 0.168, MON.y + 0.492], [MON.z + 0.006, MON.z + 0.008], { r: 0.008, bevel: 0.001 });
bx(M.white, [MON.x - 0.19, MON.x + 0.19], [DK.top, DK.top + 0.010], [0.40, 0.535], { axis: 'y', r: 0.008 });   // keyboard
const mug = new THREE.Mesh(new THREE.CylinderGeometry(0.037, 0.033, 0.092, 28), M.ceramicW);
mug.position.set(1.55, DK.top + 0.046, 0.44); root.add(mug);
const potp = vase(0.755, 0.47, 0.115, 0.05, 0.06, M.ceramicT); potp.position.y = DK.top;
branches(0.755, DK.top + 0.10, 0.47, 4, 0.15, 0.42);

// chair
(function chair(cx, cz, rot) {
  const g = new THREE.Group();
  g.position.set(cx, 0, cz); g.rotation.y = rot;
  const seat = new THREE.Mesh(slabGeo(0.47, 0.45, 0.055, 0.09, 0.01), M.fabric);
  seat.geometry.rotateX(Math.PI / 2); seat.position.y = 0.45; g.add(seat);
  const back = new THREE.Mesh(slabGeo(0.45, 0.42, 0.05, [0.12, 0.12, 0.05, 0.05], 0.01), M.fabric);
  back.position.set(0, 0.72, -0.20); back.rotation.x = -0.16; g.add(back);
  for (const sx of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.30, 10), M.graphite);
    post.position.set(sx * 0.185, 0.50, -0.175); post.rotation.x = -0.16; g.add(post);
  }
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.019, 0.45, 12), M.graphite);
    leg.position.set(sx * 0.185, 0.225, sz * 0.175);
    leg.rotation.set(sz * 0.05, 0, -sx * 0.05);
    g.add(leg);
  }
  root.add(g);
})(1.33, 1.26, Math.PI * 0.07);

// floor plant beside the wardrobe
const bigPot = new THREE.Mesh(new THREE.CylinderGeometry(0.145, 0.115, 0.32, 32), M.ceramicW);
bigPot.position.set(4.02, 0.16, 0.34); root.add(bigPot);
branches(4.02, 0.30, 0.34, 6, 0.86, 0.30);

// ====================================================================
//  LIGHTING
// ====================================================================
RectAreaLightUniformsLib.init();

const hemi = new THREE.HemisphereLight(0xcfe0f2, 0x8a7355, 0.24);
root.add(hemi);

const key = new THREE.DirectionalLight(0xffe6c0, 4.2);
key.position.set(-5.0, 6.6, 3.9);
key.target.position.set(1.95, 0.0, 1.70);
key.castShadow = true;
key.shadow.mapSize.set(4096, 4096);
key.shadow.camera.left = -7; key.shadow.camera.right = 7;
key.shadow.camera.top = 6; key.shadow.camera.bottom = -4;
key.shadow.camera.near = 0.5; key.shadow.camera.far = 26;
key.shadow.bias = -0.0004; key.shadow.normalBias = 0.022; key.shadow.radius = 3;
root.add(key, key.target);

const fill = new THREE.DirectionalLight(0xc9d9f2, 0.34);
fill.position.set(6.5, 3.0, 7.0); root.add(fill);

// soft "window" bounce from the left, and a broad ceiling wash
const win = new THREE.RectAreaLight(0xe9f1ff, 3.4, WIN.z1 - WIN.z0, WIN.y1 - WIN.y0);
win.position.set(0.03, (WIN.y0 + WIN.y1) / 2, (WIN.z0 + WIN.z1) / 2);
win.rotation.y = Math.PI / 2; root.add(win);
const wash = new THREE.RectAreaLight(0xfff2df, 0.42, 5.0, 2.4);
wash.position.set(2.4, CEIL - 0.02, 1.5); wash.rotation.x = -Math.PI / 2; root.add(wash);

// warm accents inside the shelving + downlights
for (const [x, yy, zz, i] of [[1.5, UP.y0 + 0.02, 0.20, 0.7], [3.1, UP.y0 + 0.02, 0.20, 0.7],
[2.4, LO.y0 + 0.02, 0.17, 0.55], [0.36, cuLevels[2], 0.30, 0.45]]) {
  const p = new THREE.PointLight(0xffd9a8, i, 2.2, 2);
  p.position.set(x, yy, zz); root.add(p);
}
for (const x of [1.1, 2.6, 4.2]) {
  const d = new THREE.SpotLight(0xffeeda, 2.6, 6.5, 0.66, 0.85, 1.7);
  d.position.set(x, CEIL - 0.02, 0.62);
  d.target.position.set(x, 0.6, 0.02);
  root.add(d, d.target);
  const can = new THREE.Mesh(new THREE.CircleGeometry(0.045, 24), M.led);
  can.rotation.x = Math.PI / 2; can.position.set(x, CEIL - 0.005, 0.62); root.add(can);
}

// ====================================================================
//  RENDERER
// ====================================================================
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xc9c3b8);
scene.add(root);

root.traverse(o => {
  if (o.isMesh) {
    o.castShadow = true;
    o.receiveShadow = true;
    if (o.material.isMeshBasicMaterial) { o.castShadow = false; o.receiveShadow = false; }
  }
});
floor.castShadow = false; ceil.castShadow = false;

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(window.devicePixelRatio);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.94;
document.body.appendChild(renderer.domElement);

const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.38;

const camera = new THREE.PerspectiveCamera(32, window.innerWidth / window.innerHeight, 0.1, 100);

const W = window.innerWidth * window.devicePixelRatio;
const Hp = window.innerHeight * window.devicePixelRatio;
const rt = new THREE.WebGLRenderTarget(W, Hp, { samples: 4, type: THREE.HalfFloatType });
const composer = new EffectComposer(renderer, rt);
composer.setPixelRatio(window.devicePixelRatio);
composer.setSize(window.innerWidth, window.innerHeight);
composer.addPass(new RenderPass(scene, camera));
let gtao = null;
try {
  gtao = new GTAOPass(scene, camera, window.innerWidth, window.innerHeight);
  gtao.output = GTAOPass.OUTPUT.Default;
  gtao.blendIntensity = 0.85;
  gtao.updateGtaoMaterial({ radius: 0.34, distanceExponent: 1.4, thickness: 0.6, scale: 1.0, samples: 16, screenSpaceRadius: false });
  gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 4, radiusExponent: 1, rings: 2, samples: 16 });
  composer.addPass(gtao);
} catch (e) { console.log('gtao failed: ' + e.message); }
const bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.24, 0.7, 0.88);
composer.addPass(bloom);
composer.addPass(new OutputPass());

const VIEWS = {
  hero: { pos: [3.30, 1.50, 7.25], tgt: [2.28, 1.44, 0.25], fov: 29 },
  wide: { pos: [2.40, 1.55, 6.75], tgt: [2.32, 1.50, 0.20], fov: 32 },
  desk: { pos: [3.10, 1.76, 5.05], tgt: [0.82, 1.44, 0.35], fov: 29 },
  ward: { pos: [1.55, 1.42, 5.45], tgt: [4.05, 1.50, 0.35], fov: 31 },
};

window.setView = (name) => {
  const v = VIEWS[name];
  camera.fov = v.fov;
  camera.position.set(...v.pos);
  camera.lookAt(new THREE.Vector3(...v.tgt));
  camera.updateProjectionMatrix();
  composer.render();
  return true;
};

setView('hero');
window.__ready = true;
