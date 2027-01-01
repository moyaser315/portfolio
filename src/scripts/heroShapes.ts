// Point shapes for the hero scene. Everything here is generated from formulas and
// average tooth sizes: no scan data is used.
import * as THREE from 'three';

export interface Shape {
  position: Float32Array;
  normal: Float32Array; // zero length = unlit point
  base: Float32Array; // colour before the sweep reaches the point
  lit: Float32Array; // colour after it
  offset: Float32Array; // where the point moves when the shape comes apart
  order: Float32Array; // 0..1, when the sweep reaches the point
  size: Float32Array;
}

const TAU = Math.PI * 2;

function emptyShape(count: number): Shape {
  return {
    position: new Float32Array(count * 3),
    normal: new Float32Array(count * 3),
    base: new Float32Array(count * 3),
    lit: new Float32Array(count * 3),
    offset: new Float32Array(count * 3),
    order: new Float32Array(count),
    size: new Float32Array(count),
  };
}

/** Small seeded generator, so the scene looks the same on every visit. */
function seeded(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---------- 1. Jaw ---------- */

type ToothKind = 'incisor' | 'canine' | 'premolar' | 'molar';
// From the midline to the back, in millimetres: kind, width, depth, height.
const TEETH: [ToothKind, number, number, number][] = [
  ['incisor', 5.6, 6.0, 9.0],
  ['incisor', 6.0, 6.3, 9.2],
  ['canine', 7.0, 7.4, 10.4],
  ['premolar', 7.2, 7.8, 8.6],
  ['premolar', 7.4, 8.2, 8.2],
  ['molar', 11.0, 10.4, 7.8],
  ['molar', 10.6, 10.1, 7.4],
];
const TOOTH_COLOURS = ['#f472b6', '#facc15', '#34d399', '#60a5fa', '#c084fc', '#fb923c', '#22d3ee'];
const ARCH_WIDTH = 27;
const ARCH_DEPTH = 42;
const MM = 1 / 14.2;

/** The jaw curve, as positions at equal distances along it. */
function buildArch() {
  const steps = 800;
  const points: [number, number, number][] = [];
  let length = 0;
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * (Math.PI / 2 + 0.25);
    const x = ARCH_WIDTH * Math.sin(a);
    const z = ARCH_DEPTH * Math.cos(a);
    if (i > 0) length += Math.hypot(x - points[i - 1][1], z - points[i - 1][2]);
    points.push([length, x, z]);
  }
  return (s: number) => {
    const side = s < 0 ? -1 : 1;
    const d = Math.min(Math.abs(s), length - 0.01);
    let lo = 0;
    let hi = steps;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (points[mid][0] <= d) lo = mid;
      else hi = mid;
    }
    const a = points[lo];
    const b = points[hi];
    const f = (d - a[0]) / (b[0] - a[0]);
    const tx = (b[1] - a[1]) / (b[0] - a[0]);
    const tz = (b[2] - a[2]) / (b[0] - a[0]);
    return {
      x: side * (a[1] + (b[1] - a[1]) * f),
      z: a[2] + (b[2] - a[2]) * f,
      tangent: [tx, side * tz] as const,
      outward: [side * -tz, tx] as const,
    };
  };
}

/** One point on a tooth crown, in millimetres: along the jaw, outwards, up. */
function crownPoint(kind: ToothKind, w: number, d: number, h: number, angle: number, q: number) {
  const round = (v: number) => Math.sign(v) * Math.abs(v) ** 0.76;
  const c = round(Math.cos(angle));
  const s = round(Math.sin(angle));
  const wall = kind === 'molar' ? 0.56 : kind === 'premolar' ? 0.62 : 0.84;
  const t = Math.min(q / wall, 1);
  const inner = q <= wall ? 1 : Math.sqrt(Math.max(0, 1 - (q - wall) / (1 - wall)));
  const bulge = 0.82 + 0.18 * Math.sin(Math.PI * (0.12 + 0.72 * t));

  let alongScale = bulge;
  let outScale = bulge;
  let up = h * t;
  if (kind === 'incisor') {
    alongScale *= 0.86 + 0.14 * t;
    outScale *= 1 - 0.72 * t ** 1.3;
  } else if (kind === 'canine') {
    alongScale *= 1 - 0.6 * t ** 2.6;
    outScale *= 1 - 0.62 * t ** 1.5;
    up += h * 0.07 * (1 - inner);
  } else {
    alongScale *= 1 - 0.1 * t ** 4;
    outScale *= 1 - 0.14 * t ** 4;
    const cusps = kind === 'molar' ? -Math.cos(4 * angle) : -Math.cos(2 * angle);
    up += h * (0.15 * Math.sin(Math.PI * inner) * cusps - 0.16 * (1 - inner)) * (q > wall ? 1 : 0);
  }
  return [(w / 2) * c * alongScale * inner, (d / 2) * s * outScale * inner, up] as const;
}

