/**
 * rENA 0.3.1 uses prcomp(center = FALSE, tol = 0). With fewer units than
 * edges, the economy SVD can retain a tiny, positive last singular value.
 * Its direction is immaterial in the source fit, but can explain variance
 * on new rows. Taking the first m columns of jENA's square Jacobi rotation
 * picks a different vector in the null space.
 *
 * Recover only the subspace used in the denominator. The right Householder
 * reflectors of the rectangular reduction span it, irrespective of rotations
 * in the final square SVD. This follows the unblocked LAPACK 3.12 DGESDD
 * paths 3t (LQ) and 5t (lower bidiagonal) of the R 4.4.2 arm64 reference.
 * The chosen near-null direction is specific to that arithmetic.
 */

// Reproduce one binary64 rounding of a*b+c as in the reference BLAS.
// The entries are bounded, normalized ENA weights and their reflectors.
// Use integers for the exact product and sum, then round once, in Number().
function multiplyAdd(a: number, b: number, c: number) {
  if (a === 0 || b === 0 || c === 0) return a * b + c;
  const [x, i] = parts(a), [y, j] = parts(b), [z, k] = parts(c);
  const exponent = Math.min(i + j, k);
  const sum = (x * y << BigInt(i + j - exponent)) + (z << BigInt(k - exponent));
  return Number(sum) * 2 ** exponent;
}

const bits = new DataView(new ArrayBuffer(8));
const fraction = BigInt(52);
const leading = BigInt(1) << fraction;
function parts(value: number): [bigint, number] {
  bits.setFloat64(0, Math.abs(value));
  const word = bits.getBigUint64(0);
  const exponent = Number(word >> fraction);
  const significand = (word & (leading - BigInt(1))) + (exponent ? leading : BigInt(0));
  return [value < 0 ? -significand : significand, Math.max(1, exponent) - 1075];
}

function reflector(x: number[]) {
  const first = x[0];
  const tail = Math.sqrt(x.slice(1).reduce((sum, v) => multiplyAdd(v, v, sum), 0));
  x[0] = 1;
  if (tail === 0) return { vector: x, tau: 0, pivot: first };
  const high = Math.max(Math.abs(first), tail);
  const ratio = Math.min(Math.abs(first), tail) / high;
  const pivot = (first < 0 || Object.is(first, -0) ? high : -high) * Math.sqrt(multiplyAdd(ratio, ratio, 1));
  const scale = 1 / (first - pivot);
  for (let i = 1; i < x.length; i++) x[i] *= scale;
  return { vector: x, tau: (pivot - first) / pivot, pivot };
}

/** Edge-by-retained-dimension basis, null for full width, undefined if unavailable. */
export function senaRetainedSvdBasis(weights: number[][]): number[][] | null | undefined {
  const m = weights.length, n = weights[0]?.length ?? 0;
  if (!m || !n) return undefined;
  if (m >= n) return null;

  // rENA center_data_c averages nonzero rows using Armadillo's two sums.
  const signal = weights.filter(row => row.some(x => x !== 0));
  if (!signal.length) return undefined;
  const center = weights[0].map((_, j) => {
    let even = 0, odd = 0;
    for (let i = 0; i < signal.length; i += 2) {
      even += signal[i][j];
      if (i + 1 < signal.length) odd += signal[i + 1][j];
    }
    return (even + odd) / signal.length;
  });
  const a = weights.map(row => row.some(x => x !== 0) ? row.map((x, j) => x - center[j]) : row.slice());
  const right = [];
  const useLq = n >= Math.floor(11 * m / 6);
  for (let k = 0; k < m; k++) {
    const r = reflector(a[k].slice(k));
    // tol=0 discards exact zero singular values. A full m-dimensional
    // projection would be misleading if the factor is exactly singular.
    if (r.pivot === 0) return undefined;
    right.push(r);
    for (let i = k + 1; i < m; i++) {
      const dot = r.vector.reduce((sum, x, j) => multiplyAdd(x, a[i][k + j], sum), 0);
      for (let j = k; j < n; j++) a[i][j] = multiplyAdd(dot, -r.tau * r.vector[j - k], a[i][j]);
    }
    if (useLq || k + 1 === m) continue;
    const left = reflector(a.slice(k + 1).map(row => row[k]));
    for (let j = k + 1; j < n; j++) {
      const dot = left.vector.reduce((sum, x, i) => multiplyAdd(x, a[k + 1 + i][j], sum), 0);
      for (let i = k + 1; i < m; i++) a[i][j] = multiplyAdd(-left.tau * dot, left.vector[i - k - 1], a[i][j]);
    }
  }

  // Reconstruct only the first m columns. No further basis selection occurs
  // here, so ordinary binary64 arithmetic suffices.
  const basis = Array.from({ length: n }, (_, i) => Array.from({ length: m }, (_, j) => Number(i === j)));
  for (let k = m - 1; k >= 0; k--) {
    const { vector, tau } = right[k];
    for (let j = k; j < m; j++) {
      const dot = vector.reduce((sum, x, i) => sum + x * basis[k + i][j], 0);
      for (let i = k; i < n; i++) basis[i][j] -= tau * dot * vector[i - k];
    }
  }
  return basis;
}
