// Layout uses only the full conversation. Scope changes never move people or reorder the bands.
export type Point = [number, number];
export type Tie = [from: number, to: number, weight: number];

export const clamp = (x: number, min: number, max: number) => Math.min(max, Math.max(min, x));

export function circlePoint(index: number, n: number, radius = 0.8): Point {
  const angle = (2 * Math.PI * index) / n;
  return n <= 1 ? [0, 0] : [Math.cos(angle) * radius, Math.sin(angle) * radius];
}

function centre(points: Point[]): Point {
  const x = points.reduce((sum, p) => sum + p[0], 0);
  const y = points.reduce((sum, p) => sum + p[1], 0);
  return [x / points.length, y / points.length];
}

// Orient a stress solution by a single rotation and optional reflection. B only
// chooses between rigid poses, so social distances cannot inherit ENA geometry.
function orient(points: Point[], bridges: Tie[], nodes: (Point | null)[]) {
  const [mx, my] = centre(points);
  const centred: Point[] = points.map(([x, y]) => [x - mx, y - my]);
  let mass = 0, tx = 0, ty = 0;
  for (const [, c, w] of bridges) {
    const node = nodes[c];
    if (!node) continue;
    mass += w;
    tx += w * node[0];
    ty += w * node[1];
  }
  if (!mass) return centred;
  const pose = (sign: number) => {
    let dot = 0, cross = 0;
    for (const [p, c, w] of bridges) {
      const node = nodes[c];
      if (!node) continue;
      const x = centred[p][0], y = centred[p][1] * sign;
      const u = node[0] - tx / mass, v = node[1] - ty / mass;
      dot += w * (x * u + y * v);
      cross += w * (x * v - y * u);
    }
    return { sign, angle: Math.atan2(cross, dot), score: Math.hypot(dot, cross) };
  };
  const { sign, angle } = [pose(1), pose(-1)].sort((a, b) => b.score - a.score)[0];
  const cos = Math.cos(angle), sin = Math.sin(angle);
  return centred.map(([x, y]): Point => [x * cos - sign * y * sin, x * sin + sign * y * cos]);
}

function fit(points: Point[]) {
  const [x, y] = centre(points);
  const radius = points.reduce((r, p) => Math.max(r, Math.hypot(p[0] - x, p[1] - y)), 0) || 1;
  return points.map(([a, b]): Point => [0.84 * (a - x) / radius, 0.84 * (b - y) / radius]);
}

export function personLayout(raw: number[][], bridges: Tie[], nodes: (Point | null)[]) {
  const n = raw.length;
  if (n < 2) return raw.map((): Point => [0, 0]);
  const distance = raw.map((row, i) => row.map((weight, j) => {
    if (i === j) return 0;
    const sum = weight + raw[j][i];
    return sum > 0 ? 1 / Math.sqrt(sum) : Infinity;
  }));
  for (let k = 0; k < n; k++) {
    for (let i = 0; i < n; i++) {
      if (!Number.isFinite(distance[i][k])) continue;
      for (let j = 0; j < n; j++) {
        distance[i][j] = Math.min(distance[i][j], distance[i][k] + distance[k][j]);
      }
    }
  }
  // A finite packing distance keeps disconnected components and isolates apart.
  // Such distances are for layout only, never added to S or counted as ties.
  const diameter = distance.reduce((max, row) =>
    row.reduce((r, d) => Number.isFinite(d) ? Math.max(r, d) : r, max), 0);
  let pos = raw.map((_, i) => circlePoint(i, n, 1));
  if (!diameter) return fit(pos);
  const iterations = Math.min(600, Math.max(40, Math.floor(3_000_000 / (n * n))));
  for (let step = 0; step < iterations; step++) {
    pos = pos.map(([x, y], i): Point => {
      let sx = 0, sy = 0, sw = 0;
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const d = Number.isFinite(distance[i][j]) ? distance[i][j] : 2 * diameter;
        const w = 1 / (d * d);
        const dx = x - pos[j][0], dy = y - pos[j][1];
        const len = Math.hypot(dx, dy) || 1e-9;
        sx += w * (pos[j][0] + d * dx / len);
        sy += w * (pos[j][1] + d * dy / len);
        sw += w;
      }
      return [sx / sw, sy / sw];
    });
  }
  pos = fit(orient(pos, bridges, nodes));
  // The manual's minimum separation for ten people, scaled for denser rosters.
  const gap = Math.min(0.34, 1.12 / Math.sqrt(n));
  for (let step = 0; step < Math.min(400, iterations); step++) {
    let changed = false;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const dx = pos[j][0] - pos[i][0], dy = pos[j][1] - pos[i][1];
        const length = Math.hypot(dx, dy);
        if (length >= gap - 1e-4) continue;
        const push = (gap - length) / 2 + 1e-4;
        const ux = length ? dx / length : 1, uy = length ? dy / length : 0;
        pos[i] = [pos[i][0] - ux * push, pos[i][1] - uy * push];
        pos[j] = [pos[j][0] + ux * push, pos[j][1] + uy * push];
        changed = true;
      }
    }
    if (!changed) break;
    pos = fit(pos);
  }
  return pos;
}

