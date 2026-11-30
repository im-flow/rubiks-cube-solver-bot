// Rubik's Cube solver — an original two-phase IDA* solver.
// One program answers a set of 10 cubes in one run: node /bot/main.ts reads
// /input/<id>/cube.txt and writes /output/<id>/solution.txt for each id.
// Deterministic: searches are bounded by node counts, never by the clock;
// no randomness, no wall-clock reads, no files outside /input and /output.
// Method: Kociemba-style two-phase search over cubie coordinates, with
// pruning tables generated at run time by breadth-first search, run on
// three phase axes (U/D, R/L, F/B) and kept at the shortest length found.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';
// Corner slots URF UFL ULB UBR DFR DLF DBL DRB; edge slots
// UR UF UL UB DR DF DL DB FR FL BL BR.
const f = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The six clockwise quarter turns as cubie tables. A move is applied to a
// state S as: cp'[i] = cp[m.cp[i]], co'[i] = (co[m.cp[i]] + m.co[i]) % 3,
// ep'[i] = ep[m.ep[i]], eo'[i] = (eo[m.ep[i]] + m.eo[i]) % 2.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// Compose moves A then B (apply A, then B) into one move table.
function composeMove(A, B) {
  const cp = new Array(8); const co = new Array(8);
  const ep = new Array(12); const eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[i] = A.cp[B.cp[i]]; co[i] = (A.co[B.cp[i]] + B.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[i] = A.ep[B.ep[i]]; eo[i] = (A.eo[B.ep[i]] + B.eo[i]) % 2; }
  return { cp, co, ep, eo };
}
// The 18 moves: move m = face*3 + power (0 quarter, 1 half, 2 counter-quarter).
const MOVES = [];
for (let f = 0; f < 6; f++) {
  let acc = BASIC[f];
  MOVES.push(acc);
  acc = composeMove(acc, BASIC[f]); MOVES.push(acc);
  acc = composeMove(acc, BASIC[f]); MOVES.push(acc);
}
const INV = [];
for (let f = 0; f < 6; f++) for (let p = 0; p < 3; p++) INV.push(f * 3 + (2 - p));
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
// G1 moves (phase 2): U, U2, U', D, D2, D', R2, L2, F2, B2.
const G1 = [0, 1, 2, 9, 10, 11, 13, 16, 7, 4].sort((a, b) => a - b);
const OPP = [3, 4, 5, 0, 1, 2]; // opposite face of each face

// ---------- facelet string <-> cubie state ----------
function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8); const co = new Array(8);
  const ep = new Array(12); const eo = new Array(12);
  const seenC = new Set(); const seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const c1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const c2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === c1 && cc[2] === c2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j); cp[i] = j; co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]]; const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j); ep[i] = j; eo[i] = o;
  }
  return { cp, co, ep, eo };
}
function toFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}

// ---------- coordinates ----------
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const BINOM = [];
for (let n = 0; n <= 12; n++) { BINOM.push([]); for (let k = 0; k <= 12; k++) BINOM[n][k] = (k < 0 || k > n) ? 0 : (k === 0 || k === n) ? 1 : BINOM[n - 1][k - 1] + BINOM[n - 1][k]; }
const encTwist = (co) => { let t = 0; for (let i = 6; i >= 0; i--) t = t * 3 + co[i]; return t; };
const decTwist = (t, co) => { let s = 0; for (let i = 0; i < 7; i++) { co[i] = t % 3; s += co[i]; t = (t / 3) | 0; } co[7] = (3 - (s % 3)) % 3; };
const encFlip = (eo) => { let t = 0; for (let i = 10; i >= 0; i--) t = t * 2 + eo[i]; return t; };
const decFlip = (t, eo) => { let s = 0; for (let i = 0; i < 11; i++) { eo[i] = t % 2; s += eo[i]; t = (t / 2) | 0; } eo[11] = s % 2; };
function encSlice(ep) {
  const p = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) p.push(i);
  return BINOM[p[0]][1] + BINOM[p[1]][2] + BINOM[p[2]][3] + BINOM[p[3]][4];
}
function decSlice(t, isSl) {
  for (let i = 0; i < 12; i++) isSl[i] = 0;
  let rem = t;
  for (let k = 4; k >= 1; k--) {
    let n = k - 1;
    while (BINOM[n + 1][k] <= rem) n++;
    isSl[n] = 1; rem -= BINOM[n][k];
  }
}
function encPerm(p, n) {
  let idx = 0;
  for (let i = 0; i < n; i++) { let c = 0; for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++; idx = idx * (n - i) + c; }
  return idx;
}
function decPerm(idx, p, n) {
  const avail = [];
  for (let v = 0; v < n; v++) avail.push(v);
  for (let i = 0; i < n; i++) {
    const fac = FACT[n - 1 - i];
    const c = (idx / fac) | 0;
    idx -= c * fac;
    p[i] = avail[c];
    avail.splice(c, 1);
  }
}


