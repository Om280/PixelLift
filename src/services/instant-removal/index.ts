// Colour-based ("instant") background removal for simple backdrops. Pure typed-array code with
// no DOM access, so it runs in a Web Worker as well as in tests.
import type {
  AlphaMask,
  BackgroundAnalysis,
  RGB,
  Selection,
  SolidRemovalOptions,
  SolidRemovalResult,
  WandOptions,
} from './types'

export type * from './types'

export const DEFAULT_TOLERANCE = 30
export const DEFAULT_FEATHER = 1

/** Maps the 0–100 UI tolerance to a CIELAB ΔE threshold (2–52). */
const deltaE = (tolerance: number) => 2 + Math.min(100, Math.max(0, tolerance)) * 0.5

// ---------- sRGB → CIELAB via lookup tables (no per-pixel pow/cbrt) ----------

const LIN = new Float32Array(256)
for (let i = 0; i < 256; i++) {
  const c = i / 255
  LIN[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}
const F_SIZE = 4096
// Two spare entries: inputs are never negative and overshoot 1 only by float rounding,
// so the lookup needs no clamping.
const F = new Float32Array(F_SIZE + 2)
for (let i = 0; i < F.length; i++) {
  const t = i / F_SIZE
  F[i] = t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116
}
const f = (t: number) => F[(t * F_SIZE + 0.5) | 0]

/** Scratch output of `lab()`; read immediately, never kept. */
const LAB = new Float32Array(3)
function lab(r: number, g: number, b: number): Float32Array {
  const lr = LIN[r], lg = LIN[g], lb = LIN[b]
  const fx = f((0.4124564 * lr + 0.3575761 * lg + 0.1804375 * lb) / 0.95047)
  const fy = f(0.2126729 * lr + 0.7151522 * lg + 0.072175 * lb)
  const fz = f((0.0193339 * lr + 0.119192 * lg + 0.9503041 * lb) / 1.08883)
  LAB[0] = 116 * fy - 16
  LAB[1] = 500 * (fx - fy)
  LAB[2] = 200 * (fy - fz)
  return LAB
}

// ---------- background model: quadratic colour field fitted to the border ring ----------
// A quadratic in (u, v) per Lab channel covers flat backdrops, studio sweeps and vignettes,
// so the fill can compare every pixel to the backdrop colour *expected at that spot*.

const TERMS = 6 // 1, u, v, u², v², uv
const INLIER_DE = 7 // border residual above this (ΔE) counts as "not backdrop"
const TRANSPARENT = 16

interface BgModel {
  coef: Float64Array // 3 channels × TERMS
  inlierFrac: number
  transparentFrac: number
  spread: number // ΔE range of the fitted field across the frame
  bgColor: RGB
  medianResidual: number
}

function ringWidth(w: number, h: number) {
  return Math.max(2, Math.min(8, Math.round(Math.min(w, h) * 0.01)))
}

function terms(u: number, v: number, out: Float64Array) {
  out[0] = 1; out[1] = u; out[2] = v; out[3] = u * u; out[4] = v * v; out[5] = u * v
}

function evalModel(coef: Float64Array, u: number, v: number, out: Float64Array) {
  const uu = u * u, vv = v * v, uv = u * v
  for (let c = 0; c < 3; c++) {
    const k = c * TERMS
    out[c] = coef[k] + coef[k + 1] * u + coef[k + 2] * v + coef[k + 3] * uu + coef[k + 4] * vv + coef[k + 5] * uv
  }
}

/** Solves the TERMS×TERMS system in place (Gaussian elimination with partial pivoting). */
function solve(m: Float64Array, rhs: Float64Array, out: Float64Array, o: number) {
  const n = TERMS
  const a = Float64Array.from(m), b = Float64Array.from(rhs)
  for (let i = 0; i < n; i++) a[i * n + i] += 1e-9 // keeps degenerate rings (tiny images) solvable
  for (let col = 0; col < n; col++) {
    let piv = col
    for (let r = col + 1; r < n; r++) if (Math.abs(a[r * n + col]) > Math.abs(a[piv * n + col])) piv = r
    if (piv !== col) {
      for (let k = 0; k < n; k++) { const t = a[col * n + k]; a[col * n + k] = a[piv * n + k]; a[piv * n + k] = t }
      const t = b[col]; b[col] = b[piv]; b[piv] = t
    }
    const p = a[col * n + col]
    for (let r = col + 1; r < n; r++) {
      const fct = a[r * n + col] / p
      if (fct === 0) continue
      for (let k = col; k < n; k++) a[r * n + k] -= fct * a[col * n + k]
      b[r] -= fct * b[col]
    }
  }
  for (let r = n - 1; r >= 0; r--) {
    let s = b[r]
    for (let k = r + 1; k < n; k++) s -= a[r * n + k] * out[o + k]
    out[o + r] = s / a[r * n + r]
  }
}

function median(values: Float32Array, count: number) {
  if (count === 0) return 0
  const s = values.slice(0, count).sort()
  return s[count >> 1]
}

function constantModel(rgb: RGB): Float64Array {
  const coef = new Float64Array(3 * TERMS)
  const l = lab(rgb[0], rgb[1], rgb[2])
  for (let c = 0; c < 3; c++) coef[c * TERMS] = l[c]
  return coef
}

function fitModel(img: ImageData): BgModel {
  const { width: W, height: H, data } = img
  const w = ringWidth(W, H)
  const maxN = Math.min(W * H, 2 * w * (W + H))
  const U = new Float32Array(maxN), V = new Float32Array(maxN)
  const Ls = new Float32Array(maxN), As = new Float32Array(maxN), Bs = new Float32Array(maxN)
  const idx = new Int32Array(maxN)
  let n = 0, total = 0, transparent = 0, seen = 0
  const step = Math.max(1, Math.ceil(maxN / 20000)) // a sample of the ring is plenty for 18 coefficients
  const su = W > 1 ? 2 / (W - 1) : 0, sv = H > 1 ? 2 / (H - 1) : 0
  for (let y = 0; y < H; y++) {
    const full = y < w || y >= H - w
    for (let x = 0; x < W; x++) {
      if (!full && x === w) x = Math.max(x, W - w) // jump over the interior
      if (seen++ % step) continue
      const p = (y * W + x) * 4
      total++
      if (data[p + 3] < TRANSPARENT) { transparent++; continue }
      const l = lab(data[p], data[p + 1], data[p + 2])
      U[n] = x * su - 1; V[n] = y * sv - 1
      Ls[n] = l[0]; As[n] = l[1]; Bs[n] = l[2]; idx[n] = p
      n++
    }
  }

  const coef = new Float64Array(3 * TERMS)
  const resid = new Float32Array(n)
  const inlier = new Uint8Array(n).fill(1)
  const t = new Float64Array(TERMS), m = new Float64Array(TERMS * TERMS), est = new Float64Array(3)
  const rhs = [new Float64Array(TERMS), new Float64Array(TERMS), new Float64Array(TERMS)]
  const scratch = new Float32Array(n)
  // Iteratively reweighted fit: subject pixels touching the frame edge get dropped as outliers.
  for (let it = 0; it < 4 && n > 0; it++) {
    m.fill(0); rhs[0].fill(0); rhs[1].fill(0); rhs[2].fill(0)
    let used = 0
    for (let i = 0; i < n; i++) {
      if (!inlier[i]) continue
      used++
      terms(U[i], V[i], t)
      for (let r = 0; r < TERMS; r++) {
        const tr = t[r]
        for (let k = 0; k < TERMS; k++) m[r * TERMS + k] += tr * t[k]
        rhs[0][r] += tr * Ls[i]; rhs[1][r] += tr * As[i]; rhs[2][r] += tr * Bs[i]
      }
    }
    if (used < TERMS * 2) break
    for (let c = 0; c < 3; c++) solve(m, rhs[c], coef, c * TERMS)
    let k = 0
    for (let i = 0; i < n; i++) {
      evalModel(coef, U[i], V[i], est)
      const dl = Ls[i] - est[0], da = As[i] - est[1], db = Bs[i] - est[2]
      resid[i] = Math.sqrt(dl * dl + da * da + db * db)
      if (inlier[i]) scratch[k++] = resid[i]
    }
    const thr = Math.max(4, 3 * median(scratch, k))
    for (let i = 0; i < n; i++) inlier[i] = resid[i] <= thr ? 1 : 0
  }

  let good = 0, sr = 0, sg = 0, sb = 0, k = 0
  for (let i = 0; i < n; i++) {
    if (resid[i] > INLIER_DE) continue
    good++
    scratch[k++] = resid[i]
    sr += data[idx[i]]; sg += data[idx[i] + 1]; sb += data[idx[i] + 2]
  }
  if (good === 0) {
    for (let i = 0; i < n; i++) { sr += data[idx[i]]; sg += data[idx[i] + 1]; sb += data[idx[i] + 2] }
    good = Math.max(1, n)
  }

  // Field spread: largest ΔE between the field at the corners and the centre.
  const pts = [-1, -1, 1, -1, -1, 1, 1, 1, 0, 0]
  const samples = new Float64Array(15)
  for (let i = 0; i < 5; i++) {
    evalModel(coef, pts[i * 2], pts[i * 2 + 1], est)
    samples.set(est, i * 3)
  }
  let spread = 0
  for (let i = 0; i < 5; i++) for (let j = i + 1; j < 5; j++) {
    const dl = samples[i * 3] - samples[j * 3], da = samples[i * 3 + 1] - samples[j * 3 + 1], db = samples[i * 3 + 2] - samples[j * 3 + 2]
    spread = Math.max(spread, Math.sqrt(dl * dl + da * da + db * db))
  }

  return {
    coef,
    inlierFrac: n ? (k / n) : 0,
    transparentFrac: total ? transparent / total : 0,
    spread,
    bgColor: [Math.round(sr / good), Math.round(sg / good), Math.round(sb / good)],
    medianResidual: median(scratch, k),
  }
}

function colourName(rgb: RGB) {
  const [L, a, b] = lab(rgb[0], rgb[1], rgb[2])
  const chroma = Math.hypot(a, b)
  if (chroma < 12) return L > 88 ? 'white' : L < 18 ? 'black' : 'grey'
  const h = (Math.atan2(b, a) * 180) / Math.PI + (b < 0 ? 360 : 0)
  if (h < 50 || h >= 350) return 'red'
  if (h < 85) return 'orange'
  if (h < 115) return 'yellow'
  if (h < 180) return 'green'
  if (h < 230) return 'cyan'
  if (h < 315) return 'blue'
  return 'purple'
}

export function analyzeBackground(img: ImageData): BackgroundAnalysis {
  const model = fitModel(img)
  if (model.transparentFrac >= 0.9) {
    return { simple: true, bgColor: model.bgColor, confidence: 1, reason: 'Background is already transparent' }
  }
  const confidence = Math.max(0, Math.min(1, model.inlierFrac * (1 - model.medianResidual / (INLIER_DE * 2))))
  const simple = model.inlierFrac >= 0.8
  const name = colourName(model.bgColor)
  let reason: string
  if (!simple) {
    reason = model.inlierFrac >= 0.5
      ? 'Subject covers much of the frame edge, AI recommended'
      : 'Busy background, AI recommended'
  } else if (model.spread < 4) {
    reason = name === 'green' ? 'Green screen backdrop' : `Solid ${name} backdrop`
  } else {
    reason = `Smooth ${name} gradient backdrop`
  }
  return { simple, bgColor: model.bgColor, confidence, reason }
}

/** Distance-map units per ΔE. One byte per pixel keeps the hot loops cache-friendly. */
const Q = 3

/** Per-pixel ΔE·Q from the backdrop field (clamped to 255). Transparent pixels count as backdrop. */
function distanceMap(img: ImageData, coef: Float64Array): Uint8Array {
  const { width: W, height: H, data } = img
  const d = new Uint8Array(W * H)
  const su = W > 1 ? 2 / (W - 1) : 0, sv = H > 1 ? 2 / (H - 1) : 0
  const rowC = new Float64Array(9) // per row: c0 + c1·u + c2·u² for L, a, b
  for (let y = 0; y < H; y++) {
    const v = y * sv - 1
    for (let c = 0; c < 3; c++) {
      const k = c * TERMS
      rowC[c * 3] = coef[k] + coef[k + 2] * v + coef[k + 4] * v * v
      rowC[c * 3 + 1] = coef[k + 1] + coef[k + 5] * v
      rowC[c * 3 + 2] = coef[k + 3]
    }
    for (let x = 0, i = y * W, p = i * 4; x < W; x++, i++, p += 4) {
      if (data[p + 3] < TRANSPARENT) continue
      const u = x * su - 1, uu = u * u
      // lab() inlined: this loop runs once per pixel and dominates the cost.
      const lr = LIN[data[p]], lg = LIN[data[p + 1]], lb = LIN[data[p + 2]]
      const fx = f((0.4124564 * lr + 0.3575761 * lg + 0.1804375 * lb) / 0.95047)
      const fy = f(0.2126729 * lr + 0.7151522 * lg + 0.072175 * lb)
      const fz = f((0.0193339 * lr + 0.119192 * lg + 0.9503041 * lb) / 1.08883)
      const dl = 116 * fy - 16 - (rowC[0] + rowC[1] * u + rowC[2] * uu)
      const da = 500 * (fx - fy) - (rowC[3] + rowC[4] * u + rowC[5] * uu)
      const db = 200 * (fy - fz) - (rowC[6] + rowC[7] * u + rowC[8] * uu)
      const q = Q * Math.sqrt(dl * dl + da * da + db * db) + 0.5
      d[i] = q < 255 ? q | 0 : 255 // explicit int: storing a float into a Uint8Array is slow
    }
  }
  return d
}

const KEPT = 0, REMOVED = 1, BAND = 2, CHECKED = 3, POCKET = 4

/** 4-connected BFS from the REMOVED pixels already in queue[0..tail). */
function grow(d: Uint8Array, state: Uint8Array, queue: Int32Array, tail: number, W: number, H: number, T: number, S: number) {
  let head = 0
  const hard = T + S, N = W * H
  // No column test: i +- 1 may wrap between the left and right frame columns, but every frame
  // pixel within T is already a seed, so a wrap can at most mark a frame pixel as BAND.
  // BAND: soft edge, partially transparent, but it does not spread the fill further.
  while (head < tail) {
    const i = queue[head++]
    let j = i - 1
    if (j >= 0 && state[j] !== REMOVED) {
      if (d[j] <= T) { state[j] = REMOVED; queue[tail++] = j } else if (d[j] <= hard) state[j] = BAND
    }
    j = i + 1
    if (j < N && state[j] !== REMOVED) {
      if (d[j] <= T) { state[j] = REMOVED; queue[tail++] = j } else if (d[j] <= hard) state[j] = BAND
    }
    j = i - W
    if (j >= 0 && state[j] !== REMOVED) {
      if (d[j] <= T) { state[j] = REMOVED; queue[tail++] = j } else if (d[j] <= hard) state[j] = BAND
    }
    j = i + W
    if (j < N && state[j] !== REMOVED) {
      if (d[j] <= T) { state[j] = REMOVED; queue[tail++] = j } else if (d[j] <= hard) state[j] = BAND
    }
  }
}

function boxBlur(src: Uint8ClampedArray, W: number, H: number, r: number, tmp: Uint16Array, col: Uint32Array) {
  const div = (2 * r + 1) ** 2
  for (let y = 0; y < H; y++) {
    const o = y * W
    let s = 0
    for (let k = -r; k <= r; k++) s += src[o + Math.min(W - 1, Math.max(0, k))]
    for (let x = 0; x < W; x++) {
      tmp[o + x] = s
      s += src[o + Math.min(W - 1, x + r + 1)] - src[o + Math.max(0, x - r)]
    }
  }
  // Vertical pass with running column sums, walked row by row to stay cache-friendly.
  col.fill(0)
  for (let k = -r; k <= r; k++) {
    const o = Math.min(H - 1, Math.max(0, k)) * W
    for (let x = 0; x < W; x++) col[x] += tmp[o + x]
  }
  for (let y = 0; y < H; y++) {
    const o = y * W, add = Math.min(H - 1, y + r + 1) * W, sub = Math.max(0, y - r) * W
    for (let x = 0; x < W; x++) {
      src[o + x] = col[x] / div
      col[x] += tmp[add + x] - tmp[sub + x]
    }
  }
}

export function removeSolidBackground(img: ImageData, opts: SolidRemovalOptions): SolidRemovalResult {
  const { width: W, height: H } = img
  const N = W * H
  const T = deltaE(opts.tolerance) * Q // thresholds in distance-map units
  const S = Math.max(3, deltaE(opts.tolerance) * 0.6) * Q
  const coef = opts.bgColor ? constantModel(opts.bgColor) : fitModel(img).coef
  const d = distanceMap(img, coef)
  const state = new Uint8Array(N)
  const queue = new Int32Array(N)

  // Seeds: every pixel of the 1px frame edge that matches the backdrop.
  let tail = 0, edge = 0
  const seed = (i: number) => {
    edge++
    if (state[i] !== REMOVED && d[i] <= T) { state[i] = REMOVED; queue[tail++] = i }
  }
  for (let x = 0; x < W; x++) { seed(x); if (H > 1) seed((H - 1) * W + x) }
  for (let y = 1; y < H - 1; y++) { seed(y * W); if (W > 1) seed(y * W + W - 1) }
  const seeded = tail / Math.max(1, edge)
  grow(d, state, queue, tail, W, H, T, S)

  // Enclosed pockets (mug handle, letter counters): tight colour match and reasonably large, but
  // not a big share of the subject, which is more likely a bg-coloured part of the subject itself.
  let kept = 0
  for (let i = 0; i < N; i++) if (state[i] === KEPT) kept++
  const tight = T * 0.5
  const minPocket = Math.max(32, N * 0.0002), maxPocket = kept * 0.4
  let pocketCount = 0
  for (let s = 0; s < N; s++) {
    if (state[s] !== KEPT || d[s] > tight) continue
    let head = 0, t2 = 0
    state[s] = CHECKED; queue[t2++] = s
    while (head < t2) {
      const i = queue[head++], x = i % W
      if (x > 0 && state[i - 1] === KEPT && d[i - 1] <= tight) { state[i - 1] = CHECKED; queue[t2++] = i - 1 }
      if (x < W - 1 && state[i + 1] === KEPT && d[i + 1] <= tight) { state[i + 1] = CHECKED; queue[t2++] = i + 1 }
      if (i >= W && state[i - W] === KEPT && d[i - W] <= tight) { state[i - W] = CHECKED; queue[t2++] = i - W }
      if (i + W < N && state[i + W] === KEPT && d[i + W] <= tight) { state[i + W] = CHECKED; queue[t2++] = i + W }
    }
    if (t2 >= minPocket && t2 <= maxPocket) {
      for (let k = 0; k < t2; k++) state[queue[k]] = POCKET
      pocketCount += t2
    }
  }
  tail = 0
  for (let i = 0; i < N; i++) {
    const st = state[i]
    if (st === CHECKED) state[i] = KEPT
    else if (st === POCKET) { state[i] = REMOVED; queue[tail++] = i }
  }
  if (pocketCount) grow(d, state, queue, tail, W, H, T, S)

  const alpha: AlphaMask = new Uint8ClampedArray(N)
  for (let i = 0; i < N; i++) {
    const s = state[i]
    alpha[i] = s === REMOVED ? 0 : s === BAND ? (255 * (d[i] - T)) / S : 255
  }

  // Leak check: a real subject edge jumps well past the threshold within a couple of pixels.
  // When most of the cut line barely clears it, the fill probably crept into the subject.
  let boundary = 0, weak = 0
  const strong = Math.min(255, T * 2) // a saturated distance is a strong edge
  for (let y = 0; y < H; y++) {
    for (let x = 0, i = y * W; x < W; x++, i++) {
      if (state[i] !== KEPT) continue
      const touches =
        (x > 0 && state[i - 1] !== KEPT) || (x < W - 1 && state[i + 1] !== KEPT) ||
        (y > 0 && state[i - W] !== KEPT) || (y < H - 1 && state[i + W] !== KEPT)
      if (!touches) continue
      boundary++
      let m = d[i]
      if (x > 1) m = Math.max(m, d[i - 2])
      if (x < W - 2) m = Math.max(m, d[i + 2])
      if (y > 1) m = Math.max(m, d[i - 2 * W])
      if (y < H - 2) m = Math.max(m, d[i + 2 * W])
      if (m < strong) weak++
    }
  }
  const weakFrac = boundary ? weak / boundary : 0

  const r = Math.round(Math.min(8, Math.max(0, opts.feather)))
  if (r > 0) {
    const tmp = new Uint16Array(N), col = new Uint32Array(W)
    boxBlur(alpha, W, H, r, tmp, col)
  }

  let sum = 0
  for (let i = 0; i < N; i++) sum += alpha[i]
  const removedFraction = N ? 1 - sum / (255 * N) : 0
  const trustworthy = removedFraction >= 0.03 && removedFraction <= 0.97 && seeded >= 0.4 && weakFrac <= 0.4

  return { alpha, removedFraction, trustworthy }
}

export function magicWand(img: ImageData, x: number, y: number, opts: WandOptions): Selection {
  const { width: W, height: H, data } = img
  const N = W * H
  const sel: Selection = new Uint8Array(N)
  x = Math.floor(x); y = Math.floor(y)
  if (x < 0 || y < 0 || x >= W || y >= H) return sel
  const T = deltaE(opts.tolerance)
  const T2 = T * T
  const s = (y * W + x) * 4
  const seed = lab(data[s], data[s + 1], data[s + 2])
  const sL = seed[0], sA = seed[1], sB = seed[2]
  const match = (i: number) => {
    const p = i * 4
    const l = lab(data[p], data[p + 1], data[p + 2])
    const dl = l[0] - sL, da = l[1] - sA, db = l[2] - sB
    return dl * dl + da * da + db * db <= T2
  }
  if (!opts.contiguous) {
    for (let i = 0; i < N; i++) if (match(i)) sel[i] = 1
    return sel
  }
  // 2 = visited but not matching, cleared at the end.
  const queue = new Int32Array(N)
  let head = 0, tail = 0
  const start = y * W + x
  sel[start] = 1; queue[tail++] = start
  const visit = (j: number) => {
    if (sel[j]) return
    if (match(j)) { sel[j] = 1; queue[tail++] = j } else sel[j] = 2
  }
  while (head < tail) {
    const i = queue[head++], cx = i % W
    if (cx > 0) visit(i - 1)
    if (cx < W - 1) visit(i + 1)
    if (i >= W) visit(i - W)
    if (i + W < N) visit(i + W)
  }
  for (let i = 0; i < N; i++) if (sel[i] === 2) sel[i] = 0
  return sel
}

export function applyCutout(img: ImageData, alpha: AlphaMask, bgColor?: RGB): ImageData {
  const { width: W, height: H, data } = img
  if (alpha.length !== W * H) throw new Error(`Mask size ${alpha.length} does not match ${W}×${H}`)
  const out = new Uint8ClampedArray(data)
  for (let i = 0, p = 0; i < alpha.length; i++, p += 4) {
    const a = alpha[i]
    out[p + 3] = (data[p + 3] * a) / 255
    if (bgColor && a > 0 && a < 255) {
      // Unmix the backdrop: I = a·C + (1−a)·B  ⇒  C = (I − (1−a)·B) / a
      const af = a / 255, inv = 1 - af
      out[p] = (data[p] - inv * bgColor[0]) / af
      out[p + 1] = (data[p + 1] - inv * bgColor[1]) / af
      out[p + 2] = (data[p + 2] - inv * bgColor[2]) / af
    }
  }
  return makeImageData(out, W, H)
}

function makeImageData(data: Uint8ClampedArray<ArrayBuffer>, width: number, height: number): ImageData {
  // Workers and browsers have ImageData; plain Node (scripts) gets a structurally equal object.
  return typeof ImageData === 'function'
    ? new ImageData(data, width, height)
    : ({ data, width, height, colorSpace: 'srgb' } as ImageData)
}
