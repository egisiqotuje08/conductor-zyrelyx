# Benchmark — Conductor (CLBE-SF) vs Single-Prompt Baseline

Generated: 2026-12-04T05:39:54.844Z

## Method

6 vendor due-diligence tasks × 2 repetitions. Conductor (multi-agent CLBE-SF pipeline, live deployment) vs a single-prompt baseline using the same strong model and the same pinned source snapshots. Every claim from both systems was labeled blind by two independent model families (GLM-5.3-Flash, MiniMax-M3.1-Flash); disagreements adjudicated by published deterministic rules (verbatim span + numeric consistency + falsification). Gold checklist: 23 human-authored claims with verbatim evidence; 12 trap claims the snapshots do not support. Labeler disclosure (2026-12-04): the frozen labeler pair was GLM-5.3-Flash + DeepSeek V4.1 Flash. On 2026-12-04 a global upstream 429 window and exhausted free-tier routes made DeepSeek V4.1 Flash unreachable, and the DeepSeek V4 free route returned repeated 503s, so labeler 2 was substituted with MiniMax-M3.1-Flash — a different independent model family, with identical prompts, temperature, adjudication, matching, gold and tasks. GLM-5.3-Flash labels were served via NVIDIA direct and the Multos gateway (identical model; transport alternated as quota windows opened and closed). All labels in this audit come from the disclosed pair (no mixed-labeler cache reuse); earlier partial label caches are archived in bench/ for inspection.

Labeler agreement: 293/372 pairs (78.8%).
Labeler coverage: 372/372 rows carry at least one real labeler label; both-null rows: 0 (0.0%); single-null rows: 0.

## Results

| Metric | Conductor (CLBE-SF) | Single-prompt baseline |
|---|---|---|
| Supported-claim precision (audit) | 96.1% (95% CI 86.8%–98.9%, 49/51) | 83.3% (108 supported) |
| False-support rate | 3.9% | 16.7% |
| Gold checklist recall | 82.6% (95% CI 62.9%–93.0%, 19/23) | 65.2% (15/23) |
| Trap claims asserted as supported | 0 / 12 | 3 / 12 |
| Median latency per audit | 631.4s | 150.9s |
| Median tokens per audit | 101348.5 | 16778.5 |
| Median cost per audit | $0.749 | n/a |

### Significance (Fisher exact, two-sided)

- Precision 49/51 vs 90/108: p = 0.023
- Gold recall 19/23 vs 15/23: p = 0.314
- Trap assertions 0/12 vs 3/12: p = 0.217

### Equal-budget view

Conductor spends ~6.0× the baseline's tokens per audit. Normalized by spend (medians, 12 audits each):

- True supported claims per 10k tokens: Conductor 0.40 vs baseline 4.47 — the baseline is more token-efficient per true claim; Conductor buys precision and trap avoidance, not throughput.
- False supports per audit: Conductor 0.17 vs baseline 1.50.
- Cost per true supported claim (Conductor, median cost ÷ true supported per audit): $0.183. Baseline cost was not metered in the frozen round-2 runs (reported as n/a, not estimated).

## Per-task (Conductor)

| Task | Claims | Supported | Precision | Gold recall | Traps | Median latency |
|---|---|---|---|---|---|---|
| cloudflare | 28 | 0 | n/a | 2/3 | 0/2 | 828s |
| github | 50 | 4 | 100.0% (95% CI 51.0%–100.0%, 4/4) | 3/4 | 0/2 | 1238s |
| stripe | 29 | 9 | 100.0% (95% CI 70.1%–100.0%, 9/9) | 3/3 | 0/2 | 568s |
| notion | 31 | 10 | 100.0% (95% CI 72.2%–100.0%, 10/10) | 2/4 | 0/2 | 458s |
| linear | 48 | 21 | 90.5% (95% CI 71.1%–97.3%, 19/21) | 5/5 | 0/2 | 491s |
| vercel | 51 | 7 | 100.0% (95% CI 64.6%–100.0%, 7/7) | 4/4 | 0/2 | 631s |

### Gold misses

- [cloudflare] Cloudflare's status page shows scheduled maintenance for São Paulo (GRU).
- [github] GitHub offers Codespaces cloud development environments.
- [notion] Notion's Free plan costs $0 per seat per month.
- [notion] Notion's Plus plan costs $10 per seat per month.

### False supports (system-supported, audit not entailed)

- [linear r1] final=partially_entailed (L1=entailed, L2=partially_entailed) — Linear has privacy and security measures to ensure PHI is appropriately safeguarded.
- [linear r2] final=partially_entailed (L1=entailed, L2=partially_entailed) — Linear is committed to compliance with Europe's GDPR.

## Labeler disagreements

79 of 372 doubly-labeled claims disagreed (21.2%); adjudication follows the published deterministic rules (falsification → contradicted; numeric mismatch → not_entailed; otherwise stricter label wins). Disagreements on Conductor-supported claims: 2.

- [linear r1] L1=entailed vs L2=partially_entailed → partially_entailed — Linear has privacy and security measures to ensure PHI is appropriately safeguarded.
- [linear r2] L1=entailed vs L2=partially_entailed → partially_entailed — Linear is committed to compliance with Europe's GDPR.

## Caveats

- **Reachable recall ceiling 21/23 (91.3%):** two Notion pricing gold claims have no source page in the pinned task snapshots (the Notion pricing URL failed to snapshot), so neither system can reach them. Gold and tasks were not altered.
- **Labeler noise:** two model-family labelers at temperature 0 still disagree on borderline inference claims; the agreement rate and disagreement inventory above bound that noise. Adjudication is conservative (stricter label wins), which biases precision down, not up.
- **Live pages vs pinned snapshots:** Conductor reads live vendor pages; audit labels against the pinned snapshot corpus. Status/incident claims can drift between snapshot and run time.
- **Baseline raw outputs are frozen** from the round-2 benchmark and re-labeled by this same audit; baseline latency/tokens are from the original baseline runs.

## Reproduce

```bash
node bench/snapshot.mjs   # pin source snapshots (hashes in tasks.json)
node bench/run.mjs --reps 2
node bench/audit.mjs
node bench/report.mjs
```

Raw per-run outputs: `bench/raw/`. Per-claim labels: `bench/results.json` (auditRows).
Gold checklist + traps: `bench/gold.json` (every gold evidence substring machine-verified against snapshots).
