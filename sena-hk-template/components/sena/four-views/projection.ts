import type { PlotSource, Scope } from "./data";
import { defaultCamera, type Camera, type Display, type View } from "./display";
import { circlePoint, clamp, type Point } from "./layout";

export const rad = (degrees: number) => degrees * Math.PI / 180;
const railAngle = 58;
export type Box = { x0: number; y0: number; x1: number; y1: number };

export function measureLabels(context: CanvasRenderingContext2D | null) {
  const cache = new Map<string, number>();
  return (text: string, size = 12, weight = 500) => {
    const key = weight + "/" + size + "/" + text;
    const previous = cache.get(key);
    if (previous !== undefined) return previous;
    if (!context) return text.length * size * 0.6;
    context.font = weight + " " + size + 'px system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", sans-serif';
    const width = context.measureText(text).width;
    cache.set(key, width);
    return width;
  };
}
type Measure = ReturnType<typeof measureLabels>;

function bounds(points: Point[]) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [x, y] of points) {
    x0 = Math.min(x0, x); x1 = Math.max(x1, x);
    y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  const centre: Point = points.length ? [(x0 + x1) / 2, (y0 + y1) / 2] : [0, 0];
  const half = points.length ? Math.max(x1 - x0, y1 - y0) / 2 : 0;
  return { centre, half };
}

export function enaPlane(sc: Scope) {
  const { nodes, points, dims } = sc.ena;
  const coords = [...nodes, ...points].filter((p): p is Point => p !== null);
  const { centre, half } = bounds(coords);
  const available = dims.length === 2 && half > 1e-12 &&
    nodes.every((point, i) => !!point || !sc.codes[i].segments);
  // With no usable two-dimensional projection show W in codebook order on a
  // plain plate. Never supply fictitious jENA coordinates or axis percentages.
  const extent = half * 1.16 || 1;
  const raw = extent / 2.6;
  const power = 10 ** Math.floor(Math.log10(raw));
  const ratio = raw / power;
  const step = (ratio < 1.5 ? 1 : ratio < 3.5 ? 2 : ratio < 7.5 ? 5 : 10) * power;
  const ticks = (c: number) => {
    const first = Math.ceil((c - extent * 0.96) / step);
    const last = Math.floor((c + extent * 0.96) / step);
    return Array.from({ length: Math.min(12, last - first + 1) }, (_, i) => {
      const value = (first + i) * step;
      return { text: String(Number(value.toPrecision(6))), at: (value - c) / extent, axis: value === 0 };
    });
  };
  const uv = ([x, y]: Point): Point => [(x - centre[0]) / extent, (y - centre[1]) / extent];
  const absent = sc.codes.map((code, i) => code.segments ? -1 : i).filter(i => i >= 0);
  const codes = nodes.map((point, i): Point => {
    if (!available) return circlePoint(i, nodes.length, 0.68);
    if (!sc.codes[i].segments && (!point || absent.length > 1)) {
      return [-0.86 + 1.72 * (absent.indexOf(i) + 0.5) / absent.length, -0.92];
    }
    return point ? uv(point) : [0, 0];
  });
  return {
    available, step: Number(step.toPrecision(6)),
    x: available ? ticks(centre[0]) : [], y: available ? ticks(centre[1]) : [],
    codes, units: points.map(point => available && point ? uv(point) : null)
  };
}

