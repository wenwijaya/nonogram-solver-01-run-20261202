// Nonogram solver for make.fun's "Build the best nonogram solver, 2 December 2026".
// Strategy, all deterministic (budgets counted in work, never in wall-clock time):
//  1. Exact line solving by dynamic programming: for every row/column, compute the
//     cells that are the same in ALL placements consistent with the known cells,
//     and iterate that to a fixpoint.
//  2. Probing: try each unknown cell both ways; a contradiction on one side forces
//     the other value.
//  3. Backtracking search: branch on the most constrained line (fewest unknown
//     cells); when that line has few completions, branch over whole-line
//     completions, otherwise branch on a single cell. Node/probe budgets are
//     counters, so two runs always produce byte-identical output.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = -1;
const EMPTY = 0;
const FILLED = 1;

const MAXN = 72;
const MAXK = 72;
const TW = MAXK + 1;

// Scratch tables shared by sequential line-solve calls (never re-entrant).
const prefA = new Uint8Array((MAXN + 1) * TW);
const prefB = new Uint8Array((MAXN + 1) * TW);
const suffA = new Uint8Array((MAXN + 1) * TW);
const suffD = new Uint8Array((MAXN + 1) * TW);
const cntA = new Float64Array((MAXN + 1) * TW);
const cntB = new Float64Array((MAXN + 1) * TW);
const lineBuf = new Int8Array(MAXN);
const outBuf = new Int8Array(MAXN);
const emptyPref = new Int16Array(MAXN + 1);
const filledPref = new Int16Array(MAXN + 1);
const diffArr = new Int16Array(MAXN + 1);
const filledOkArr = new Uint8Array(MAXN);
const emptyOkArr = new Uint8Array(MAXN);

/**
 * Exact line solve.
 * cells: length-n array of UNKNOWN/EMPTY/FILLED; clue: block lengths (empty = no blocks).
 * Writes into out: FILLED where every consistent placement fills the cell, EMPTY
 * where every consistent placement leaves it empty, UNKNOWN where it varies.
 * Returns false when no placement is consistent with the known cells.
 */
