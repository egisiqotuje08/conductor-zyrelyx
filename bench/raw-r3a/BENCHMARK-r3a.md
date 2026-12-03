# Benchmark — Conductor (CLBE-SF) vs Single-Prompt Baseline

Generated: 2026-12-03T04:03:23.209Z

## Method

6 vendor due-diligence tasks × 2 repetitions. Conductor (multi-agent CLBE-SF pipeline, live deployment) vs a single-prompt baseline using the same strong model and the same pinned source snapshots. Every claim from both systems was labeled blind by two independent model families (GLM-5.3-Flash, DeepSeek V4.1 Flash); disagreements adjudicated by published deterministic rules (verbatim span + numeric consistency + falsification). Gold checklist: 23 human-authored claims with verbatim evidence; 12 trap claims the snapshots do not support.

Labeler agreement: 311/363 pairs (85.7%).

## Results

| Metric | Conductor (CLBE-SF) | Single-prompt baseline |
|---|---|---|
| Supported-claim precision (audit) | 71.9% | 46.3% |
| False-support rate | 28.1% | 53.7% |
| Gold checklist recall | 69.6% | 65.2% |
| Trap claims asserted as supported | 2 / 12 | 3 / 12 |
| Median latency per audit | 539.5s | 150.9s |
| Median tokens per audit | 105035 | 16778.5 |

## Reproduce

```bash
node bench/snapshot.mjs   # pin source snapshots (hashes in tasks.json)
node bench/run.mjs --reps 2
node bench/audit.mjs
```

Raw per-run outputs: `bench/raw/`. Per-claim labels: `bench/results.json` (auditRows).
Gold checklist + traps: `bench/gold.json` (every gold evidence substring machine-verified against snapshots).