export function geometry(source: PlotSource, sc: Scope, plane: ReturnType<typeof enaPlane>,
  width: number, viewportHeight: number, measure: Measure) {
  const narrow = width < 560;
  const mx = narrow ? 16 : 60, mt = 30, mb = narrow ? 52 : 62;
  const r = Math.SQRT2;
  const defaultPitch = rad(defaultCamera.pitch);
  const defaultSpan = 2 * r * Math.sin(defaultPitch) + defaultCamera.spacing * Math.cos(defaultPitch);
  const widthScale = (width - 2 * mx) / (2 * r);
  const height = Math.round(clamp(widthScale * defaultSpan + mt + mb, 340, Math.max(520, viewportHeight - 274)));
  const left = narrow ? 50 : 76, right = narrow ? 14 : 76, bottom = narrow ? 52 : 60;
  const fit = (top: number) => Math.max(120, Math.min(width - left - right, height - top - bottom));
  const flatX = left + (width - left - right) / 2;
  const top = flatX - fit(30) / 2 < 56 + Math.max(
    measure("SNA layer", 13, 700) + 24, measure("ENA layer", 13, 700) + 24,
    measure("S · social ties", 11.5), measure("W · co-occurrence", 11.5)
  ) ? 48 : 30;
  const flat = { scale: fit(top) / 2, cx: flatX, cy: top + (height - top - bottom) / 2 };
  const social = bounds(source.people.map(p => p.xy));
  const spread = clamp(0.76 / (social.half || 1), 1, 1.4);

  const beside = width >= 880;
  const x0 = beside ? 164 : narrow ? 12 : 22;
  const x1 = width - (narrow ? 12 : 26);
  const bandH = narrow ? 34 : 46;
  const size = narrow ? 11 : 12, rowH = size + 4;
  function shorten(text: string, limit: number, weight: number) {
    if (measure(text, size, weight) <= limit) return text;
    const chars = Array.from(text).slice(0, 48);
    while (chars.length && measure(chars.join("") + "…", size, weight) > limit) chars.pop();
    return chars.join("") + "…";
  }
  const peopleText = source.people.map(p => shorten(p.label, Math.min(160, width * 0.32), 500));
  const codesText = source.codes.map((c, i) => {
    const suffix = sc.codes[i].segments === 0 ? " (absent)" : "";
    return shorten(c.label, Math.min(165, width * 0.41) - measure(suffix, size, 650), 650) + suffix;
  });
  const peopleW = peopleText.map(name => measure(name, size, 500));
  const codeW = codesText.map(name => measure(name, size, 650));
  const inset = narrow ? 20 : 46;
  let insetLeft = inset;
  const xAt = (rank: number, n: number) => n <= 1 ? (x0 + x1) / 2 :
    x0 + insetLeft + (rank * (x1 - x0 - insetLeft - inset)) / (n - 1);
  const rowsFor = (widths: number[], ranks: number[]) => {
    const n = widths.length, gap = (x1 - x0 - 2 * inset) / Math.max(1, n - 1);
    const boxes: number[][] = [];
    widths.forEach((w, i) => {
      const x = clamp(xAt(ranks[i], n), 4 + w / 2, width - 4 - w / 2);
      boxes[ranks[i]] = [x - w / 2, x + w / 2, w];
    });
    const clear = (stride: number) => boxes.every((box, rank) => rank < stride || box[0] >= boxes[rank - stride][1] + 8);
    if (clear(1)) return 1;
    if (clear(2) && boxes.every(box => box[2] / 2 + 5 <= gap)) return 2;
    return 0;
  };
  const peopleRows = width < 700 ? 0 : rowsFor(peopleW, source.ranks.people);
  const codeRows = rowsFor(codeW, source.ranks.codes);
  const longest = Math.max(0, ...codeW);
  if (!codeRows) insetLeft = Math.max(inset, longest * Math.cos(rad(railAngle)) + 12 - x0);
  const span = x1 - x0 - insetLeft - inset;
  const scale = clamp(250 * Math.min(1, span / 560), 165, 250);
  const codeDepth = codeRows ? codeRows * rowH + 6 : longest * Math.sin(rad(railAngle)) + 14;
  const yTop = (beside ? 42 : 48) + (peopleRows ? peopleRows * rowH + 4 : 0) + bandH / 2;
  const yBottom = height - (beside ? 14 : 46) - codeDepth - bandH / 2;
  const pitch = Math.asin(bandH / (2 * scale)) * 180 / Math.PI;
  const cx = (x0 + x1) / 2;
  const rail = {
    beside, bandH, rowH, peopleRows, codeRows, angle: railAngle, scale, pitch, cx, cy: (yTop + yBottom) / 2,
    hw: (x1 - x0) / (2 * scale), spacing: (yBottom - yTop) / (scale * Math.cos(rad(pitch))),
    people: source.ranks.people.map(rank => (xAt(rank, peopleW.length) - cx) / scale),
    codes: source.ranks.codes.map(rank => (xAt(rank, codeW.length) - cx) / scale),
    personGap: span / Math.max(1, peopleW.length - 1),
    codeGap: span / Math.max(1, codeW.length - 1)
  };
  return { width, height, narrow, mt, mb, r, widthScale, flat, rail, spread, centre: social.centre,
    size, peopleText, codesText, peopleW, codeW, measure, plane };
}
export type Geometry = ReturnType<typeof geometry>;

