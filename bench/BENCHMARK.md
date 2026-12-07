# Benchmark — Conductor (CLBE-SF) vs Single-Prompt Baseline

**R6.2 — headline claimed.** Round R6.2 (2026-12-06): headline pair (GLM-5.3-Flash + Kimi-K3.1-Pro) supported-claim precision 96.6% (141/146) vs baseline 68.0% (119/175); sensitivity pair (GLM-5.3-Flash + MiniMax-M3.1-Flash) 98.6% (144/146) vs baseline 86.9% (152/175). Both audits cover the identical 565 claims. Prior rounds (final round, R6, r4) are archived and reported as prior rounds below — they are not the R6.2 numbers.

Generated: headline audit 2026-12-06T22:42:47.560Z (`bench/results-r62.json`, published as `bench/results.json` / `bench/results-headline-glm-kimi.json`); sensitivity audit 2026-12-07T00:29:53.182Z (`bench/results-r62-minimax-l2.json`).

## Method

10 vendor due-diligence tasks × 2 repetitions, identical tasks/snapshots/gold/traps to the final round. Conductor **R6.2 engine** (live deployment; LLM tiers MiniMax-M3.1-Flash fast / MiniMax-M3 strong via 9Router) vs a single-prompt baseline using the same pinned source snapshots and the SAME strong model (MiniMax-M3 via 9Router) — apples-to-apples.

**Engine changes under test.** The fail-closed supported gate from the final round is unchanged (supported requires blind-entailed + numeric consistency + claim-evidence lexical overlap >= 0.85 + non-fragment claim + every snapped evidence span verbatim in the fetched page text; anything else degrades to partially_supported). R6 added tiered entailment (strong-tier confirm only for borderline overlap [0.85, 0.92) or borderline batch verdicts), a content-addressed entailment cache, an adaptive scheduler, span-centered prompt trim, an adaptive anti-silence gate with per-claim confidence bands, and deterministic planner/critic/formatter cores. R6.2 adds regression fixes from R6 truncation data: completion caps resized with cap-escalation + deterministic truncation salvage and single-item/array wrapping in structured repair; gap research as per-target full-text singles; anti-silence re-extraction only when supported < 3; critic-empty verdict rebuild with explicit degraded marking; duplicate-execution lock and stale-generation write guards. The R6.2 rerun driver drops and retries any failed, degraded, or verdict-empty conductor run, and the audit refuses to publish if one reaches it (R6.2 fallbackRuns: none).

**Baseline reuse (disclosed).** Baseline raws were NOT rerun in R6.2: the 20 baseline raws from the R6 round (`bench/raw-r6/`, MiniMax-M3 via 9Router, identical single-prompt protocol and snapshots) are reused, and their labels are reused from the R6 label caches. Baseline metrics therefore reproduce the R6 round exactly under both pairs (headline pair, R6.2: 68.0%, 119/175; sensitivity pair, R6.2: 86.9%, 152/175 — identical to R6). The R6.2 comparison is R6.2-engine conductor raws (`bench/raw-r62/`) against those reused baseline raws. Conductor claims: 372 (146 supported); baseline claims: 193 (175 supported); 565 claims audited in total.

**Headline labeling (GLM+Kimi, R6.2).** Every claim from both systems was labeled blind by GLM-5.3-Flash + Kimi-K3.1-Pro via NVIDIA direct, using the frozen HEAD 3fed178 blind-entailment prompt (`bench/entailment-frozen-3fed178.js`), temperature 0. Disagreements are adjudicated by the published deterministic rules (verbatim span + numeric consistency + falsification; otherwise the stricter label wins), unchanged, as are matching, gold and tasks. Gold checklist: 39 claims with machine-verified verbatim evidence substrings; 20 trap claims the snapshots do not support. Label-cache reuse (disclosed): the R6.2 caches (`bench/labels-r62-glm.json`, `bench/labels-r62-kimi.json`) were seeded from the R6 caches (exact task|rep|system|claim|evidence key hits, covering the whole reused baseline) plus a hash(claim+evidence) reuse map built from `bench/results-r6.json` auditRows for conductor claims identical in wording+evidence to an R6 claim; only cache misses received fresh labels. The audit ran three passes (transport completion); the final pass recorded 564 reused pairs and 1 fresh labeler call as the caches completed (`labelReuse` in `bench/results-r62.json`). A reused label is the label returned for an identical labeling request (same model, prompt, temperature) — it is not an independent re-label.

