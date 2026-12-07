# Benchmark R6.2 — Conductor (CLBE-SF, R6.2 engine) vs Single-Prompt Baseline

Generated: 2026-12-06T22:42:47.560Z

## Method

R6.2 rerun: 10 vendor due-diligence tasks × 2 repetitions, identical tasks/snapshots/gold/traps to the final round. Conductor R6.2 engine (R6 tiered entailment, content-addressed cache, adaptive scheduler, deterministic planner/critic/formatter cores, PLUS R6.2 regression fixes: completion caps resized from R6 truncation data with cap-escalation + deterministic truncation salvage and single-item/array wrapping in structured repair; gap research as per-target full-text singles; anti-silence re-extraction only when supported < 3; critic-empty verdict rebuild with explicit degraded marking; duplicate-execution lock and stale-generation write guards; the rerun driver drops and retries any failed, degraded, or verdict-empty run so findings without verdicts never enter the audit, and this audit refuses to publish if one does) vs a single-prompt baseline using the same pinned source snapshots and the SAME strong model (MiniMax-M3 via 9Router) as the final round. Baseline raws are REUSED from the R6 round (bench/raw-r6/, not rerun) and their labels are reused from the R6 label caches, so baseline metrics reproduce the R6 round exactly; conductor label reuse: R6 caches seeded into labels-r62-* (exact task|rep|system|claim|evidence key hits) plus a hash(claim+evidence) reuse map from results-r6.json auditRows — only cache misses received fresh labels. Every claim from both systems was labeled blind by two independent model families (GLM-5.3-Flash + Kimi-K3.1-Pro via NVIDIA direct, headline pair) using the FROZEN HEAD 3fed178 blind-entailment prompt (bench/entailment-frozen-3fed178.js); disagreements adjudicated by the published deterministic rules (verbatim span + numeric consistency + falsification), unchanged, as are matching, gold and tasks. Gold checklist: 39 claims; 20 trap claims. R6 reference (pre-fix engine, same protocol): headline precision 90.8% (verdict-path 100%, 95/95), gold recall 64.1%, traps 1/20, median latency 485.6s, median tokens 103,252. Final-round reference: precision 93.4%, recall 87.2%, traps 1/20, 503.6s, 101,093 tokens. Conductor raws: bench/raw-r62/. Label caches: bench/labels-r62-glm.json, bench/labels-r62-kimi.json.

Labeler agreement: 470/565 pairs (83.2%).

## Results

| Metric | Conductor (CLBE-SF) | Single-prompt baseline |
|---|---|---|
| Supported-claim precision (audit) | 96.6% | 68.0% |
| False-support rate | 3.4% | 32.0% |
| Gold checklist recall | 79.5% | 69.2% |
| Trap claims asserted as supported | 1 / 20 | 3 / 20 |
| Median latency per audit | 218.9s | 37.8s |
| Median tokens per audit | 81042.5 | 11690 |

## Reproduce

```bash
node bench/snapshot.mjs   # pin source snapshots (hashes in tasks.json)
node bench/run-r62.mjs --reps 2   # via bench/run-r62-vps.sh on the deployment host (baseline reused from raw-r6)
node bench/audit-r62.mjs
```

Raw per-run outputs: `bench/raw-r62/` (conductor) + `bench/raw-r6/` (reused baseline). Per-claim labels: `bench/results-r62.json` (auditRows). Label caches: `bench/labels-r62-glm.json`, `bench/labels-r62-kimi.json` (seeded from R6 caches).
Gold checklist + traps: `bench/gold.json` (every gold evidence substring machine-verified against snapshots).