export function poseFor(view: View, g: Geometry, camera: Camera, display: Display) {
  const sna = view !== "ena", ena = view !== "sna", bands = view === "between";
  const pose = {
    ...g.flat, yaw: 0, pitch: 90, spacing: camera.spacing, rail: 0, hw: 1,
    spread: view === "sna" ? g.spread : 1,
    S: Number(display.S.visible), W: Number(display.W.visible), B: Number(display.B.visible),
    social: Number(sna), concepts: Number(ena), grid: Number(ena && !bands && g.plane.available),
    units: Number(ena && !bands && g.plane.available), labels: 1
  };
  if (view === "fusion") {
    const pitch = rad(camera.pitch);
    const span = 2 * g.r * Math.sin(pitch) + camera.spacing * Math.cos(pitch);
    return { ...pose, ...camera, scale: Math.min(g.widthScale, (g.height - g.mt - g.mb) / span),
      cx: g.width / 2, cy: g.mt + (g.height - g.mt - g.mb) / 2 };
  }
  if (bands) {
    const { pitch, spacing, hw, scale, cx, cy } = g.rail;
    return { ...pose, pitch, spacing, hw, scale, cx, cy, rail: 1 };
  }
  return pose;
}
export type Pose = ReturnType<typeof poseFor>;

export function interpolate(from: Pose, to: Pose, t: number) {
  const ease = t < 0.5 ? 4 * t ** 3 : 1 - 4 * (1 - t) ** 3;
  const out = { ...to };
  for (const key of Object.keys(to) as (keyof Pose)[]) {
    const a = from[key], b = to[key];
    if (key === "yaw") out[key] = a + ((b - a + 540) % 360 - 180) * ease;
    else if (["social", "concepts", "grid", "units", "S", "W", "B"].includes(key)) {
      const u = clamp(b >= a ? (t - 0.35) / 0.65 : t / 0.55, 0, 1);
      out[key] = a + (b - a) * u * u * (3 - 2 * u);
    } else out[key] = a + (b - a) * ease;
  }
  out.labels = Math.max(0, Math.abs(2 * t - 1) * 1.7 - 0.7);
  return out;
}