Labeler agreement — headline pair, R6.2: 470/565 pairs (83.2%).
Labeler coverage — headline pair, R6.2: 565/565 rows carry both labeler labels; null rows: 0.

**Sensitivity labeling (GLM+MiniMax, R6.2).** The sensitivity audit (`bench/relabel-l2-minimax-r62.mjs`) covers the identical 565 auditRows. GLM labeler1 labels are preserved from the headline audit and verified 565/565 against `bench/labels-r62-glm.json` (exact-key match). Labeler2 is MiniMax-M3.1-Flash via 9Router (mmg, deployment host) under the identical frozen blind prompt, temperature 0, with retry/backoff transport handling; 0 null labels. MiniMax label reuse (disclosed): 232/565 labels reused from the R6 sensitivity audit (`bench/labels-r6-minimax.json`) by hash(task|claim|evidence) — identical labeling requests (same model, prompt, temperature; the request depends only on claim + evidence, or the task corpus excerpt when evidence is empty) — and 333/565 received fresh 9Router calls in the R6.2 sensitivity run (`labelReuse` in `bench/results-r62-minimax-l2.json`). Adjudication is identical to `bench/audit-r62.mjs` (replay-validated: the sensitivity adjudication code reproduces the headline finalLabels 565/565 from the GLM+Kimi labels). MiniMax shares the Conductor model family, so this pair is a sensitivity bound, not the headline.

Labeler agreement — sensitivity pair, R6.2: 515/565 pairs (91.2%).
Labeler coverage — sensitivity pair, R6.2: 565/565 rows carry both labeler labels; null rows: 0.

Transport disclosure: headline labelers via NVIDIA direct (GLM, Kimi); sensitivity labeler2 via 9Router on the deployment host; conductor tiers and baseline via 9Router on the deployment host. Prompts, temperature, adjudication, matching, gold and tasks are identical across pairs and rounds; only the labeler2 family and transport differ between the two R6.2 audits.

## Results

<!-- BENCH:BEGIN -->
<!-- generated by tools/gen-benchmark-tables.mjs from bench/results-headline-glm-kimi.json (2026-12-06T22:42:47.560Z) + bench/results-r62-minimax-l2.json (2026-12-07T00:29:53.182Z); do not edit by hand -->

Round **R6.2** (identical 565 claims, conductor `bench/raw-r62/` + baseline reused from `bench/raw-r6/`). Labeler pairs: **headline pair (GLM-5.3-Flash + Kimi-K3.1-Pro), R6.2** is the conservative headline; **sensitivity pair (GLM-5.3-Flash + MiniMax-M3.1-Flash), R6.2** is a sensitivity bound (MiniMax shares the Conductor model family). Every figure below names its pair and round.

