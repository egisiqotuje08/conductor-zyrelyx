# Benchmark — Conductor (CLBE-SF) vs Single-Prompt Baseline

Generated: 2026-12-02T23:25:24.222Z

## Method

6 vendor due-diligence tasks × 2 repetitions. Conductor (multi-agent CLBE-SF pipeline, live deployment) vs a single-prompt baseline using the same strong model and the same pinned source snapshots. Every claim from both systems was labeled blind by two independent model families (GLM-5.3-Flash, DeepSeek V4.1 Flash); disagreements adjudicated by published deterministic rules (verbatim span + numeric consistency + falsification). Gold checklist: 23 human-authored claims with verbatim evidence; 12 trap claims the snapshots do not support.

Labeler agreement: 200/228 pairs (87.7%).

## Results

| Metric | Conductor (CLBE-SF) | Single-prompt baseline |
|---|---|---|
| Supported-claim precision (audit) | 95.8% | 50.9% |
| False-support rate | 4.2% | 49.1% |
| Gold checklist recall | 47.8% | 65.2% |
| Trap claims asserted as supported | 0 / 12 | 3 / 12 |
| Median latency per audit | 641.2s | 150.9s |
| Median tokens per audit | 31373 | 16778.5 |

## Reproduce

```bash
node bench/snapshot.mjs   # pin source snapshots (hashes in tasks.json)
node bench/run.mjs --reps 2
node bench/audit.mjs
```

Raw per-run outputs: `bench/raw/`. Per-claim labels: `bench/results.json` (auditRows).
Gold checklist + traps: `bench/gold.json` (every gold evidence substring machine-verified against snapshots).
