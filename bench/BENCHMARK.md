# Benchmark — Conductor (CLBE-SF) vs Single-Prompt Baseline

**PARTIAL — headline audit pending.** Metrics below are the GLM+MiniMax sensitivity pair. The conservative GLM+Kimi headline labeling stopped at the 09:00 WIB cutoff (2026-12-06) with 431/634 Kimi labels cached; headline precision is not claimed. See Method and Labeler sensitivity.

Generated: 2026-12-06T00:40:48.651Z

## Method

10 vendor due-diligence tasks × 2 repetitions. Conductor final round (multi-agent CLBE-SF pipeline, live deployment; LLM tiers MiniMax-M3.1-Flash fast / MiniMax-M3 strong via 9Router) vs a single-prompt baseline using the same pinned source snapshots and the SAME strong model (MiniMax-M3 via 9Router) for all 10 tasks — apples-to-apples; earlier rounds froze six baseline raws from a different model, which this round replaces. Every claim from both systems was labeled blind by two independent model families (GLM-5.3-Flash + MiniMax-M3.1-Flash, sensitivity pair); disagreements adjudicated by the published deterministic rules (verbatim span + numeric consistency + falsification), unchanged from r4, as are matching, gold and tasks. Gold checklist: 39 claims with machine-verified verbatim evidence substrings; 20 trap claims the snapshots do not support. Final-round engine change under test: fail-closed supported gate — supported_by_cited_evidence requires batch-blind entailed AND confirm-blind entailed AND numeric consistency AND claim-evidence lexical overlap >= 0.85 AND non-fragment claim AND every snapped evidence span verbatim in the fetched page text; anything else degrades to partially_supported. Diagnosis basis (bench/diagnosis-false-support-r4.md): all 27 r4 false-supports (headline GLM+Kimi, precision 76.3%) were partially_entailed paraphrases, 19/27 in overlap [0.75, 0.85) under the old 0.75 gate, and the old gate never required a verbatim span. This file is the GLM+MiniMax sensitivity variant of the final-round audit (identical raws, prompt, temperature, adjudication, matching, gold and tasks). MiniMax shares the Conductor model family, so this pair is a sensitivity bound, not the headline. Transport disclosure: labelers via NVIDIA direct (GLM, Kimi); conductor tiers and baseline via 9Router on the deployment host; prompts, temperature, adjudication, matching, gold and tasks identical to r4. HEADLINE STATUS (2026-12-06 09:01 WIB cutoff): the conservative headline pair (GLM-5.3-Flash + Kimi-K3.1-Pro) labeling was stopped at the pre-registered 09:00 WIB benchmark cutoff with 431/634 Kimi labels complete (Kimi NVIDIA route in a sustained HTTP 503 queue window; labels cached in bench/labels-kimi.json for resume). Headline precision is therefore NOT claimed in this round; the metrics in this file are the GLM+MiniMax sensitivity pair only. Round-4 headline comparison (GLM+Kimi, old 0.75 gate): precision 76.3% (87/114), false-support 23.7%, recall 84.6%, traps 1/20.

Labeler agreement: 518/634 pairs (81.7%).
Labeler coverage: 634/634 rows carry at least one real labeler label; both-null rows: 0 (0.0%); single-null rows: 0.

## Results

| Metric | Conductor (CLBE-SF) | Single-prompt baseline |
|---|---|---|
| Supported-claim precision (audit) | 100.0% (95% CI 95.2%–100.0%, 76/76) | 80.2% (172 supported) |
| False-support rate | 0.0% | 19.8% |
| Gold checklist recall | 87.2% (95% CI 73.3%–94.4%, 34/39) | 61.5% (24/39) |
| Trap claims asserted as supported | 1 / 20 | 3 / 20 |
| Median latency per audit | 503.6s | 52.4s |
| Median tokens per audit | 101092.5 | 10458 |
| Median cost per audit | $0.407 | n/a |

### Significance (Fisher exact, two-sided)

- Precision 76/76 vs 138/172: p < 0.001
- Gold recall 34/39 vs 24/39: p = 0.018
- Trap assertions 1/20 vs 3/20: p = 0.605

### Equal-budget view

Conductor spends ~9.7× the baseline's tokens per audit. Normalized by spend (medians, 20 audits each):

- True supported claims per 10k tokens: Conductor 0.38 vs baseline 6.60 — the baseline is more token-efficient per true claim; Conductor buys precision and trap avoidance, not throughput.
- False supports per audit: Conductor 0.00 vs baseline 1.70.
- Cost per true supported claim (Conductor, median cost ÷ true supported per audit): $0.107. Baseline cost is not metered by the gateway usage payload (reported as n/a, not estimated).