export function jawShape(count: number): Shape {
  const shape = emptyShape(count);
  const random = seeded(7);
  const arch = buildArch();

  const teeth: { kind: ToothKind; w: number; d: number; h: number; s: number; colour: THREE.Color }[] = [];
  for (const side of [-1, 1]) {
    let s = 0;
    TEETH.forEach(([kind, w, d, h], i) => {
      const colour = new THREE.Color(TOOTH_COLOURS[(side < 0 ? i : i + 3) % TOOTH_COLOURS.length]);
      teeth.push({ kind, w, d, h, s: side * (s + w / 2), colour });
      s += w;
    });
  }
  const half = TEETH.reduce((sum, t) => sum + t[1], 0);
  const end = half + 3;
  const orderOf = (s: number) => (s + end) / (2 * end);
  const areas = teeth.map((t) => (t.w + t.d) * 2 * t.h + t.w * t.d * 1.3);
  const totalArea = areas.reduce((a, b) => a + b, 0);

  const scan = new THREE.Color('#b9c6e8');
  const gumBase = new THREE.Color('#6a5f96');
  const gumLit = new THREE.Color('#a8607f');
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const n = new THREE.Vector3();

  const write = (
    i: number,
    at: (u: number, v: number) => readonly [number, number, number],
    u: number,
    v: number,
    centre: readonly [number, number, number],
  ) => {
    const p = at(u, v);
    const pu = at(u + 0.012, v);
    const pv = at(u, v > 0.5 ? v - 0.012 : v + 0.012);
    a.set(pu[0] - p[0], pu[1] - p[1], pu[2] - p[2]);
    b.set(pv[0] - p[0], pv[1] - p[1], pv[2] - p[2]);
    n.crossVectors(a, b).normalize();
    if (n.x * (p[0] - centre[0]) + n.y * (p[1] - centre[1]) + n.z * (p[2] - centre[2]) < 0) n.negate();
    shape.position.set([p[0] * MM, (p[1] - 2) * MM, (p[2] - 20) * MM], i * 3);
    shape.normal.set([n.x, n.y, n.z], i * 3);
  };

  const toothPoints = Math.floor(count * 0.8);
  let i = 0;
  teeth.forEach((tooth, index) => {
    const centre = arch(tooth.s);
    const amount =
      index === teeth.length - 1 ? toothPoints - i : Math.round((areas[index] / totalArea) * toothPoints);
    const at = (angle: number, q: number) => {
      const [along, out, up] = crownPoint(tooth.kind, tooth.w * 0.95, tooth.d, tooth.h, angle, q);
      return [
        centre.x + centre.tangent[0] * along + centre.outward[0] * out,
        up,
        centre.z + centre.tangent[1] * along + centre.outward[1] * out,
      ] as const;
    };
    const middle = [centre.x, tooth.h * 0.45, centre.z] as const;
    for (let k = 0; k < amount && i < toothPoints; k++, i++) {
      write(i, at, random() * TAU, random(), middle);
      shape.base.set([scan.r, scan.g, scan.b], i * 3);
      shape.lit.set([tooth.colour.r, tooth.colour.g, tooth.colour.b], i * 3);
      shape.offset.set([centre.outward[0] * 0.3, 0.16, centre.outward[1] * 0.3], i * 3);
      shape.order[i] = orderOf(tooth.s + (shape.position[i * 3] / MM - centre.x) * 0.5);
      shape.size[i] = 0.032;
    }
  });

  for (; i < count; i++) {
    const s = (random() * 2 - 1) * end;
    const centre = arch(s);
    const size = 5.2 + 2 * Math.min(1, Math.abs(s) / half);
    const at = (u: number, v: number) => {
      const point = arch(s + (u - 0.5) * 2);
      const out = size * Math.cos(v * Math.PI);
      return [
        point.x + point.outward[0] * out,
        -9 + 10 * Math.sin(v * Math.PI) ** 0.55,
        point.z + point.outward[1] * out,
      ] as const;
    };
    write(i, at, 0.5, 0.02 + random() * 0.96, [centre.x, -6, centre.z]);
    shape.base.set([gumBase.r, gumBase.g, gumBase.b], i * 3);
    shape.lit.set([gumLit.r, gumLit.g, gumLit.b], i * 3);
    shape.order[i] = orderOf(s);
    shape.size[i] = 0.03;
  }
  return shape;
}