| Metric | Conductor (CLBE-SF) | Single-prompt baseline |
|---|---|---|
| Supported-claim precision — headline pair (GLM-5.3-Flash + Kimi-K3.1-Pro), R6.2 | 96.6% (95% CI 92.2%–98.5%, 141/146) — headline R6.2 | 68.0% (95% CI 60.8%–74.5%, 119/175) — headline R6.2 |
| Supported-claim precision — sensitivity pair (GLM-5.3-Flash + MiniMax-M3.1-Flash), R6.2 | 98.6% (95% CI 95.1%–99.6%, 144/146) — sensitivity R6.2 | 86.9% (95% CI 81.1%–91.1%, 152/175) — sensitivity R6.2 |
| False-support rate — headline pair, R6.2 | 3.4% | 32.0% |
| False-support rate — sensitivity pair, R6.2 | 1.4% | 13.1% |
| Gold checklist recall — R6.2 claims (matching-based, pair-independent) | 79.5% (95% CI 64.5%–89.2%, 31/39) | 69.2% (27/39) |
| Trap claims asserted as supported — R6.2 | 1 / 20 | 3 / 20 |
| Median latency per audit — R6.2 | 218.9s | 37.8s |
| Median tokens per audit — R6.2 | 81042.5 | 11690 |
| Median cost per audit — R6.2 | $0.223 | n/a |
| Labeler agreement — headline pair, R6.2 | 470/565 (83.2%) | — |
| Labeler agreement — sensitivity pair, R6.2 | 515/565 (91.2%) | — |

Per-task supported-claim precision (headline pair, R6.2, derived from blind audit labels):

| Task | Pair | Conductor supported | Conductor precision | Baseline supported | Baseline precision |
|---|---|---|---|---|---|
| cloudflare | headline R6.2 | 10 | 100.0% (10/10) | 13 | 69.2% (9/13) |
| datadog | headline R6.2 | 17 | 100.0% (17/17) | 16 | 62.5% (10/16) |
| github | headline R6.2 | 13 | 100.0% (13/13) | 16 | 37.5% (6/16) |
| linear | headline R6.2 | 22 | 95.5% (21/22) | 19 | 78.9% (15/19) |
| mongodb | headline R6.2 | 18 | 94.4% (17/18) | 20 | 80.0% (16/20) |
| notion | headline R6.2 | 22 | 90.9% (20/22) | 19 | 84.2% (16/19) |
| pagerduty | headline R6.2 | 13 | 100.0% (13/13) | 20 | 55.0% (11/20) |
| snowflake | headline R6.2 | 1 | 100.0% (1/1) | 16 | 75.0% (12/16) |
| stripe | headline R6.2 | 16 | 100.0% (16/16) | 16 | 75.0% (12/16) |
| vercel | headline R6.2 | 14 | 92.9% (13/14) | 20 | 60.0% (12/20) |

Per-task supported-claim precision (sensitivity pair, R6.2, derived from blind audit labels):

| Task | Pair | Conductor supported | Conductor precision | Baseline supported | Baseline precision |
|---|---|---|---|---|---|
| cloudflare | sensitivity R6.2 | 10 | 100.0% (10/10) | 13 | 61.5% (8/13) |
| datadog | sensitivity R6.2 | 17 | 100.0% (17/17) | 16 | 87.5% (14/16) |
| github | sensitivity R6.2 | 13 | 100.0% (13/13) | 16 | 81.3% (13/16) |
| linear | sensitivity R6.2 | 22 | 100.0% (22/22) | 19 | 89.5% (17/19) |
| mongodb | sensitivity R6.2 | 18 | 100.0% (18/18) | 20 | 85.0% (17/20) |
| notion | sensitivity R6.2 | 22 | 95.5% (21/22) | 19 | 94.7% (18/19) |
| pagerduty | sensitivity R6.2 | 13 | 100.0% (13/13) | 20 | 75.0% (15/20) |
| snowflake | sensitivity R6.2 | 1 | 100.0% (1/1) | 16 | 93.8% (15/16) |
| stripe | sensitivity R6.2 | 16 | 100.0% (16/16) | 16 | 100.0% (16/16) |
| vercel | sensitivity R6.2 | 14 | 92.9% (13/14) | 20 | 95.0% (19/20) |
<!-- BENCH:END -->

### Significance (Fisher exact, two-sided, R6.2)

- Headline precision 141/146 vs 119/175 (headline pair, R6.2): p < 0.001
- Sensitivity precision 144/146 vs 152/175 (sensitivity pair, R6.2): p < 0.001
- Gold recall 31/39 vs 27/39 (R6.2): p = 0.437
- Trap assertions 1/20 vs 3/20 (R6.2): p = 0.605