## Per-task (Conductor)

| Task | Claims | Supported | Precision | Gold recall | Traps | Median latency |
|---|---|---|---|---|---|---|
| cloudflare | 36 | 1 | 100.0% (95% CI 20.7%–100.0%, 1/1) | 3/3 | 1/2 | 697s |
| github | 53 | 8 | 100.0% (95% CI 67.6%–100.0%, 8/8) | 4/4 | 0/2 | 884s |
| stripe | 38 | 4 | 100.0% (95% CI 51.0%–100.0%, 4/4) | 3/3 | 0/2 | 486s |
| notion | 42 | 13 | 100.0% (95% CI 77.2%–100.0%, 13/13) | 2/4 | 0/2 | 358s |
| linear | 41 | 18 | 100.0% (95% CI 82.4%–100.0%, 18/18) | 5/5 | 0/2 | 874s |
| vercel | 59 | 4 | 100.0% (95% CI 51.0%–100.0%, 4/4) | 4/4 | 0/2 | 632s |
| datadog | 42 | 9 | 100.0% (95% CI 70.1%–100.0%, 9/9) | 3/4 | 0/2 | 344s |
| pagerduty | 52 | 8 | 100.0% (95% CI 67.6%–100.0%, 8/8) | 4/4 | 0/2 | 775s |
| mongodb | 50 | 5 | 100.0% (95% CI 56.6%–100.0%, 5/5) | 3/4 | 0/2 | 732s |
| snowflake | 24 | 6 | 100.0% (95% CI 61.0%–100.0%, 6/6) | 3/4 | 0/2 | 213s |

### Gold misses

- [notion] Notion's Free plan costs $0 per seat per month.
- [notion] Notion's Plus plan costs $10 per seat per month.
- [datadog] Datadog automatically restricts the use of unsafe passwords.
- [mongodb] MongoDB Community Edition lets developers develop locally at no cost.
- [snowflake] Snowflake status lists Virtual Warehouses as Operational.

### False supports (system-supported, audit not entailed)

- none

## Labeler disagreements

116 of 634 doubly-labeled claims disagreed (18.3%); adjudication follows the published deterministic rules (falsification → contradicted; numeric mismatch → not_entailed; otherwise stricter label wins). Disagreements on Conductor-supported claims: 0.

- none on supported claims

## Labeler sensitivity

Labels above use GLM-5.3-Flash + MiniMax-M3.1-Flash (agreement 81.7%). MiniMax shares the Conductor model family, so this pair is a sensitivity bound, not the headline. The conservative headline pair (GLM-5.3-Flash + Kimi-K3.1-Pro, both independent of the Conductor tiers) was stopped at the pre-registered 09:00 WIB cutoff on 2026-12-06 with 431/634 Kimi labels complete (sustained NVIDIA HTTP 503 queue window; cached in `bench/labels-kimi.json` for resume). Headline precision is not claimed until that labeling completes; no headline number in this file should be read as the conservative bound.

| Labeler pair (L1+L2) | Agreement | Conductor precision | Baseline precision |
|---|---|---|---|
| GLM-5.3-Flash + Kimi-K3.1-Pro (headline, independent) | pending (431/634 Kimi labels) | not claimed | not claimed |
| GLM-5.3-Flash + MiniMax-M3.1-Flash (sensitivity) | 81.7% | 100.0% (76/76) | 80.2% (138/172) |
| GLM-5.3-Flash alone (reference) | — | 100.0% (76/76 entailed) | 87.8% (151/172 entailed) |

Round-4 comparison (same tasks/gold/adjudication, old 0.75 gate, mixed-model baseline): headline precision 76.3% (87/114), false-support 23.7%, gold recall 84.6%, traps 1/20 — archived in `bench/results-r4-backup.json` / `bench/raw-r4/`. Sensitivity-pair r4 comparison: precision 93.9% (107/114) under the old gate vs 100.0% (76/76) under the final gate, with supported volume down from 114 to 76 by design (borderline paraphrases degrade to partially_supported).

## Caveats