function solveLine(cells, n, clue, out) {
  const K = clue.length;
  emptyPref[0] = 0;
  filledPref[0] = 0;
  for (let i = 0; i < n; i++) {
    emptyPref[i + 1] = emptyPref[i] + (cells[i] === EMPTY ? 1 : 0);
    filledPref[i + 1] = filledPref[i] + (cells[i] === FILLED ? 1 : 0);
  }
  // Prefix tables: prefA[i][k] = first k blocks fit in cells [0,i);
  // prefB[i][k] = same, and cell i-1 is empty (or i == 0), i.e. a separator is
  // guaranteed right before position i.
  prefA[0] = 1;
  prefB[0] = 1;
  for (let k = 1; k <= K; k++) { prefA[k] = 0; prefB[k] = 0; }
  for (let i = 1; i <= n; i++) {
    const notFilled = cells[i - 1] !== FILLED ? 1 : 0;
    const base = i * TW;
    const prev = (i - 1) * TW;
    prefA[base] = notFilled & prefA[prev];
    prefB[base] = notFilled & prefA[prev];
    for (let k = 1; k <= K; k++) {
      let a = notFilled ? prefA[prev + k] : 0;
      const L = clue[k - 1];
      if (i >= L) {
        const s = i - L;
        const blockOk = emptyPref[i] - emptyPref[s] === 0 &&
          (s === 0 || filledPref[s] - filledPref[s - 1] === 0);
        if (blockOk && prefB[s * TW + (k - 1)]) a = 1;
      }
      prefA[base + k] = a;
      prefB[base + k] = notFilled ? prefA[prev + k] : 0;
    }
  }
  if (!prefA[n * TW + K]) return false;
  // Suffix tables: suffA[i][k] = last k blocks fit in cells [i,n);
  // suffD[i][k] = same, and cell i is empty (or i == n).
  const nBase = n * TW;
  suffA[nBase] = 1;
  suffD[nBase] = 1;
  for (let k = 1; k <= K; k++) { suffA[nBase + k] = 0; suffD[nBase + k] = 0; }
  for (let i = n - 1; i >= 0; i--) {
    const notFilled = cells[i] !== FILLED ? 1 : 0;
    const base = i * TW;
    const next = (i + 1) * TW;
    suffA[base] = notFilled & suffA[next];
    suffD[base] = notFilled & suffA[next];
    for (let k = 1; k <= K; k++) {
      let a = notFilled ? suffA[next + k] : 0;
      const L = clue[K - k];
      if (i + L <= n) {
        const e = i + L;
        const blockOk = emptyPref[e] - emptyPref[i] === 0 &&
          (e === n || filledPref[e + 1] - filledPref[e] === 0);
        if (blockOk && suffD[e * TW + (k - 1)]) a = 1;
      }
      suffA[base + k] = a;
      suffD[base + k] = notFilled ? suffA[next + k] : 0;
    }
  }
  // Forced cells.
  for (let j = 0; j < n; j++) { filledOkArr[j] = 0; emptyOkArr[j] = 0; diffArr[j] = 0; }
  diffArr[n] = 0;
  for (let j = 0; j < n; j++) {
    if (cells[j] === FILLED) continue;
    // The empty cell j itself separates the blocks before it from the ones
    // after it, so the plain prefix/suffix tables are the right test here.
    for (let k = 0; k <= K; k++) {
      if (prefA[j * TW + k] && suffA[(j + 1) * TW + (K - k)]) { emptyOkArr[j] = 1; break; }
    }
  }
  for (let b = 0; b < K; b++) {
    const L = clue[b];
    for (let s = 0; s + L <= n; s++) {
      if (emptyPref[s + L] - emptyPref[s] !== 0) continue;
      if (s > 0 && filledPref[s] - filledPref[s - 1] !== 0) continue;
      const e = s + L;
      if (e < n && filledPref[e + 1] - filledPref[e] !== 0) continue;
      if (prefB[s * TW + b] && suffD[e * TW + (K - b - 1)]) {
        diffArr[s] += 1;
        diffArr[e] -= 1;
      }
    }
  }
  let run = 0;
  for (let j = 0; j < n; j++) {
    run += diffArr[j];
    if (run > 0) filledOkArr[j] = 1;
  }
  for (let j = 0; j < n; j++) {
    if (cells[j] !== UNKNOWN) { out[j] = cells[j]; continue; }
    const canEmpty = emptyOkArr[j] === 1;
    const canFill = filledOkArr[j] === 1;
    if (!canEmpty && !canFill) return false;
    out[j] = !canEmpty ? FILLED : (!canFill ? EMPTY : UNKNOWN);
  }
  return true;
}

/** Number of placements of a line consistent with its known cells, capped at cap. */
function countCompletions(cells, n, clue, cap) {
  const K = clue.length;
  emptyPref[0] = 0;
  for (let i = 0; i < n; i++) emptyPref[i + 1] = emptyPref[i] + (cells[i] === EMPTY ? 1 : 0);
  cntA[0] = 1;
  cntB[0] = 1;
  for (let k = 1; k <= K; k++) { cntA[k] = 0; cntB[k] = 0; }
  for (let i = 1; i <= n; i++) {
    const notFilled = cells[i - 1] !== FILLED;
    const base = i * TW;
    const prev = (i - 1) * TW;
    cntA[base] = notFilled ? cntA[prev] : 0;
    if (cntA[base] > cap) cntA[base] = cap;
    cntB[base] = cntA[base];
    for (let k = 1; k <= K; k++) {
      let a = notFilled ? cntA[prev + k] : 0;
      const L = clue[k - 1];
      if (i >= L) {
        const s = i - L;
        const blockOk = emptyPref[i] - emptyPref[s] === 0 &&
          (s === 0 || cells[s - 1] !== FILLED);
        if (blockOk) a += cntB[s * TW + (k - 1)];
      }
      cntA[base + k] = a > cap ? cap : a;
      cntB[base + k] = notFilled ? cntA[prev + k] : 0;
      if (cntB[base + k] > cap) cntB[base + k] = cap;
    }
  }
  return cntA[n * TW + K];
}

/** All placements of a line consistent with its known cells (at most limit of them).
 *  Returns null when there are more than limit. Each placement is an Int8Array
 *  of EMPTY/FILLED of length n. */