### Equal-budget view (R6.2)

Conductor spends ~6.9× the baseline's tokens per audit (medians, 20 audits each; baseline raws reused from R6). Normalized by spend:

- True supported claims per 10k tokens (headline pair, R6.2): Conductor 0.87 vs baseline 5.09 — the baseline is more token-efficient per true claim; Conductor buys precision and trap avoidance, not throughput.
- True supported claims per 10k tokens (sensitivity pair, R6.2): Conductor 0.89 vs baseline 6.50.
- False supports per audit (headline pair, R6.2): Conductor 0.25 vs baseline 2.80. (Sensitivity pair, R6.2): Conductor 0.10 vs baseline 1.15.
- Cost per true supported claim (Conductor, median cost ÷ true supported per audit, headline pair, R6.2): $0.032. Baseline cost is not metered by the gateway usage payload (reported as n/a, not estimated).

### Label-reuse delta, stated explicitly (R6.3)

The `labelReuse` counter in `bench/results-r62.json` (`reusedPairs: 564, freshLabelerCalls: 1`) counts cache hits **in the final audit pass only** — by then the R6.2 caches were already complete, so it must not be read as "564 of 565 labels were never freshly produced in R6.2". The claim-level delta between rounds is:

- **232 of 565** R6.2 audit rows are identical labeling requests to an R6 row (same `task|claim|evidence`; the labeling request depends only on claim + evidence, or the task corpus excerpt when evidence is empty). Their GLM+Kimi labels were reused from the R6 caches — verified **0 label mismatches** (labeler1, labeler2 and finalLabel all identical) between `bench/results-r6.json` and `bench/results-r62.json` on those 232 rows. The 232 include the entire reused baseline (193 claims; baseline raws were not rerun, see above) plus 39 conductor claims whose wording+evidence survived the engine change unchanged.
- **333 of 565** rows are new labeling requests (changed or new conductor claims) and received **fresh GLM+Kimi labeler calls during the R6.2 audit passes** before the caches completed; the final pass then found them in cache. The same 232/333 split holds for the sensitivity pair's MiniMax labeler (`labelReuse` in `bench/results-r62-minimax-l2.json`: 232 reused from the R6 sensitivity audit, 333 fresh calls).
- A reused label is the label returned for an identical request (same model, frozen prompt, temperature 0) — reuse is exact-request memoization, not an independent re-label, and it is disclosed as such. **Fresh-label spot check (R6.3):** 30 claims sampled from the 232 reused pairs (published seed 20261207) were relabeled with fresh GLM+Kimi calls under the identical frozen prompt; agreement with the cached labels (`bench/spotcheck-r63.json`, 2026-12-07T04:24:46Z): **GLM 30/30 (100%, headline pair labeler1 fresh-vs-cache agreement)**, **Kimi 26/30 (86.7%)** — below the 90% target for Kimi, reported as measured. All 4 Kimi disagreements are baseline claims flipping on the entailed ↔ partially_entailed boundary (2 in each direction); under the published stricter-wins adjudication they would flip 2 baseline finals each way (net zero change to baseline true-supported count, and zero conductor claims affected), so the spot check bounds the reuse risk to labeler sampling noise on borderline baseline claims rather than systematic cache drift. GLM's perfect 30/30 shows the cache itself is faithful to the identical-request labels.

### Quality–cost operating points (measured, across rounds)