export function projectScene(source: PlotSource, sc: Scope, g: Geometry, pose: Pose) {
  const { scale, cx, cy, hw, rail } = pose;
  const sinY = Math.sin(rad(pose.yaw)), cosY = Math.cos(rad(pose.yaw));
  const sinP = Math.sin(rad(pose.pitch)), cosP = Math.cos(rad(pose.pitch));
  const z = pose.spacing / 2;
  const project = (x: number, y: number, h: number): Point =>
    [cx + scale * (x * cosY - y * sinY), cy - scale * ((x * sinY + y * cosY) * sinP + h * cosP)];
  const corners = (h: number) => [[-hw, -1], [hw, -1], [hw, 1], [-hw, 1]].map(([x, y]) => project(x, y, h));
  const k = clamp(scale / 250, 0.6, 1.08);
  const kn = clamp(scale / 250, 0.66, 1.08);
  const codes = g.plane.codes.map(([x, y], i) => {
    const absent = !sc.codes[i].segments;
    const r = absent ? 4.5 : 4 + 6.5 * Math.sqrt(sc.codes[i].segments / (source.maxSegments || 1));
    return { p: project(x * (1 - rail) + g.rail.codes[i] * rail, y * (1 - rail), -z),
      r: Math.min(kn * r, rail === 1 ? g.rail.codeGap * 0.44 : Infinity), absent };
  });
  const people = source.people.map(({ xy }, i) => {
    const x = g.centre[0] + (xy[0] - g.centre[0]) * pose.spread;
    const y = g.centre[1] + (xy[1] - g.centre[1]) * pose.spread;
    const q: Point = [x * (1 - rail) + g.rail.people[i] * rail, y * (1 - rail)];
    const r = 11 + 6 * sc.people[i].strength / (source.maxStrength || 1);
    return { p: project(q[0], q[1], z), q, r: Math.min(kn * r, rail === 1 ? g.rail.personGap * 0.44 : Infinity) };
  });
  const units = g.plane.units.map(uv => uv ? project(uv[0], uv[1], -z) : null);
  return { project, top: corners(z), bottom: corners(-z), codes, people, units, k, kn, z, hw };
}
export type Scene = ReturnType<typeof projectScene>;

export const fix = (v: number) => v.toFixed(1);
export const pair = ([x, y]: Point) => fix(x) + "," + fix(y);
export const line = ([x1, y1]: Point, [x2, y2]: Point) => ({ x1: fix(x1), y1: fix(y1), x2: fix(x2), y2: fix(y2) });
export function unit(from: Point, to: Point): Point {
  const dx = to[0] - from[0], dy = to[1] - from[1], n = Math.hypot(dx, dy) || 1;
  return [dx / n, dy / n];
}

// Trim a quadratic arc at both discs and follow its tangent with the arrowhead.
// Opposite directions curve apart in the social plane before it is projected.
export function socialArc(scene: Scene, a: number, b: number, width: number, directed: boolean) {
  const from = scene.people[a], to = scene.people[b];
  const dx = to.q[0] - from.q[0], dy = to.q[1] - from.q[1];
  const bow = directed ? 0.13 : 0;
  const A = from.p, B = to.p;
  const C = scene.project((from.q[0] + to.q[0]) / 2 - dy * bow, (from.q[1] + to.q[1]) / 2 + dx * bow, scene.z);
  const head = directed ? clamp(5 + 1.1 * width, 6.5, 15) * clamp(scene.k + 0.1, 0.75, 1) : 0;
  const chord = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1;
  const t0 = clamp((from.r + 2) / chord, 0, 0.45);
  const t1 = clamp(1 - (to.r + 3.5 + head) / chord, 0.5, 1);
  const at = (t: number): Point => [
    (1 - t) ** 2 * A[0] + 2 * (1 - t) * t * C[0] + t * t * B[0],
    (1 - t) ** 2 * A[1] + 2 * (1 - t) * t * C[1] + t * t * B[1]
  ];
  const end = at(t1);
  const blossom = (axis: number) => (1 - t0) * (1 - t1) * A[axis] +
    (t0 * (1 - t1) + t1 * (1 - t0)) * C[axis] + t0 * t1 * B[axis];
  const shaft = "M" + pair(at(t0)) + "Q" + pair([blossom(0), blossom(1)]) + " " + pair(end);
  const [ux, uy] = unit([blossom(0), blossom(1)], end);
  const half = Math.max(width / 2 + 2.4, head * 0.42);
  const arrow = "M" + pair([end[0] + ux * head, end[1] + uy * head]) + "L" +
    pair([end[0] - uy * half, end[1] + ux * half]) + "L" + pair([end[0] + uy * half, end[1] - ux * half]) + "Z";
  return { shaft, arrow, samples: [0.25, 0.4, 0.55, 0.7, 0.85].map(at) };
}