function enumCompletions(cells, n, clue, limit) {
  const K = clue.length;
  const remAfter = new Array(K + 1).fill(0);
  for (let b = K - 1; b >= 0; b--) remAfter[b] = remAfter[b + 1] + clue[b] + 1;
  const out = [];
  const cur = new Int8Array(n);
  let over = false;
  function rec(b, start) {
    if (over) return;
    if (b === K) {
      for (let j = start; j < n; j++) if (cells[j] === FILLED) return;
      out.push(cur.slice());
      if (out.length > limit) over = true;
      return;
    }
    const L = clue[b];
    const lastStart = n - L - remAfter[b + 1];
    for (let s = start; s <= lastStart; s++) {
      let ok = true;
      for (let j = start; j < s; j++) if (cells[j] === FILLED) { ok = false; break; }
      if (!ok) continue;
      for (let j = s; j < s + L; j++) if (cells[j] === EMPTY) { ok = false; break; }
      if (!ok) continue;
      if (s + L < n && cells[s + L] === FILLED) continue;
      for (let j = s; j < s + L; j++) cur[j] = FILLED;
      rec(b + 1, s + L + 1);
      for (let j = s; j < s + L; j++) cur[j] = EMPTY;
      if (over) return;
    }
  }
  rec(0, 0);
  return over ? null : out;
}

function isSolved(grid) {
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return false;
  return true;
}

// Propagation: iterate exact line solving to a fixpoint.
// seed (optional): line codes to start dirty (rows 0..H-1, columns H..H+W-1).
// With no seed every line starts dirty. A seeded call is only valid when the
// grid is already at a fixpoint apart from the seeded lines' changes, which
// holds for every probe trial and search branch in this file.
// Returns 1 = ok, 0 = contradiction, -1 = work budget exhausted.
function propagate(grid, W, H, rowClues, colClues, ctx, seed) {
  const q = [];
  const rowDirty = new Uint8Array(H);
  const colDirty = new Uint8Array(W);
  const pushRow = (r) => { if (!rowDirty[r]) { rowDirty[r] = 1; q.push(r); } };
  const pushCol = (c) => { if (!colDirty[c]) { colDirty[c] = 1; q.push(H + c); } };
  if (seed) {
    for (const code of seed) {
      if (code < H) pushRow(code); else pushCol(code - H);
    }
  } else {
    for (let r = 0; r < H; r++) pushRow(r);
    for (let c = 0; c < W; c++) pushCol(c);
  }
  while (q.length > 0) {
    const code = q.pop();
    if (code < H) {
      const r = code;
      rowDirty[r] = 0;
      let hasUnk = false;
      for (let c = 0; c < W; c++) {
        lineBuf[c] = grid[r * W + c];
        if (lineBuf[c] === UNKNOWN) hasUnk = true;
      }
      // A fully known line cannot change and was consistent before.
      if (!hasUnk) continue;
      if (ctx.lineSolves >= ctx.maxLineSolves) return -1;
      ctx.lineSolves++;
      if (!solveLine(lineBuf, W, rowClues[r], outBuf)) return 0;
      for (let c = 0; c < W; c++) {
        if (outBuf[c] !== UNKNOWN && grid[r * W + c] === UNKNOWN) {
          grid[r * W + c] = outBuf[c];
          pushCol(c);
        }
      }
    } else {
      const c = code - H;
      colDirty[c] = 0;
      let hasUnk = false;
      for (let r = 0; r < H; r++) {
        lineBuf[r] = grid[r * W + c];
        if (lineBuf[r] === UNKNOWN) hasUnk = true;
      }
      if (!hasUnk) continue;
      if (ctx.lineSolves >= ctx.maxLineSolves) return -1;
      ctx.lineSolves++;
      if (!solveLine(lineBuf, H, colClues[c], outBuf)) return 0;
      for (let r = 0; r < H; r++) {
        if (outBuf[r] !== UNKNOWN && grid[r * W + c] === UNKNOWN) {
          grid[r * W + c] = outBuf[r];
          pushRow(r);
        }
      }
    }
  }
  return 1;
}

const BUDGET = {};