// Weighted crossings for a fixed order of people. Use the exact subset
// recurrence through 14 codes, then the weighted barycentre for larger books.
function codeOrder(rows: number[][], n: number) {
  const ids = Array.from({ length: n }, (_, i) => i);
  if (n > 14) {
    const means = ids.map(c => {
      let sum = 0, mass = 0;
      rows.forEach((row, i) => { sum += row[c] * i; mass += row[c]; });
      return mass ? sum / mass : (rows.length - 1) / 2;
    });
    return ids.sort((a, b) => means[a] - means[b] || a - b);
  }
  const cost = ids.map(c => ids.map(d => {
    let right = rows.reduce((sum, row) => sum + row[c], 0), total = 0;
    for (const row of rows) {
      right -= row[c];
      total += row[d] * right;
    }
    return total;
  }));
  const size = 1 << n;
  const best = new Float64Array(size).fill(Infinity);
  const last = new Int8Array(size);
  best[0] = 0;
  for (let mask = 1; mask < size; mask++) {
    for (const j of ids) {
      if (!(mask & (1 << j))) continue;
      const rest = mask ^ (1 << j);
      let add = 0;
      for (const i of ids) if (rest & (1 << i)) add += cost[i][j];
      if (best[rest] + add < best[mask]) {
        best[mask] = best[rest] + add;
        last[mask] = j;
      }
    }
  }
  const order: number[] = [];
  for (let mask = size - 1; mask; mask ^= 1 << last[mask]) order.unshift(last[mask]);
  return order;
}

function ranks(order: number[]) {
  const rank: number[] = [];
  order.forEach((item, i) => { rank[item] = i; });
  return rank;
}

export function bandRanks(positions: Point[], codeCount: number, bridges: Tie[]) {
  const [mx, my] = positions.length ? centre(positions) : [0, 0];
  let xx = 0, xy = 0, yy = 0;
  for (const [x, y] of positions) {
    xx += (x - mx) ** 2;
    xy += (x - mx) * (y - my);
    yy += (y - my) ** 2;
  }
  const angle = Math.atan2(2 * xy, xx - yy) / 2;
  const along = positions.map(([x, y]) => (x - mx) * Math.cos(angle) + (y - my) * Math.sin(angle));
  const order = positions.map((_, i) => i).sort((a, b) => along[a] - along[b] || a - b);
  const weights = positions.map(() => Array<number>(codeCount).fill(0));
  for (const [p, c, w] of bridges) weights[p][c] = w;
  return { people: ranks(order), codes: ranks(codeOrder(order.map(i => weights[i]), codeCount)) };
}