/* ---------- 2. AI agent ---------- */

export const AGENT_STEPS = ['Message', 'Plan', 'Tool', 'Ask', 'Done'];

export function agentPath(t: number): [number, number, number] {
  return [-2.05 + 4.1 * t, 0.42 * Math.sin(t * Math.PI * 2), 0.35 * Math.cos(t * Math.PI * 2) - 0.1];
}

export function agentShape(count: number): Shape {
  const shape = emptyShape(count);
  const random = seeded(21);
  const colours = ['#38bdf8', '#a78bfa', '#818cf8', '#facc15', '#34d399'].map((c) => new THREE.Color(c));
  const dim = new THREE.Color('#3b3766');
  const nodePoints = Math.floor(count * 0.72);
  const mixed = new THREE.Color();

  for (let i = 0; i < count; i++) {
    const i3 = i * 3;
    if (i < nodePoints) {
      const node = i % AGENT_STEPS.length;
      const t = node / (AGENT_STEPS.length - 1);
      const [cx, cy, cz] = agentPath(t);
      const y = 1 - 2 * random();
      const angle = random() * TAU;
      const r = Math.sqrt(1 - y * y);
      // Every fourth point forms a ring around the step; the rest are the ball itself.
      const ring = i % 20 < 4;
      const radius = node === 3 ? 0.3 : 0.25;
      if (ring) {
        const wide = radius * (1.55 + 0.05 * random());
        shape.position.set([cx + wide * Math.cos(angle), cy + wide * Math.sin(angle) * 0.34, cz + wide * Math.sin(angle)], i3);
      } else {
        shape.position.set([cx + radius * r * Math.cos(angle), cy + radius * y, cz + radius * r * Math.sin(angle)], i3);
        shape.normal.set([r * Math.cos(angle), y, r * Math.sin(angle)], i3);
      }
      mixed.copy(colours[node]);
      shape.order[i] = t;
      shape.size[i] = ring ? 0.018 : 0.026;
    } else {
      const t = random();
      const [cx, cy, cz] = agentPath(t);
      const spread = 0.015 + 0.05 * random() ** 3;
      const angle = random() * TAU;
      shape.position.set([cx, cy + spread * Math.cos(angle), cz + spread * Math.sin(angle)], i3);
      const at = t * (colours.length - 1);
      const k = Math.min(Math.floor(at), colours.length - 2);
      mixed.copy(colours[k]).lerp(colours[k + 1], at - k);
      shape.order[i] = t;
      shape.size[i] = 0.018;
    }
    shape.base.set([dim.r, dim.g, dim.b], i3);
    shape.lit.set([mixed.r, mixed.g, mixed.b], i3);
  }
  return shape;
}

/* ---------- 3. Voice ---------- */

export function voiceShape(count: number): Shape {
  const shape = emptyShape(count);
  const rows = 34;
  const columns = Math.ceil(count / rows);
  const dim = new THREE.Color('#3a3a70');
  const violet = new THREE.Color('#a855f7');
  const cyan = new THREE.Color('#22d3ee');
  const mixed = new THREE.Color();

  for (let i = 0; i < count; i++) {
    const row = i % rows;
    const t = Math.floor(i / rows) / (columns - 1);
    shape.position.set([-2.25 + 4.5 * t, 0, (row / (rows - 1) - 0.5) * 2.1], i * 3);
    mixed.copy(violet).lerp(cyan, row / (rows - 1));
    shape.base.set([dim.r, dim.g, dim.b], i * 3);
    shape.lit.set([mixed.r, mixed.g, mixed.b], i * 3);
    shape.order[i] = t;
    shape.size[i] = 0.02;
  }
  return shape;
}