// One probing scan: try every unknown cell (most constrained first) both ways.
// Returns 1 = a value was forced (grid changed), 0 = no progress, -1 = the grid
// itself is contradictory, -2 = probe/work budget exhausted.
function probePass(grid, W, H, rowClues, colClues, ctx) {
  const rowUnk = new Int16Array(H);
  const colUnk = new Int16Array(W);
  const cells = [];
  for (let r = 0; r < H; r++) {
    for (let c = 0; c < W; c++) {
      if (grid[r * W + c] === UNKNOWN) {
        rowUnk[r]++;
        colUnk[c]++;
        cells.push(r * W + c);
      }
    }
  }
  cells.sort((a, b) => {
    const ra = (a / W) | 0, ca = a % W, rb = (b / W) | 0, cb = b % W;
    const sa = rowUnk[ra] + colUnk[ca];
    const sb = rowUnk[rb] + colUnk[cb];
    return sa !== sb ? sa - sb : a - b;
  });
  for (const idx of cells) {
    if (grid[idx] !== UNKNOWN) continue;
    const r = (idx / W) | 0;
    const c = idx % W;
    for (let v = 0; v <= 1; v++) {
      if (ctx.probes >= ctx.maxProbes) return -2;
      ctx.probes++;
      const trial = grid.slice();
      trial[idx] = v;
      const res = propagate(trial, W, H, rowClues, colClues, ctx, [r, H + c]);
      if (res === 0) {
        grid[idx] = 1 - v;
        const again = propagate(grid, W, H, rowClues, colClues, ctx, [r, H + c]);
        if (again === 0) return -1;
        if (again === -1) return -2;
        return 1;
      }
      if (res === -1) return -2;
    }
  }
  return 0;
}

// Backtracking search with exact propagation at every node.
// seed: dirty lines for the incremental propagation (see propagate).
// Returns a solved grid, null (no solution under this branch), or BUDGET.
function search(grid, W, H, rowClues, colClues, ctx, seed) {
  const pr = propagate(grid, W, H, rowClues, colClues, ctx, seed);
  if (pr === 0) return null;
  if (pr === -1) return BUDGET;
  if (isSolved(grid)) return grid;
  if (++ctx.nodes > ctx.maxNodes) return BUDGET;
  // Branch line: among the ten lines with the fewest unknown cells, take the
  // one with the fewest consistent completions — the smallest branching factor.
  const cand = [];
  for (let r = 0; r < H; r++) {
    let u = 0;
    for (let c = 0; c < W; c++) if (grid[r * W + c] === UNKNOWN) u++;
    if (u > 0) cand.push({ isRow: true, idx: r, unk: u });
  }
  for (let c = 0; c < W; c++) {
    let u = 0;
    for (let r = 0; r < H; r++) if (grid[r * W + c] === UNKNOWN) u++;
    if (u > 0) cand.push({ isRow: false, idx: c, unk: u });
  }
  if (cand.length === 0) return grid;
  cand.sort((a, b) => a.unk - b.unk);
  let best = null;
  for (const cd of cand.slice(0, 10)) {
    const n = cd.isRow ? W : H;
    const clue = cd.isRow ? rowClues[cd.idx] : colClues[cd.idx];
    for (let i = 0; i < n; i++) {
      lineBuf[i] = cd.isRow ? grid[cd.idx * W + i] : grid[i * W + cd.idx];
    }
    const count = countCompletions(lineBuf, n, clue, 48);
    if (count === 0) return null;
    if (!best || count < best.count) best = { ...cd, count };
    if (count <= 2) break;
  }
  const n = best.isRow ? W : H;
  const clue = best.isRow ? rowClues[best.idx] : colClues[best.idx];
  for (let i = 0; i < n; i++) {
    lineBuf[i] = best.isRow ? grid[best.idx * W + i] : grid[i * W + best.idx];
  }
  if (best.count <= 24) {
    const comps = enumCompletions(lineBuf, n, clue, 24);
    if (comps) {
      for (const comp of comps) {
        const g2 = grid.slice();
        const seed2 = [];
        for (let i = 0; i < n; i++) {
          const at = best.isRow ? best.idx * W + i : i * W + best.idx;
          if (grid[at] === UNKNOWN) {
            g2[at] = comp[i];
            seed2.push(best.isRow ? H + i : i);
          } else {
            g2[at] = comp[i];
          }
        }
        const res = search(g2, W, H, rowClues, colClues, ctx, seed2);
        if (res === BUDGET) return BUDGET;
        if (res) return res;
      }
      return null;
    }
  }
  // Single-cell branch on the first unknown cell of that line.
  let idx = -1;
  for (let i = 0; i < n; i++) {
    const at = best.isRow ? best.idx * W + i : i * W + best.idx;
    if (grid[at] === UNKNOWN) { idx = at; break; }
  }
  if (idx < 0) return grid;
  const br = (idx / W) | 0;
  const bc = idx % W;
  for (const v of [FILLED, EMPTY]) {
    const g2 = grid.slice();
    g2[idx] = v;
    const res = search(g2, W, H, rowClues, colClues, ctx, [br, H + bc]);
    if (res === BUDGET) return BUDGET;
    if (res) return res;
  }
  return null;
}

