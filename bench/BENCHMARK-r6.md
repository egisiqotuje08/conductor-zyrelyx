# Benchmark R6 — Conductor (CLBE-SF, R6 engine) vs Single-Prompt Baseline

Generated: 2026-12-06T15:30:59.380Z

## Method

R6 rerun: 10 vendor due-diligence tasks × 2 repetitions, identical tasks/snapshots/gold/traps to the final round. Conductor R6 engine (tiered entailment — strong-tier confirm only for borderline overlap [0.85, 0.92) or borderline batch verdicts; content-addressed entailment cache; adaptive scheduler concurrency 8; span-centered prompt trim; adaptive anti-silence gate with per-claim confidence band; deterministic planner/critic/formatter cores) vs a single-prompt baseline using the same pinned source snapshots and the SAME strong model (MiniMax-M3 via 9Router, BENCH_STRONG_MODEL=mmg/MiniMax-M3) as the final round. Every claim from both systems was labeled blind by two independent model families (GLM-5.3-Flash + Kimi-K3.1-Pro via NVIDIA direct, headline pair) using the FROZEN HEAD 3fed178 blind-entailment prompt (bench/entailment-frozen-3fed178.js) for comparability with the final-round headline; disagreements adjudicated by the published deterministic rules (verbatim span + numeric consistency + falsification), unchanged, as are matching, gold and tasks. Gold checklist: 39 claims with machine-verified verbatim evidence substrings; 20 trap claims the snapshots do not support. Final-round reference (same raws protocol, pre-R6 engine): headline precision 93.4%, gold recall 87.2%, traps 1/20, median latency 503.6s, median tokens 101,093. Raws: bench/raw-r6/. Label caches: bench/labels-r6-glm.json, bench/labels-r6-kimi.json.

Labeler agreement: 368/451 pairs (81.6%).

## Results

| Metric | Conductor (CLBE-SF) | Single-prompt baseline |
|---|---|---|
| Supported-claim precision (audit) | 90.8% | 68.0% |
| False-support rate | 9.2% | 32.0% |
| Gold checklist recall | 64.1% | 69.2% |
| Trap claims asserted as supported | 1 / 20 | 3 / 20 |
| Median latency per audit | 485.6s | 37.8s |
| Median tokens per audit | 103252 | 11690 |

## Reproduce

```bash
node bench/snapshot.mjs   # pin source snapshots (hashes in tasks.json)
node bench/run-r6.mjs --reps 2   # via bench/run-r6-vps.sh on the deployment host
node bench/audit-r6.mjs
```

Raw per-run outputs: `bench/raw-r6/`. Per-claim labels: `bench/results-r6.json` (auditRows). Label caches: `bench/labels-r6-glm.json`, `bench/labels-r6-kimi.json`.
Gold checklist + traps: `bench/gold.json` (every gold evidence substring machine-verified against snapshots).