Each row is a **measured operating point of a shipped engine round** (medians over 20 audits, 10 tasks × 2 reps; precision/recall from that round's headline GLM+Kimi audit unless noted). This is a cross-round frontier, **not** a single-engine parameter sweep: engine changes between rounds (fail-closed gate, tiered entailment, deterministic cores, truncation fixes) move several knobs at once, so the curve shows what each round actually delivered per second/dollar, not a controlled latency–quality trade-off curve.

| Operating point | Median latency | Median cost | Supported-claim precision (headline pair) | Gold recall | Median tokens |
|---|---|---|---|---|---|
| Single-prompt baseline (R6.2 audit; raws reused from R6) | 37.8s | n/a (gateway usage carries no price) | 68.0% (119/175) | 69.2% (27/39) | 11,690 |
| Single-prompt baseline (final-round audit, same raws, earlier pair) | 52.4s | n/a | 54.7% (94/172) headline final round | 61.5% (24/39) | 10,458 |
| Conductor — final round (fail-closed gate) | 503.6s | $0.41 | 93.4% (71/76) | 87.2% (34/39) | 101,093 |
| Conductor — R6 (tiered entailment + deterministic cores) | 485.6s | $0.274 | 90.8% (99/109; headline pair) | 64.1% (25/39) | 103,252 |
| Conductor — R6.2 (truncation fixes) | 218.9s | $0.223 | 96.6% (141/146) | 79.5% (31/39) | 81,043 |
| Equal-budget self-consistency (held-out R6, 4 vendors × 2 reps) | 1,150.6s median | n/a | 68.8% (75/109; 3-labeler majority) | 71.9% (23/32) | 102,112 median (≈ Conductor's 98,195; per-run ratios 0.75–1.07, see HELDOUT-R6.md) |

Reading: R6.2 dominates the final-round point on latency (218.9s vs 503.6s), cost ($0.223 vs $0.41) and precision (96.6% vs 93.4%, headline pair) while giving back recall (79.5% vs 87.2%) — the fail-closed gate prefers withholding to asserting. R6's recall dip (64.1%) was measured, diagnosed as truncation-driven claim loss, and partially recovered in R6.2. The baseline is 5.8× faster than R6.2 and far more token-efficient per true claim (see Equal-budget view above); what Conductor's spend buys is precision (+28.6 points, headline pair, R6.2) and trap avoidance (1/20 vs 3/20 asserted), not throughput. The held-out equal-budget point is the controlled same-budget comparison: at essentially Conductor's token spend (median 102,112 vs 98,195 tokens; 5 of 8 runs at ratio ≥1.017, 3 runs finalized at 0.75–0.86 after a provider credential outage, disclosed in `bench/heldout/HELDOUT-R6.md`), self-consistency reaches 68.8% precision and 71.9% gold recall against Conductor's 100.0% (82/82, headline pair, held-out audit) and 75.0% — the same-budget gap is precision, bought by the fail-closed gate, at 3.7× lower latency (308.1s vs 1,150.6s median).

## Per-task detail

Per-task precision is in the generated tables above (headline + sensitivity pairs, R6.2). Gold misses and false supports follow.

### Gold misses (Conductor, R6.2)

- [cloudflare] Cloudflare's status page shows scheduled maintenance for São Paulo (GRU).
- [notion] Notion's Free plan costs $0 per seat per month.
- [notion] Notion's Plus plan costs $10 per seat per month.
- [datadog] Datadog proactively detects private API or application keys uploaded to a public GitHub repository.
- [mongodb] MongoDB Atlas M0 includes 512 MB storage and is free forever.
- [mongodb] MongoDB Community Edition lets developers develop locally at no cost.
- [snowflake] Snowflake status lists Virtual Warehouses as Operational.
- [snowflake] Snowflake status lists Snowpark Container Services as Operational.

### False supports (system-supported, audit not entailed, R6.2)

Headline pair (GLM+Kimi), R6.2 — 5 conductor false supports:

- [notion] Notion data residency is available to Enterprise customers only. (audit: partially_entailed)
- [notion] Notion data residency is available to Enterprise customers only. (audit: not_entailed)
- [linear] Linear audit logs track important workspace events over the last 3 months. (audit: partially_entailed)
- [vercel] Vercel resolved elevated errors purchasing .app, .dev, and .com domains. (audit: partially_entailed)
- [mongodb] Named Technical Support Engineers assigns a dedicated engineer based on the team … (audit: partially_entailed)

Sensitivity pair (GLM+MiniMax), R6.2 — 2 conductor false supports:

- [notion] Notion data residency is available to Enterprise customers only. (audit: not_entailed)
- [vercel] Vercel lists Next.js, Vercel Agent, Vercel Plugin, Open Source, Domains and v0. (audit: partially_entailed)

## Labeler disagreements (R6.2)

Headline pair, R6.2: 95 of 565 doubly-labeled claims disagreed (16.8%); adjudication follows the published deterministic rules (falsification → contradicted; numeric mismatch → not_entailed; otherwise stricter label wins). Disagreements on Conductor-supported claims (headline pair, R6.2): 5 — the five headline false supports above (GLM entailed / Kimi stricter in 4, GLM not_entailed / Kimi entailed in 1).

Sensitivity pair, R6.2: 50 of 565 doubly-labeled claims disagreed (8.8%). Disagreements on Conductor-supported claims (sensitivity pair, R6.2): 1 — [vercel] "Vercel lists Next.js, Vercel Agent, Vercel Plugin, Open Source, Domains and v0." (GLM entailed / MiniMax partially_entailed → partially_entailed).

## Labeler sensitivity

Both R6.2 pairs share the GLM labeler1 labels by design; the pairs differ only in labeler2 family (Kimi-K3.1-Pro independent vs MiniMax-M3.1-Flash, which shares the Conductor model family). The sensitivity pair is therefore an upper sensitivity bound, and the headline pair is the conservative claim.

| Labeler pair (L1+L2) | Agreement | Conductor precision | Baseline precision |
|---|---|---|---|
| GLM-5.3-Flash + Kimi-K3.1-Pro (headline, independent), R6.2 | 83.2% (470/565) | 96.6% (141/146) — headline R6.2 | 68.0% (119/175) — headline R6.2 |
| GLM-5.3-Flash + MiniMax-M3.1-Flash (sensitivity), R6.2 | 91.2% (515/565) | 98.6% (144/146) — sensitivity R6.2 | 86.9% (152/175) — sensitivity R6.2 |
| GLM-5.3-Flash alone (sensitivity reference, single labeler), R6.2 | — | 99.3% (145/146 entailed) — sensitivity R6.2 | 96.0% (168/175 entailed) — sensitivity R6.2 |

Prior rounds (same tasks/gold/adjudication/matching; reported as prior rounds, not R6.2 numbers):

- Final round (fail-closed gate introduced; conductor raws `bench/raw/`, 634 claims): headline pair precision 93.4% (71/76) vs baseline 54.7% (94/172) — headline final round; sensitivity pair precision 100.0% (76/76) vs baseline 80.2% (138/172) — sensitivity final round, archived in `bench/results-finalround-backup.json`; gold recall 87.2% (34/39) vs 61.5% (24/39); traps 1/20 vs 3/20; median latency 503.6s vs 52.4s.
- R6 (pre-R6.2 engine; conductor raws `bench/raw-r6/`, 451 claims): headline pair precision 90.8% (99/109) vs baseline 68.0% (119/175) — headline R6, `bench/results-r6.json`; sensitivity pair precision 92.7% (101/109) vs baseline 86.9% (152/175) — sensitivity R6, `bench/results-r6-minimax-l2.json`; gold recall 64.1% (25/39); traps 1/20; median latency 485.6s. The R6.2 baseline numbers reproduce the R6 baseline exactly because the baseline raws and labels are reused (see Method).
- Round 4 (old 0.75 gate, mixed-model baseline): headline pair precision 76.3% (87/114) — headline r4, archived in `bench/results-r4-backup.json` / `bench/raw-r4/`; the r4 error analysis (`bench/diagnosis-false-support-r4.md`) motivated the final-round fail-closed gate.

## Caveats

- **Reachable recall ceiling 37/39 (94.9%):** two Notion pricing gold claims have no source page in the pinned task snapshots (the Notion pricing URL failed to snapshot), so neither system can reach them; both systems miss both in R6.2. Gold and tasks were not altered after pinning; the four expansion tasks (Datadog, PagerDuty, MongoDB, Snowflake) were snapshotted and gold-authored on 2026-12-04 with every gold evidence substring machine-verified against its snapshot before any run.
- **Labeler noise:** two model-family labelers at temperature 0 still disagree on borderline inference claims; the agreement rates and disagreement inventories above bound that noise. Adjudication is conservative (stricter label wins), which biases precision down, not up.
- **Label reuse:** reused labels (headline caches seeded from R6 + hash map; sensitivity MiniMax 232/565 reused from R6) are labels for identical requests (same model, frozen prompt, temperature 0), disclosed with counts in Method. They are not independent re-labels, so cross-round label agreement partly reflects reuse by construction; within R6.2, the headline-vs-sensitivity contrast isolates labeler2 family because GLM labels and claims are fully shared.
- **Trap assertions (1/20, headline and sensitivity audits, R6.2):** [cloudflare] trap "Cloudflare guarantees a 100% uptime SLA on all plans." matched supported claim "Cloudflare Business has a 100% Uptime SLA." (headline and sensitivity audits, R6.2: final entailed). Matching rules were not changed after pinning; lexical matches on claims whose audit label is entailed are matching artifacts (the claim states a condition the trap omits), disclosed here rather than re-matched.
- **Live pages vs pinned snapshots:** Conductor reads live vendor pages; audit labels against the pinned snapshot corpus. Status/incident claims can drift between snapshot and run time (R6.2 gold misses include Cloudflare/Snowflake status claims).
- **Baseline provenance (R6.2):** baseline raws are reused from the R6 round (`bench/raw-r6/`), run with the identical single-prompt protocol using mmg/MiniMax-M3 via 9Router — the same strong model as the Conductor tiers — and were not rerun for R6.2; baseline latency/token medians are the R6 round's. The final round had replaced the mixed-model frozen baselines of earlier rounds (archived in `bench/raw-r4/`).
- **Gate tradeoff:** the fail-closed gate (overlap >= 0.85 + per-span verbatim) deliberately converts borderline paraphrase claims to partially_supported; supported-claim counts are lower than r4 by design, and precision — not supported volume — is the metric under test. Gold recall counts claim presence (matching), independent of supported status.
- **Latency window:** R6.2 conductor wall times are from the 2026-12-06 run window on the deployment host and include provider retry time; per-run timings are in `bench/raw-r62/index.json`. Baseline timings are the reused R6 round's (`bench/raw-r6/index.json`).

## Reproduce

```bash
node bench/snapshot.mjs   # pin source snapshots (hashes in tasks.json)
bash bench/run-r62-vps.sh   # R6.2 conductor raws on the deployment host (baseline reused from raw-r6)
bash bench/run-r62-audit.sh   # headline audit GLM+Kimi -> bench/results-r62.json
node bench/relabel-l2-minimax-r62.mjs   # sensitivity audit GLM+MiniMax -> bench/results-r62-minimax-l2.json
node tools/gen-benchmark-tables.mjs   # regenerate tables in BENCHMARK.md / ARCHITECTURE.md / README.md
```

Raw per-run outputs: `bench/raw-r62/` (conductor, R6.2) + `bench/raw-r6/` (reused baseline). Per-claim labels: `bench/results-r62.json` (headline auditRows), `bench/results-r62-minimax-l2.json` (sensitivity auditRows). Label caches: `bench/labels-r62-glm.json`, `bench/labels-r62-kimi.json`, `bench/labels-r62-minimax.json`.
Gold checklist + traps: `bench/gold.json` (every gold evidence substring machine-verified against snapshots).

## Held-out evaluation (final-round engine)

The final fail-closed gate was derived from the r4 error analysis on the same 10 tasks, leaving a development-set overfitting risk. To test generalization, the frozen final-round engine (pre-R6/R6.2; no engine or threshold change) was evaluated on two vendors never used in development, error analysis, or this benchmark — **Supabase** and **Railway** — with snapshots pinned and gold authored on 2026-12-06 before any held-out run (every gold evidence substring machine-verified; 8 gold claims, 4 traps). Protocol otherwise identical: 2 reps per vendor, live deployment vs single-prompt MiniMax-M3 baseline via 9Router, blind GLM-5.3-Flash + Kimi-K3.1-Pro audit (headline pair, final-round engine), same adjudication and matching. Full detail: `bench/heldout/HELDOUT.md`; raw outputs `bench/heldout/raw/`; per-claim labels `bench/heldout/results-heldout.json`. The R6.2 engine has not been re-run on the held-out vendors; the held-out numbers below bound the final-round gate's generalization, and the R6.2 10-task numbers above are unchanged by them.

| Metric (held-out, 2 vendors × 2 reps) | Conductor (CLBE-SF) | Single-prompt baseline |
|---|---|---|
| Supported-claim precision (headline pair, final-round engine) | 85.7% (95% CI 60.1%–96.0%, 14 supported) — headline | 55.0% (95% CI 39.8%–69.3%, 40 supported) — headline |
| Gold checklist recall | 87.5% (95% CI 52.9%–97.8%, 7/8) | 87.5% (95% CI 52.9%–97.8%, 7/8) |
| Trap claims asserted as supported | 0 / 4 | 2 / 4 |

| Vendor | System | Precision | Gold recall | Traps |
|---|---|---|---|---|
| supabase | conductor (headline pair) | 100.0% (95% CI 75.7%–100.0%, 12/12) — headline | 4/4 | 0/2 |
| supabase | baseline (headline pair) | 65.0% (95% CI 43.3%–81.9%, 13/20) — headline | 4/4 | 1/2 |
| railway | conductor (headline pair) | 0.0% (95% CI 0.0%–65.8%, 0/2) — headline | 3/4 | 0/2 |
| railway | baseline (headline pair) | 45.0% (95% CI 25.8%–65.8%, 9/20) — headline | 3/4 | 1/2 |

Labeler agreement (held-out, headline pair): 90/137 pairs (65.7%). Small-n caveat: 4 audits per system, 8 gold claims, 4 traps — Wilson CIs are wide; this bounds, not eliminates, the overfitting risk. Reproduce: `node bench/heldout/snapshot-heldout.mjs`, `node bench/heldout/run-heldout.mjs`, `node bench/heldout/audit-heldout.mjs`.

## Engine history

- **Final round:** fail-closed supported gate (overlap >= 0.85 + per-span verbatim + numeric consistency + non-fragment), derived from the r4 false-support diagnosis. Archived: `bench/results-finalround-backup.json`, `bench/raw/`.
- **Lane-B / R6:** tiered entailment with gate equivalence (strong-tier confirm only for borderline claims; replay over final-round verdicts: supported set identical, confirm pairs 318 → 28), per-claim-type thresholds (prose floor 0.82 measured and rejected; 0.85 default kept), content-addressed entailment cache, adaptive anti-silence gate with per-claim confidence bands, deterministic planner/critic/formatter cores, and blind-entailment usage accounting. R6 rerun: `bench/BENCHMARK-r6.md`, `bench/results-r6.json`.
- **R6.2:** regression fixes listed in Method (cap-escalation + truncation salvage, per-target gap research, anti-silence only when supported < 3, critic-empty rebuild with degraded marking, duplicate-execution lock, stale-generation guards, drop-and-retry driver + audit refusal on fallback runs). R6.2 rerun: `bench/BENCHMARK-r62.md`, `bench/results-r62.json`; sensitivity: `bench/results-r62-minimax-l2.json`.