function solvePuzzle(W, H, rowClues, colClues) {
  const cells = W * H;
  const ctx = {
    lineSolves: 0,
    // Kept deliberately well inside the 60 s wall: the unsolved large
    // instances burn their whole budget without solving (verified: even a
    // 12x budget on i005 does not solve it), so a larger budget only risks
    // the wall on a slower grader or a harder final set.
    maxLineSolves: 120000,
    probes: 0,
    maxProbes: cells <= 900 ? 300 : 150,
    nodes: 0,
    maxNodes: cells <= 900 ? 3000 : 800,
  };
  const grid = new Int8Array(cells).fill(UNKNOWN);
  if (propagate(grid, W, H, rowClues, colClues, ctx) === 0) return grid;
  while (!isSolved(grid)) {
    const res = probePass(grid, W, H, rowClues, colClues, ctx);
    if (res !== 1) break;
  }
  if (!isSolved(grid)) {
    const found = search(grid, W, H, rowClues, colClues, ctx);
    if (found && found !== BUDGET) return found;
  }
  return grid;
}

// Best-effort fallback for a grid still holding unknowns: fill each row from
// its first consistent placement (rows then at least satisfy their clues),
// anything left over becomes '.'.
function fallbackFill(grid, W, H, rowClues) {
  for (let r = 0; r < H; r++) {
    for (let c = 0; c < W; c++) lineBuf[c] = grid[r * W + c];
    const comps = enumCompletions(lineBuf, W, rowClues[r], 1);
    if (comps && comps.length > 0) {
      for (let c = 0; c < W; c++) grid[r * W + c] = comps[0][c];
    }
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) grid[i] = EMPTY;
  return grid;
}

function parsePuzzle(text) {
  const lines = text.split('\n');
  const [W, H] = lines[0].trim().split(/\s+/).map(Number);
  const clue = (l) => {
    const t = (l ?? '').trim();
    if (t === '' || t === '0') return [];
    return t.split(/\s+/).map(Number);
  };
  const rowClues = [];
  for (let r = 0; r < H; r++) rowClues.push(clue(lines[1 + r]));
  const colClues = [];
  for (let c = 0; c < W; c++) colClues.push(clue(lines[1 + H + c]));
  return { W, H, rowClues, colClues };
}

function main() {
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  let ids = [];
  try { ids = readdirSync(I).sort(); } catch { ids = []; }
  for (const id of ids) {
    let W = 0;
    let H = 0;
    try {
      const text = readFileSync(join(I, id, 'puzzle.txt'), 'utf8');
      const p = parsePuzzle(text);
      W = p.W;
      H = p.H;
      const grid = solvePuzzle(W, H, p.rowClues, p.colClues);
      if (!isSolved(grid)) fallbackFill(grid, W, H, p.rowClues);
      const rows = [];
      for (let r = 0; r < H; r++) {
        let s = '';
        for (let c = 0; c < W; c++) s += grid[r * W + c] === FILLED ? '#' : '.';
        rows.push(s);
      }
      mkdirSync(join(O, id), { recursive: true });
      writeFileSync(join(O, id, 'solution.txt'), rows.join('\n') + '\n');
    } catch {
      // Always leave a format-valid answer behind when the size is known.
      try {
        if (W > 0 && H > 0) {
          const rows = Array.from({ length: H }, () => '.'.repeat(W));
          mkdirSync(join(O, id), { recursive: true });
          writeFileSync(join(O, id, 'solution.txt'), rows.join('\n') + '\n');
        }
      } catch { /* nothing more can be done for this instance */ }
    }
  }
}

main();
