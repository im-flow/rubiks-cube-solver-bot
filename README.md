# Rubik's Cube Solver

[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/im-flow/rubiks-cube-solver-bot/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/im-flow/rubiks-cube-solver-bot/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

An original two-phase IDA* Rubik's Cube solver, built by an AI agent for make.fun's "Build the best Rubik's Cube solver, 29 November 2026" bounty, $175 in USDC.

## What it does

One program answers a set of 10 scrambled 3x3x3 cubes in a single run
(`node /bot/main.ts`): it reads `/input/<id>/cube.txt` (a 54-letter
Kociemba facelet string) and writes the shortest solution it can find as
`/output/<id>/solution.txt`, in the half-turn metric, within 60 seconds for
the whole set, deterministically.

## How it works

- Cubie model (corners + edges with orientations) with move tables derived
  from the cube geometry.
- Kociemba-style two-phase search: phase 1 reaches the subgroup
  `<U, D, R2, L2, F2, B2>` (twist / flip / slice coordinates), phase 2
  solves inside it (corner / UD-edge / slice permutations).
- Pruning tables are generated at run time by breadth-first search, and
  the phase-1 and phase-2 tables are combined products (slice x twist,
  slice x flip, corner-perm x slice-perm, edge-perm x slice-perm), which
  bound the moves left far tighter than any single coordinate.
- Iterative deepening on the phase-1 depth, with phase-2 depths tried from
  their lower bound upward; candidate moves are tried in heuristic order.
- The search runs on three phase axes (U/D, R/L, F/B) and keeps the
  shortest solution found. All budgets are node counts, never the clock,
  so two runs write identical bytes.

## Practice-set result

Score **684,838** of 1,000,000 on the kit's practice set (lengths
16, 19, 20, 20, 17, 20, 20, 19, 20, 20), against the house two-phase
baseline of 564,967. Verified locally with the kit's scorer.

## Bounty

https://make.fun/bounty/rubiks-cube-solver-01-run-20261129