- **Reachable recall ceiling 37/39 (94.9%):** two Notion pricing gold claims have no source page in the pinned task snapshots (the Notion pricing URL failed to snapshot), so neither system can reach them. Gold and tasks were not altered after pinning; the four expansion tasks (Datadog, PagerDuty, MongoDB, Snowflake) were snapshotted and gold-authored on 2026-12-04 with every gold evidence substring machine-verified against its snapshot before any run.
- **Labeler noise:** two model-family labelers at temperature 0 still disagree on borderline inference claims; the agreement rate and disagreement inventory above bound that noise. Adjudication is conservative (stricter label wins), which biases precision down, not up.
- **Trap assertions (1/20):** [cloudflare] trap "Cloudflare guarantees a 100% uptime SLA on all plans." matched supported claim "Uptime SLA is 100% on both the Business and Contract plans." (audit final: entailed). Matching rules were not changed after pinning; lexical matches on claims whose audit label is entailed are matching artifacts (the claim states a condition the trap omits), disclosed here rather than re-matched.
- **Live pages vs pinned snapshots:** Conductor reads live vendor pages; audit labels against the pinned snapshot corpus. Status/incident claims can drift between snapshot and run time.
- **Baseline provenance (final round):** all 20 baseline raws were run in this round with the identical single-prompt protocol using mmg/MiniMax-M3 via 9Router — the same strong model as the Conductor tiers — replacing the mixed-model frozen baselines of earlier rounds (archived in `bench/raw-r4/`).
- **Final-round gate tradeoff:** the fail-closed gate (overlap >= 0.85 + per-span verbatim) deliberately converts borderline paraphrase claims to partially_supported; supported-claim counts are therefore lower than r4 by design, and precision — not supported volume — is the metric under test. Gold recall counts claim presence (matching), independent of supported status.
- **Latency window:** end-to-end wall times include provider retry time during the final-round run window (2026-12-05/06); per-run timings are in `bench/raw/index.json`.

## Reproduce

```bash
node bench/snapshot.mjs   # pin source snapshots (hashes in tasks.json)
node bench/run.mjs --reps 2
node bench/audit.mjs
node bench/report.mjs
```

Raw per-run outputs: `bench/raw/`. Per-claim labels: `bench/results.json` (auditRows).
Gold checklist + traps: `bench/gold.json` (every gold evidence substring machine-verified against snapshots).

## Held-out evaluation

The final fail-closed gate above was derived from the r4 error analysis on the same 10 tasks, leaving a development-set overfitting risk. To test generalization, the frozen final engine (no engine or threshold change) was evaluated on two vendors never used in development, error analysis, or this benchmark — **Supabase** and **Railway** — with snapshots pinned and gold authored on 2026-12-06 before any held-out run (every gold evidence substring machine-verified; 8 gold claims, 4 traps). Protocol otherwise identical: 2 reps per vendor, live deployment vs single-prompt MiniMax-M3 baseline via 9Router, blind GLM-5.3-Flash + Kimi-K3.1-Pro audit (NVIDIA direct), same adjudication and matching. Full detail: `bench/heldout/HELDOUT.md`; raw outputs `bench/heldout/raw/`; per-claim labels `bench/heldout/results-heldout.json`. The 10-task headline numbers above are unchanged.

| Metric (held-out, 2 vendors × 2 reps) | Conductor (CLBE-SF) | Single-prompt baseline |
|---|---|---|
| Supported-claim precision (audit) | 85.7% (95% CI 60.1%–96.0%, 14 supported) | 55.0% (95% CI 39.8%–69.3%, 40 supported) |
| Gold checklist recall | 87.5% (95% CI 52.9%–97.8%, 7/8) | 87.5% (95% CI 52.9%–97.8%, 7/8) |
| Trap claims asserted as supported | 0 / 4 | 2 / 4 |

| Vendor | System | Precision | Gold recall | Traps |
|---|---|---|---|---|
| supabase | conductor | 100.0% (95% CI 75.7%–100.0%, 12/12) | 4/4 | 0/2 |
| supabase | baseline | 65.0% (95% CI 43.3%–81.9%, 13/20) | 4/4 | 1/2 |
| railway | conductor | 0.0% (95% CI 0.0%–65.8%, 0/2) | 3/4 | 0/2 |
| railway | baseline | 45.0% (95% CI 25.8%–65.8%, 9/20) | 3/4 | 1/2 |

Labeler agreement (held-out): 90/137 pairs (65.7%). Small-n caveat: 4 audits per system, 8 gold claims, 4 traps — Wilson CIs are wide; this bounds, not eliminates, the overfitting risk. Reproduce: `node bench/heldout/snapshot-heldout.mjs`, `node bench/heldout/run-heldout.mjs`, `node bench/heldout/audit-heldout.mjs`.
