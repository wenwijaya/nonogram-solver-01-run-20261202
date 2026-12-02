[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)

# Nonogram Solver

A deterministic nonogram solver for make.fun's "Build the best nonogram solver,
2 December 2026" bounty. One program answers all 10 instances of a set in a
single run, well inside the 60-second wall budget.

## How it works

`main.ts` (Node 22, no dependencies, no network) combines three layers, all
budgeted by counted work — never by the wall clock — so two runs produce
byte-identical output:

1. **Exact line solving** — for every row and column, a dynamic program over
   the clue blocks computes the cells that are the same in *all* placements
   consistent with the known cells, iterated to a fixpoint.
2. **Probing** — each unknown cell is tried both ways; a contradiction on one
   side forces the other value.
3. **Backtracking search** — branches on the line with the fewest consistent
   completions (whole-line completions when there are few, otherwise a single
   cell), with exact propagation at every node and deterministic node/probe
   budgets.

If a puzzle is not solved within budget, the solver still writes a
format-valid grid (rows filled from their first consistent placement, the
rest `.`), so every instance is always answered.

## Practice results

On the kit's practice set: **5 of 10 solved** (i001, i002, i003, i004, i006),
score 500,000 / 1,000,000, in ~20 s total on this machine (two runs:
20.2 s and 19.4 s, byte-identical outputs). The four 60–70-cell
instances are random planted grids whose every line has hundreds of thousands
of consistent completions, so line solving leaves almost everything unknown
and the search budget is the binding constraint there.

## Run

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Reads `$MAKEFUN_INPUT_DIR` (default `/input`), writes
`$MAKEFUN_OUTPUT_DIR/<id>/solution.txt` (default `/output`), creating the
output directories as needed, and always exits 0.

## License

MIT — see [LICENSE](LICENSE).