// ---------- coordinate move tables (built once, deterministically) ----------
const NTW = 2187; const NFL = 2048; const NSL = 495; const NCP = 40320; const NEP = 40320; const NSP = 24;
const SL_SOLVED = encSlice([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
function encSliceBool(isSl) {
  const p = [];
  for (let i = 0; i < 12; i++) if (isSl[i]) p.push(i);
  return BINOM[p[0]][1] + BINOM[p[1]][2] + BINOM[p[2]][3] + BINOM[p[3]][4];
}
// G1 moves (phase 2): U, U2, U', F2, B2, D, D2, D', R2, L2 (defined above).
const IN_G1 = new Uint8Array(18);
for (const m of G1) IN_G1[m] = 1;
// Moves allowed after a move of face `last` (6 = none yet): no face twice
// running, opposite faces only in the order U D, R L, F B — that is, after
// a face, its opposite is allowed only when the opposite's index is larger,
// so U D is kept and D U is dropped (and likewise R L kept, L R dropped).
const NEXT1 = [];
const NEXT2 = [];
for (let last = 0; last <= 6; last++) {
  const a = []; const b = [];
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    const ok = last === 6 || (face !== last && !(face === OPP[last] && face < last));
    if (ok) a.push(m);
    if (IN_G1[m] && ok) b.push(m);
  }
  NEXT1.push(a); NEXT2.push(b);
}

let twistMove; let flipMove; let sliceMove; let cpMove; let epMove2; let spMove2;
// Combined pruning tables: phase 1 distances in (twist, slice) and
// (flip, slice); phase 2 distances in (corner perm, slice perm) and
// (UD-edge perm, slice perm). A combined table bounds the moves left far
// tighter than any single coordinate could, which is what makes the
// iterative-deepening search below fast enough.
let pSliceTwist; let pSliceFlip; let pCPSP; let pEPSP;
// Meet-in-the-middle table for phase 2: every G1 state within 6 moves of
// solved, keyed by (corner perm, UD-edge perm, slice perm), with the
// shortest canonical G1 path solved -> state encoded base-11 (digits =
// G1 index + 1). decodeSeq inverts a stored path into a solution.
let MITM;
const GIPOS = new Int8Array(18).fill(-1);
for (let gi = 0; gi < 10; gi++) GIPOS[G1[gi]] = gi;
function buildTables() {
  twistMove = new Uint16Array(NTW * 18);
  flipMove = new Uint16Array(NFL * 18);
  sliceMove = new Uint16Array(NSL * 18);
  cpMove = new Uint16Array(NCP * 18);
  epMove2 = new Uint16Array(NEP * 10);
  spMove2 = new Uint8Array(NSP * 10);
  const co = new Array(8); const nco = new Array(8);
  const eo = new Array(12); const neo = new Array(12);
  const isSl = new Array(12); const nisSl = new Array(12);
  const p8 = new Array(8); const np8 = new Array(8);
  const e8 = new Array(8); const ne8 = new Array(8);
  const s4 = new Array(4); const ns4 = new Array(4);
  for (let t = 0; t < NTW; t++) {
    decTwist(t, co);
    for (let m = 0; m < 18; m++) {
      const M = MOVES[m];
      for (let i = 0; i < 8; i++) nco[i] = (co[M.cp[i]] + M.co[i]) % 3;
      twistMove[t * 18 + m] = encTwist(nco);
    }
  }
  for (let t = 0; t < NFL; t++) {
    decFlip(t, eo);
    for (let m = 0; m < 18; m++) {
      const M = MOVES[m];
      for (let i = 0; i < 12; i++) neo[i] = (eo[M.ep[i]] + M.eo[i]) % 2;
      flipMove[t * 18 + m] = encFlip(neo);
    }
  }
  for (let t = 0; t < NSL; t++) {
    decSlice(t, isSl);
    for (let m = 0; m < 18; m++) {
      const M = MOVES[m];
      for (let i = 0; i < 12; i++) nisSl[i] = isSl[M.ep[i]];
      sliceMove[t * 18 + m] = encSliceBool(nisSl);
    }
  }
  for (let t = 0; t < NCP; t++) {
    decPerm(t, p8, 8);
    for (let m = 0; m < 18; m++) {
      const M = MOVES[m];
      for (let i = 0; i < 8; i++) np8[i] = p8[M.cp[i]];
      cpMove[t * 18 + m] = encPerm(np8, 8);
    }
  }
  for (let t = 0; t < NEP; t++) {
    decPerm(t, e8, 8);
    for (let gi = 0; gi < 10; gi++) {
      const M = MOVES[G1[gi]];
      for (let i = 0; i < 8; i++) ne8[i] = e8[M.ep[i]];
      epMove2[t * 10 + gi] = encPerm(ne8, 8);
    }
  }
  for (let t = 0; t < NSP; t++) {
    decPerm(t, s4, 4);
    for (let gi = 0; gi < 10; gi++) {
      const M = MOVES[G1[gi]];
      for (let i = 0; i < 4; i++) ns4[i] = s4[M.ep[8 + i] - 8];
      spMove2[t * 10 + gi] = encPerm(ns4, 4);
    }
  }
  // Phase-1 combined pruning: index = coord * NSL + slice.
  const ALL18 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
  const G1POS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
  pSliceTwist = bfsPair(NTW, NSL, twistMove, 18, ALL18, sliceMove, 18, ALL18, 0, SL_SOLVED);
  pSliceFlip = bfsPair(NFL, NSL, flipMove, 18, ALL18, sliceMove, 18, ALL18, 0, SL_SOLVED);
  // Phase-2 combined pruning: index = perm * NSP + slicePerm, G1 moves only.
  pCPSP = bfsPair(NCP, NSP, cpMove, 18, G1, spMove2, 10, G1POS, 0, 0);
  pEPSP = bfsPair(NEP, NSP, epMove2, 10, G1POS, spMove2, 10, G1POS, 0, 0);
  buildMITM();
}
// Meet-in-the-middle table for phase 2. Built once at start-up by
// iterative deepening from the solved state over the 10 G1 moves
// (canonical order: no face twice running, opposite faces in one order),
// recording the first — hence shortest — visit of each G1 state up to
// depth 6. A phase-2 state within 6 moves is then an O(1) lookup, and a
// state within 8 moves is found by one or two G1 moves plus a lookup,
// which makes the phase-2 distance exact instead of a loose lower bound.
function g1KeyAt(d) {
  const ae = d * 12;
  return (CPI[d] * 40320 + encPerm(SEP.slice(ae, ae + 8), 8)) * 24
    + encPerm(SEP.slice(ae + 8, ae + 12).map((v) => v - 8), 4);
}
function encSeqCode(seq) { let c = 1; for (const g of seq) c = c * 11 + (g + 1); return c; }
// Decode a stored code into the SOLUTION for its state. The table stores
// the path solved -> state, so the solution is its inverse: the moves in
// reverse order, each move inverted. (The base-11 digits come out last
// move first, which is already the solution's order.)
function decodeSeq(c) {
  const gs = [];
  while (c > 1) { const d = c % 11; gs.push(d - 1); c = (c - d) / 11; }
  return gs.map((g) => {
    const m = G1[g];
    return ((m / 3) | 0) * 3 + (m % 3 === 0 ? 2 : m % 3 === 2 ? 0 : 1);
  });
}
function seqLen(c) { let n = 0; while (c > 1) { c = (c - (c % 11)) / 11; n++; } return n; }
function buildMITM() {
  MITM = new Map();
  const solved = {
    cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
  setDepth0(solved);
  const seq = new Array(6);
  for (let d = 0; d <= 6; d++) {
    const rec = (depth, togo, lastFace) => {
      if (togo === 0) {
        const k = g1KeyAt(depth);
        if (!MITM.has(k)) MITM.set(k, encSeqCode(seq.slice(0, d)));
        return;
      }
      for (let gi = 0; gi < 10; gi++) {
        const m = G1[gi];
        const face = (m / 3) | 0;
        if (lastFace !== 6 && (face === lastFace || (face === OPP[lastFace] && face < lastFace))) continue;
        seq[depth] = gi;
        applyToDepth(depth, m);
        rec(depth + 1, togo - 1, face);
      }
    };
    rec(0, d, 6);
  }
}
// Is move m allowed right after a move of face lastFace (6 = none yet)?
function okAfter(lastFace, m) {
  if (lastFace === 6) return true;
  const f = (m / 3) | 0;
  return f !== lastFace && !(f === OPP[lastFace] && f < lastFace);
}
// Exact phase-2 distance (up to 8) for a G1 state, or null when it is
// larger. Returns {len, moves} with moves as move numbers.
function exactD2(cp, ep, sp, last) {
  const key = (a, b, c) => (a * 40320 + b) * 24 + c;
  let c = MITM.get(key(cp, ep, sp));
  if (c !== undefined) {
    const seq = decodeSeq(c);
    if (seq.length === 0 || okAfter(last, seq[0])) return { len: seq.length, moves: seq };
  }
  // One G1 move, then a table lookup (distance 7).
  for (const m of NEXT2[6]) {
    if (!okAfter(last, m)) continue;
    const gi = GIPOS[m];
    const cp1 = cpMove[cp * 18 + m]; const ep1 = epMove2[ep * 10 + gi]; const sp1 = spMove2[sp * 10 + gi];
    c = MITM.get(key(cp1, ep1, sp1));
    if (c !== undefined) {
      const seq = decodeSeq(c);
      if (seq.length === 0 || okAfter((m / 3) | 0, seq[0])) return { len: 1 + seq.length, moves: [m, ...seq] };
    }
  }
  // Two G1 moves, then a table lookup (distance 8).
  for (const m1 of NEXT2[6]) {
    if (!okAfter(last, m1)) continue;
    const gi1 = GIPOS[m1];
    const cp1 = cpMove[cp * 18 + m1]; const ep1 = epMove2[ep * 10 + gi1]; const sp1 = spMove2[sp * 10 + gi1];
    const f1 = (m1 / 3) | 0;
    for (const m2 of NEXT2[f1]) {
      const gi2 = GIPOS[m2];
      const cp2 = cpMove[cp1 * 18 + m2]; const ep2 = epMove2[ep1 * 10 + gi2]; const sp2 = spMove2[sp1 * 10 + gi2];
      c = MITM.get(key(cp2, ep2, sp2));
      if (c !== undefined) {
        const seq = decodeSeq(c);
        if (seq.length === 0 || okAfter((m2 / 3) | 0, seq[0])) return { len: 2 + seq.length, moves: [m1, m2, ...seq] };
      }
    }
  }
  return null;
}
// Breadth-first distances over pairs (a, b). Each coordinate moves by its
// own table: tableA[a * strideA + listA[k]] and tableB[b * strideB +
// listB[k]] for the k-th move of the shared move list.
function bfsPair(sizeA, sizeB, tableA, strideA, listA, tableB, strideB, listB, startA, startB) {
  const size = sizeA * sizeB;
  const dist = new Uint8Array(size).fill(255);
  const q = new Int32Array(size);
  let qh = 0; let qt = 0;
  const start = startA * sizeB + startB;
  dist[start] = 0; q[qt++] = start;
  while (qh < qt) {
    const s = q[qh++]; const d = dist[s] + 1;
    const a = (s / sizeB) | 0; const b = s % sizeB;
    for (let k = 0; k < listA.length; k++) {
      const ns = tableA[a * strideA + listA[k]] * sizeB + tableB[b * strideB + listB[k]];
      if (dist[ns] === 255) { dist[ns] = d; q[qt++] = ns; }
    }
  }
  return dist;
}

// ---------- whole-cube rotations (for the three phase axes) ----------
const FACE_VEC = {
  U: { n: [0, 1, 0], u: [0, 0, -1], r: [1, 0, 0] },
  R: { n: [1, 0, 0], u: [0, 1, 0], r: [0, 0, -1] },
  F: { n: [0, 0, 1], u: [0, 1, 0], r: [1, 0, 0] },
  D: { n: [0, -1, 0], u: [0, 0, 1], r: [1, 0, 0] },
  L: { n: [-1, 0, 0], u: [0, 1, 0], r: [0, 0, 1] },
  B: { n: [0, 0, -1], u: [0, 1, 0], r: [-1, 0, 0] },
};
const SLOT_POS = []; const SLOT_NOR = [];
for (let fi = 0; fi < 6; fi++) {
  const v = FACE_VEC[FACES[fi]];
  for (let row = 0; row < 3; row++) for (let col = 0; col < 3; col++) {
    const p = [0, 1, 2].map((k) => v.n[k] + (1 - row) * v.u[k] + (col - 1) * v.r[k]);
    SLOT_POS.push(p); SLOT_NOR.push(v.n);
  }
}
const SLOT_KEY = new Map();
for (let i = 0; i < 54; i++) SLOT_KEY.set(SLOT_POS[i] + '|' + SLOT_NOR[i], i);
const rotX90 = (v) => [v[0], -v[2], v[1]];
const rotY90 = (v) => [v[2], v[1], -v[0]];
const rotZ90 = (v) => [-v[1], v[0], v[2]];
const rotX270 = (v) => [v[0], v[2], -v[1]];
const identRot = (v) => [v[0], v[1], v[2]];
// Relabel a facelet string by a whole-cube rotation: the faces are renamed
// (a facelet of colour X becomes colour P(X), where P is the rotation's
// permutation of the face normals) and the facelet slots move with the
// rotation. A relabelled cube is still a valid cube, and its U/D axis is
// the original cube's axis that the rotation carries onto U/D. Also returns
// the move-face map: a move of face F in the relabelled cube is a move of
// face faceMap[F] in the original cube (same power; a proper rotation keeps
// clockwise clockwise).
function rotateCube(s, rot) {
  const letterPerm = {};
  for (let fi = 0; fi < 6; fi++) {
    const rn = rot(FACE_VEC[FACES[fi]].n);
    for (let gj = 0; gj < 6; gj++) {
      const m = FACE_VEC[FACES[gj]].n;
      if (rn[0] === m[0] && rn[1] === m[1] && rn[2] === m[2]) { letterPerm[FACES[fi]] = FACES[gj]; break; }
    }
  }
  const out = new Array(54);
  for (let i = 0; i < 54; i++) {
    const j = SLOT_KEY.get(rot(SLOT_POS[i]) + '|' + rot(SLOT_NOR[i]));
    out[j] = letterPerm[s[i]];
  }
  const faceMap = {};
  for (let fi = 0; fi < 6; fi++) {
    const n = FACE_VEC[FACES[fi]].n;
    for (let gj = 0; gj < 6; gj++) {
      const m = FACE_VEC[FACES[gj]].n;
      if (rot(m)[0] === n[0] && rot(m)[1] === n[1] && rot(m)[2] === n[2]) { faceMap[FACES[fi]] = FACES[gj]; break; }
    }
  }
  return { str: out.join(''), faceMap };
}
const AXES = [
  { rot: identRot },
  { rot: rotZ90 },
  { rot: rotX270 },
];

// ---------- two-phase search ----------
// Per-depth snapshots (depth 0..23): cubie state + phase-1 coordinates, so
// a phase-2 attempt can read the state a phase-1 path reached.
const MAXD = 24;
const SCP = new Uint8Array(MAXD * 8); const SCO = new Uint8Array(MAXD * 8);
const SEP = new Uint8Array(MAXD * 12); const SEO = new Uint8Array(MAXD * 12);
const TW = new Int32Array(MAXD); const FL = new Int32Array(MAXD);
const SL = new Int32Array(MAXD); const CPI = new Int32Array(MAXD);
const SEQ = new Int32Array(MAXD);
const SEQ2 = new Int32Array(MAXD);
let nodes = 0; let nodeLimit = 0; let stopSearch = false;
let best = null; let bestLen = 23;

const dist1 = (tw, fl, sl) => Math.max(pSliceTwist[tw * NSL + sl], pSliceFlip[fl * NSL + sl]);
const dist2 = (cp, ep, sp) => Math.max(pCPSP[cp * NSP + sp], pEPSP[ep * NSP + sp]);

function setDepth0(cube) {
  for (let i = 0; i < 8; i++) { SCP[i] = cube.cp[i]; SCO[i] = cube.co[i]; }
  for (let i = 0; i < 12; i++) { SEP[i] = cube.ep[i]; SEO[i] = cube.eo[i]; }
  TW[0] = encTwist(cube.co); FL[0] = encFlip(cube.eo); SL[0] = encSlice(cube.ep); CPI[0] = encPerm(cube.cp, 8);
}
function applyToDepth(d, m) {
  const M = MOVES[m];
  const a = d * 8; const b = (d + 1) * 8; const ae = d * 12; const be = (d + 1) * 12;
  for (let i = 0; i < 8; i++) { SCP[b + i] = SCP[a + M.cp[i]]; SCO[b + i] = (SCO[a + M.cp[i]] + M.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { SEP[be + i] = SEP[ae + M.ep[i]]; SEO[be + i] = (SEO[ae + M.ep[i]] + M.eo[i]) % 2; }
  TW[d + 1] = twistMove[TW[d] * 18 + m];
  FL[d + 1] = flipMove[FL[d] * 18 + m];
  SL[d + 1] = sliceMove[SL[d] * 18 + m];
  CPI[d + 1] = cpMove[CPI[d] * 18 + m];
}
// Candidate moves ordered by the heuristic distance of the child state
// (smallest first, ties by move number): the depth-first search then dives
// toward the goal instead of enumerating sequences in fixed order. The
// order is a fixed function of the state, so the search stays deterministic
// and complete — every allowed move is still tried.
const ORD2 = new Int32Array(24 * 10);
const ORDD2 = new Int32Array(24 * 10);
function orderPhase2(cp, ep, sp, last, depth) {
  const next = NEXT2[last];
  const base = depth * 10;
  let n = 0;
  for (let k = 0; k < next.length; k++) {
    const m = next[k]; const gi = G1.indexOf(m);
    const d = dist2(cpMove[cp * 18 + m], epMove2[ep * 10 + gi], spMove2[sp * 10 + gi]);
    ORD2[base + n] = m; ORDD2[base + n] = d; n++;
  }
  for (let i = 1; i < n; i++) {
    const m = ORD2[base + i]; const d = ORDD2[base + i]; let j = i - 1;
    while (j >= 0 && (ORDD2[base + j] > d || (ORDD2[base + j] === d && ORD2[base + j] > m))) { ORD2[base + j + 1] = ORD2[base + j]; ORDD2[base + j + 1] = ORDD2[base + j]; j--; }
    ORD2[base + j + 1] = m; ORDD2[base + j + 1] = d;
  }
  return n;
}
function phase2(depth, togo, cp, ep, sp, last) {
  if (++nodes > nodeLimit) { stopSearch = true; return false; }
  if (togo === 0) return dist2(cp, ep, sp) === 0;
  if (dist2(cp, ep, sp) > togo) return false;
  const n = orderPhase2(cp, ep, sp, last, depth);
  for (let k = 0; k < n; k++) {
    const m = ORD2[depth * 10 + k]; const gi = G1.indexOf(m);
    SEQ2[depth] = m;
    if (phase2(depth + 1, togo - 1, cpMove[cp * 18 + m], epMove2[ep * 10 + gi], spMove2[sp * 10 + gi], (m / 3) | 0)) return true;
    if (stopSearch) return false;
  }
  return false;
}
function startPhase2(d1) {
  const ae = d1 * 12;
  const e8 = new Array(8); const s4 = new Array(4);
  for (let i = 0; i < 8; i++) e8[i] = SEP[ae + i];
  for (let i = 0; i < 4; i++) s4[i] = SEP[ae + 8 + i] - 8;
  const cp = CPI[d1]; const ep = encPerm(e8, 8); const sp = encPerm(s4, 4);
  const last = d1 === 0 ? 6 : (SEQ[d1 - 1] / 3) | 0;
  const d2min = dist2(cp, ep, sp);
  const takeMoves = (extra) => {
    const moves = [];
    for (let i = 0; i < d1; i++) moves.push(SEQ[i]);
    for (const m of extra) moves.push(m);
    best = moves; bestLen = d1 + extra.length;
  };
  // Exact phase-2 distance when it is 8 or less: take it when it
  // improves the result, and only probe shorter depths (the rare
  // stored-first-move conflict) when they could still improve it.
  const ex = exactD2(cp, ep, sp, last);
  if (ex !== null) {
    if (d1 + ex.len < bestLen) { takeMoves(ex.moves); return; }
    for (let d2 = d2min; d2 < ex.len && d1 + d2 < bestLen; d2++) {
      if (phase2(0, d2, cp, ep, sp, last)) { takeMoves(SEQ2.slice(0, d2)); return; }
      if (stopSearch) return;
    }
    return;
  }
  for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
    if (phase2(0, d2, cp, ep, sp, last)) {
      takeMoves(SEQ2.slice(0, d2));
      return;
    }
    if (stopSearch) return;
  }
}
const ORD1 = new Int32Array(24 * 18);
const ORDD1 = new Int32Array(24 * 18);
function orderPhase1(tw, fl, sl, last, depth) {
  const next = NEXT1[last];
  const base = depth * 18;
  let n = 0;
  for (let k = 0; k < next.length; k++) {
    const m = next[k];
    const d = dist1(twistMove[tw * 18 + m], flipMove[fl * 18 + m], sliceMove[sl * 18 + m]);
    ORD1[base + n] = m; ORDD1[base + n] = d; n++;
  }
  for (let i = 1; i < n; i++) {
    const m = ORD1[base + i]; const d = ORDD1[base + i]; let j = i - 1;
    while (j >= 0 && (ORDD1[base + j] > d || (ORDD1[base + j] === d && ORD1[base + j] > m))) { ORD1[base + j + 1] = ORD1[base + j]; ORDD1[base + j + 1] = ORDD1[base + j]; j--; }
    ORD1[base + j + 1] = m; ORDD1[base + j + 1] = d;
  }
  return n;
}
function phase1(depth, togo, tw, fl, sl, last) {
  if (++nodes > nodeLimit) { stopSearch = true; return; }
  if (togo === 0) {
    if (dist1(tw, fl, sl) === 0 && (depth === 0 || !IN_G1[SEQ[depth - 1]])) startPhase2(depth);
    return;
  }
  if (dist1(tw, fl, sl) > togo) return;
  const n = orderPhase1(tw, fl, sl, last, depth);
  for (let k = 0; k < n; k++) {
    const m = ORD1[depth * 18 + k];
    SEQ[depth] = m;
    applyToDepth(depth, m);
    phase1(depth + 1, togo - 1, TW[depth + 1], FL[depth + 1], SL[depth + 1], (m / 3) | 0);
    if (stopSearch) return;
  }
}
// Search one axis view for the shortest solution shorter than capLen,
// within a node budget. Returns {moves, used}.
function solveAxis(cube, limit, capLen) {
  setDepth0(cube);
  const tw0 = TW[0]; const fl0 = FL[0]; const sl0 = SL[0];
  best = null; bestLen = capLen;
  nodes = 0; nodeLimit = limit; stopSearch = false;
  for (let d1 = 0; d1 < bestLen && !stopSearch; d1++) phase1(0, d1, tw0, fl0, sl0, 6);
  const found = best;
  best = null;
  return { moves: found, used: nodes };
}
function mapMoveBack(m, faceMap) {
  const face = FACES[(m / 3) | 0];
  return FACES.indexOf(faceMap[face]) * 3 + (m % 3);
}
function invertCube(c) {
  const cp = new Array(8); const co = new Array(8); const ep = new Array(12); const eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[c.cp[i]] = i; co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[c.ep[i]] = i; eo[c.ep[i]] = c.eo[i]; }
  return { cp, co, ep, eo };
}
const PER_CUBE_BUDGET = 7800000;
function solveCube(cube) {
  const views = AXES.map((ax) => {
    const r = rotateCube(toFacelets(cube), ax.rot);
    const c = fromFacelets(r.str);
    setDepth0(c);
    return { cube: c, faceMap: r.faceMap, lb: dist1(TW[0], FL[0], SL[0]) };
  });
  const minLB = Math.min(...views.map((v) => v.lb));
  let budget = PER_CUBE_BUDGET;
  let bestMoves = null; let bestLength = 23;
  // Main pass on the unrotated view.
  {
    const cap = Math.min(1200000, budget);
    const r = solveAxis(views[0].cube, cap, 23);
    budget -= r.used;
    if (r.moves !== null) { bestMoves = r.moves; bestLength = r.moves.length; }
  }
  // Improve on the other axes while the budget lasts and a shorter
  // solution is still possible.
  for (let vi = 1; vi < views.length && bestMoves !== null && bestLength > minLB && budget > 0; vi++) {
    const cap = Math.min(3000000, budget);
    const r = solveAxis(views[vi].cube, cap, bestLength);
    budget -= r.used;
    if (r.moves !== null) {
      bestMoves = r.moves.map((m) => mapMoveBack(m, views[vi].faceMap));
      bestLength = bestMoves.length;
    }
  }
  // Inverse view: solving the inverse cube and inverting the moves
  // explores a different search tree and can find shorter solutions.
  if (bestMoves !== null && bestLength > minLB && budget > 0) {
    const cap = Math.min(600000, budget);
    const r = solveAxis(invertCube(cube), cap, bestLength);
    budget -= r.used;
    if (r.moves !== null) {
      const inv = r.moves.slice().reverse().map((m) => ((m / 3) | 0) * 3 + (m % 3 === 0 ? 2 : m % 3 === 2 ? 0 : 1));
      if (inv.length < bestLength) { bestMoves = inv; bestLength = inv.length; }
    }
  }
  // Fallback: if nothing was found yet, spend the rest on the unrotated
  // view (a length-22 solution is always within reach of the search).
  let spent = 0;
  while (bestMoves === null && spent < 6000000) {
    const cap = 2000000;
    const r = solveAxis(views[0].cube, cap, 23);
    spent += r.used;
    if (r.moves !== null) { bestMoves = r.moves; bestLength = r.moves.length; }
  }
  if (bestMoves === null) throw new Error('no solution found');
  return bestMoves;
}

// ---------- entrypoint ----------
buildTables();
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const s = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const cube = fromFacelets(s);
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  const sol = solveCube(cube);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), sol.map(moveName).join(' ') + '\n');
}
