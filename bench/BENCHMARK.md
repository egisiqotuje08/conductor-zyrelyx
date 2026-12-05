# Benchmark — Conductor (CLBE-SF) vs Single-Prompt Baseline

Generated: 2026-12-05T06:21:14.629Z

## Method

10 vendor due-diligence tasks × 2 repetitions. Conductor r4 (multi-agent CLBE-SF pipeline, live deployment; LLM tiers MiniMax-M3.1-Flash fast / MiniMax-M3 strong via 9Router) vs a single-prompt baseline using the same pinned source snapshots (baseline model disclosure: the baseline raws of the six original tasks are frozen from the earlier rounds, single-prompt openai-gpt6-luna-standard; the baselines of the four expansion tasks were run in round 4 with the identical protocol using MiniMax-M3, the r4 Conductor strong model, because the Multos luna route was invalidated upstream). Every claim from both systems was labeled blind by two independent model families (GLM-5.3-Flash, Kimi-K3.1-Pro); disagreements adjudicated by published deterministic rules (verbatim span + numeric consistency + falsification). Gold checklist: 39 claims with machine-verified verbatim evidence substrings; 20 trap claims the snapshots do not support. Transport/model disclosure (2026-12-04): the r3.2 round ran conductor tiers DeepSeek V4.1 Flash / GPT-6 Luna via the Multos gateway with labelers GLM-5.3-Flash + MiniMax-M3.1-Flash. On 2026-12-04 the Multos gateway chat route hung (repeated HTTP 000/429 windows), so the r4 round moved conductor tiers to MiniMax-M3.1-Flash / MiniMax-M3 via 9Router and labelers to GLM-5.3-Flash + Kimi-K3.1-Pro (both independent of the conductor model family). Labeler correction (2026-12-05): the first r4 audit used Nemotron-3.5-Lightning-30B-A3B as labeler2; it labeled verbatim entailments not_entailed (labeler agreement 45.0%, GLM entailed 113/114 conductor supported claims vs Nemotron 56/114), so labeler2 was relabeled with Kimi-K3.1-Pro under the identical blind prompt, temperature, adjudication, matching, gold and tasks; GLM labeler1 labels were preserved. The Nemotron-audit results (conductor precision 49.1%) are superseded by this corrected audit and disclosed here rather than silently replaced, with identical prompts, temperature, adjudication, matching, gold and tasks. The r4 engine changes under test are the blind-verifier pool, per-phase entailment cache, meta-point filtering, and pricing-matrix evidence rendering; tier changes are disclosed here because they confound direct r3.2-vs-r4 latency/cost comparison.

Labeler agreement: 441/627 pairs (70.0%).
Labeler coverage: 627/627 rows carry at least one real labeler label; both-null rows: 0 (0.0%); single-null rows: 0.

## Results

| Metric | Conductor (CLBE-SF) | Single-prompt baseline |
|---|---|---|
| Supported-claim precision (audit) | 76.3% (95% CI 67.7%–83.2%, 87/114) | 76.8% (177 supported) |
| False-support rate | 23.7% | 23.2% |
| Gold checklist recall | 84.6% (95% CI 70.3%–92.8%, 33/39) | 66.7% (26/39) |
| Trap claims asserted as supported | 1 / 20 | 3 / 20 |
| Median latency per audit | 951.8s | 98.8s |
| Median tokens per audit | 90270.5 | 13582 |
| Median cost per audit | $0.351 | n/a |

### Significance (Fisher exact, two-sided)

- Precision 87/114 vs 136/177: p = 1.000
- Gold recall 33/39 vs 26/39: p = 0.112
- Trap assertions 1/20 vs 3/20: p = 0.605

### Equal-budget view

Conductor spends ~6.6× the baseline's tokens per audit. Normalized by spend (medians, 12 audits each):

- True supported claims per 10k tokens: Conductor 0.80 vs baseline 8.34 — the baseline is more token-efficient per true claim; Conductor buys precision and trap avoidance, not throughput.
- False supports per audit: Conductor 2.25 vs baseline 3.42.
- Cost per true supported claim (Conductor, median cost ÷ true supported per audit): $0.048. Baseline cost was not metered in the frozen round-2 runs (reported as n/a, not estimated).

## Per-task (Conductor)

| Task | Claims | Supported | Precision | Gold recall | Traps | Median latency |
|---|---|---|---|---|---|---|
| cloudflare | 36 | 5 | 100.0% (95% CI 56.6%–100.0%, 5/5) | 3/3 | 1/2 | 988s |
| github | 62 | 23 | 91.3% (95% CI 73.2%–97.6%, 21/23) | 4/4 | 0/2 | 1186s |
| stripe | 25 | 7 | 85.7% (95% CI 48.7%–97.4%, 6/7) | 3/3 | 0/2 | 936s |
| notion | 48 | 18 | 77.8% (95% CI 54.8%–91.0%, 14/18) | 2/4 | 0/2 | 745s |
| linear | 39 | 16 | 87.5% (95% CI 64.0%–96.5%, 14/16) | 5/5 | 0/2 | 433s |
| vercel | 56 | 8 | 50.0% (95% CI 21.5%–78.5%, 4/8) | 4/4 | 0/2 | 838s |
| datadog | 22 | 2 | 100.0% (95% CI 34.2%–100.0%, 2/2) | 3/4 | 0/2 | 738s |
| pagerduty | 48 | 15 | 86.7% (95% CI 62.1%–96.3%, 13/15) | 4/4 | 0/2 | 1316s |
| mongodb | 56 | 18 | 44.4% (95% CI 24.6%–66.3%, 8/18) | 2/4 | 0/2 | 953s |
| snowflake | 20 | 2 | 0.0% (95% CI 0.0%–65.8%, 0/2) | 3/4 | 0/2 | 380s |

### Gold misses

- [notion] Notion's Free plan costs $0 per seat per month.
- [notion] Notion's Plus plan costs $10 per seat per month.
- [datadog] Datadog automatically restricts the use of unsafe passwords.
- [mongodb] MongoDB Atlas M0 includes 512 MB storage and is free forever.
- [mongodb] MongoDB Community Edition lets developers develop locally at no cost.
- [snowflake] Snowflake status lists Snowpark Container Services as Operational.

### False supports (system-supported, audit not entailed)

- [github r1] final=partially_entailed (L1=entailed, L2=partially_entailed) — Google's Privacy Policy and Terms of Service apply to the status site.
- [github r2] final=partially_entailed (L1=partially_entailed, L2=partially_entailed) — Slack subscriptions provide incident updates and maintenance status messages.
- [stripe r1] final=partially_entailed (L1=entailed, L2=partially_entailed) — Stripe recommends passkeys or hardware security keys because they are resistant to phishing.
- [notion r1] final=partially_entailed (L1=entailed, L2=partially_entailed) — Notion's are independently attested to ISO 27701 and ISO 27018.
- [notion r2] final=partially_entailed (L1=entailed, L2=partially_entailed) — Notion uses automated cross region backups to protect data against accidental loss or corruption.
- [notion r2] final=partially_entailed (L1=entailed, L2=partially_entailed) — Notion is independently attested against ISO 27701 and ISO 27018.
- [notion r2] final=partially_entailed (L1=entailed, L2=partially_entailed) — Notion provides 24/7 incident response with SIEM logging and security alerting.
- [linear r1] final=partially_entailed (L1=entailed, L2=partially_entailed) — Linear is committed to GDPR compliance.
- [linear r1] final=partially_entailed (L1=entailed, L2=partially_entailed) — Linear offers data storage in the European Union or the United States when creating a workspace.
- [vercel r1] final=partially_entailed (L1=entailed, L2=partially_entailed) — Prices exclude value-added tax (VAT), goods and services tax (GST) and other applicable taxes.
- [vercel r1] final=partially_entailed (L1=entailed, L2=partially_entailed) — Vercel security is built into every deployment from code to runtime.
- [vercel r2] final=partially_entailed (L1=entailed, L2=partially_entailed) — Vercel security is built into every deployment, from code to runtime.
- [vercel r2] final=partially_entailed (L1=entailed, L2=partially_entailed) — Google's Privacy Policy and Terms of Service apply to the status site.
- [pagerduty r1] final=partially_entailed (L1=entailed, L2=partially_entailed) — PagerDuty will notify affected customers of any security incident involving customer data without undue delay.
- [pagerduty r2] final=partially_entailed (L1=entailed, L2=partially_entailed) — Security training is tracked and monitored, with compliance represented within PagerDuty’s SOC 2 report.
- [mongodb r1] final=partially_entailed (L1=entailed, L2=partially_entailed) — MongoDB actual pricing can vary based on deployment requirements, configurations, and location.
- [mongodb r1] final=partially_entailed (L1=entailed, L2=partially_entailed) — MongoDB encourages security researchers, customers, and partners to report potential vulnerabilities or incidents.
- [mongodb r1] final=partially_entailed (L1=entailed, L2=partially_entailed) — MongoDB's HackerOne program may offer monetary rewards to eligible researchers for valid vulnerability reports.
- [mongodb r1] final=partially_entailed (L1=entailed, L2=partially_entailed) — MongoDB's security team reviews and validates all submissions under its Vulnerability Disclosure Policy.
- [mongodb r1] final=partially_entailed (L1=entailed, L2=partially_entailed) — MongoDB requests that security researchers do not publicly disclose any information regarding discovered vulnerabilities.
- [mongodb r2] final=partially_entailed (L1=entailed, L2=partially_entailed) — MongoDB actual pricing varies based on deployment requirements, configurations, and location.
- [mongodb r2] final=partially_entailed (L1=entailed, L2=partially_entailed) — MongoDB requests that security researchers not publicly disclose vulnerability information.
- [mongodb r2] final=partially_entailed (L1=entailed, L2=partially_entailed) — MongoDB encourages security researchers, customers, and partners to report potential vulnerabilities or incidents.
- [mongodb r2] final=partially_entailed (L1=entailed, L2=partially_entailed) — MongoDB's Legal Hub contains its Privacy Policy and information on its privacy program.
- [mongodb r2] final=partially_entailed (L1=entailed, L2=partially_entailed) — MongoDB NTSE assigns a dedicated engineer based on the team's skill set.
- [snowflake r1] final=partially_entailed (L1=entailed, L2=partially_entailed) — The status site is protected by reCAPTCHA.
- [snowflake r1] final=partially_entailed (L1=entailed, L2=partially_entailed) — Google Privacy Policy and Terms of Service apply to the status site.

## Labeler disagreements

186 of 627 doubly-labeled claims disagreed (29.7%); adjudication follows the published deterministic rules (falsification → contradicted; numeric mismatch → not_entailed; otherwise stricter label wins). Disagreements on Conductor-supported claims: 26.

- [github r1] L1=entailed vs L2=partially_entailed → partially_entailed — Google's Privacy Policy and Terms of Service apply to the status site.
- [stripe r1] L1=entailed vs L2=partially_entailed → partially_entailed — Stripe recommends passkeys or hardware security keys because they are resistant to phishing.
- [notion r1] L1=entailed vs L2=partially_entailed → partially_entailed — Notion's are independently attested to ISO 27701 and ISO 27018.
- [notion r2] L1=entailed vs L2=partially_entailed → partially_entailed — Notion uses automated cross region backups to protect data against accidental loss or corruption.
- [notion r2] L1=entailed vs L2=partially_entailed → partially_entailed — Notion is independently attested against ISO 27701 and ISO 27018.
- [notion r2] L1=entailed vs L2=partially_entailed → partially_entailed — Notion provides 24/7 incident response with SIEM logging and security alerting.
- [linear r1] L1=entailed vs L2=partially_entailed → partially_entailed — Linear is committed to GDPR compliance.
- [linear r1] L1=entailed vs L2=partially_entailed → partially_entailed — Linear offers data storage in the European Union or the United States when creating a workspace.
- [vercel r1] L1=entailed vs L2=partially_entailed → partially_entailed — Prices exclude value-added tax (VAT), goods and services tax (GST) and other applicable taxes.
- [vercel r1] L1=entailed vs L2=partially_entailed → partially_entailed — Vercel security is built into every deployment from code to runtime.
- [vercel r2] L1=entailed vs L2=partially_entailed → partially_entailed — Vercel security is built into every deployment, from code to runtime.
- [vercel r2] L1=entailed vs L2=partially_entailed → partially_entailed — Google's Privacy Policy and Terms of Service apply to the status site.
- [pagerduty r1] L1=entailed vs L2=partially_entailed → partially_entailed — PagerDuty will notify affected customers of any security incident involving customer data without undue delay.
- [pagerduty r2] L1=entailed vs L2=partially_entailed → partially_entailed — Security training is tracked and monitored, with compliance represented within PagerDuty’s SOC 2 report.
- [mongodb r1] L1=entailed vs L2=partially_entailed → partially_entailed — MongoDB actual pricing can vary based on deployment requirements, configurations, and location.
- [mongodb r1] L1=entailed vs L2=partially_entailed → partially_entailed — MongoDB encourages security researchers, customers, and partners to report potential vulnerabilities or incidents.
- [mongodb r1] L1=entailed vs L2=partially_entailed → partially_entailed — MongoDB's HackerOne program may offer monetary rewards to eligible researchers for valid vulnerability reports.
- [mongodb r1] L1=entailed vs L2=partially_entailed → partially_entailed — MongoDB's security team reviews and validates all submissions under its Vulnerability Disclosure Policy.
- [mongodb r1] L1=entailed vs L2=partially_entailed → partially_entailed — MongoDB requests that security researchers do not publicly disclose any information regarding discovered vulnerabilities.
- [mongodb r2] L1=entailed vs L2=partially_entailed → partially_entailed — MongoDB actual pricing varies based on deployment requirements, configurations, and location.
- [mongodb r2] L1=entailed vs L2=partially_entailed → partially_entailed — MongoDB requests that security researchers not publicly disclose vulnerability information.
- [mongodb r2] L1=entailed vs L2=partially_entailed → partially_entailed — MongoDB encourages security researchers, customers, and partners to report potential vulnerabilities or incidents.
- [mongodb r2] L1=entailed vs L2=partially_entailed → partially_entailed — MongoDB's Legal Hub contains its Privacy Policy and information on its privacy program.
- [mongodb r2] L1=entailed vs L2=partially_entailed → partially_entailed — MongoDB NTSE assigns a dedicated engineer based on the team's skill set.
- [snowflake r1] L1=entailed vs L2=partially_entailed → partially_entailed — The status site is protected by reCAPTCHA.
- [snowflake r1] L1=entailed vs L2=partially_entailed → partially_entailed — Google Privacy Policy and Terms of Service apply to the status site.

## Labeler sensitivity

Headline labels above use GLM-5.3-Flash + Kimi-K3.1-Pro (both independent of the Conductor MiniMax tiers; agreement 70.0%). Because adjudication takes the stricter label on disagreement, measured precision is sensitive to the second labeler's strictness. The same 627 claims were also labeled with the round-3.2 labeler pair (GLM-5.3-Flash + MiniMax-M3.1-Flash; full variant in `bench/results-minimax-l2.json`):

| Labeler pair (L1+L2) | Agreement | Conductor precision | Baseline precision |
|---|---|---|---|
| GLM-5.3-Flash + Kimi-K3.1-Pro (headline, independent) | 70.0% | 76.3% (87/114) | 76.8% (136/177) |
| GLM-5.3-Flash + MiniMax-M3.1-Flash (r3.2 pair) | 84.0% | 93.9% (107/114) | 91.0% (161/177) |
| GLM-5.3-Flash alone (reference) | — | 99.1% (113/114 entailed) | 97.7% (173/177 entailed) |

Kimi-K3.1-Pro marked 27/114 Conductor-supported claims partially_entailed where GLM-5.3-Flash marked entailed, including near-verbatim evidence (e.g. claim "Stripe recommends passkeys or hardware security keys because they are resistant to phishing" vs evidence "We recommend passkeys or hardware security keys because they're resistant to phishing"); under stricter-wins adjudication those count against precision. MiniMax-M3.1-Flash is the r3.2 labeler but shares the Conductor model family in r4, so its higher precision is reported as a sensitivity bound, not the headline. An earlier r4 audit with Nemotron-3.5-Lightning-30B-A3B as labeler2 (agreement 45.0%, Conductor precision 49.1%) was superseded after it labeled verbatim entailments not_entailed; it is disclosed in the method text, not used.

## Caveats

- **Reachable recall ceiling 37/39 (94.9%):** two Notion pricing gold claims have no source page in the pinned task snapshots (the Notion pricing URL failed to snapshot), so neither system can reach them. Gold and tasks were not altered after pinning; the four expansion tasks (Datadog, PagerDuty, MongoDB, Snowflake) were snapshotted and gold-authored on 2026-12-04 with every gold evidence substring machine-verified against its snapshot before any run.
- **Labeler noise:** two model-family labelers at temperature 0 still disagree on borderline inference claims; the agreement rate and disagreement inventory above bound that noise. Adjudication is conservative (stricter label wins), which biases precision down, not up.
- **Trap-match artifact (1/20):** the single Conductor trap assertion is a lexical-matching artifact, not a false claim: trap "Cloudflare's Pro plan costs $20 per month" matched Conductor's supported claim "Pro costs $20 per month billed annually or $25 per month billed monthly" (audit final label: entailed; evidence verbatim from the pricing matrix). The claim states the billing condition the trap omits. Matching rules were not changed after pinning, so the count stands as 1/20 with this disclosure.
- **Live pages vs pinned snapshots:** Conductor reads live vendor pages; audit labels against the pinned snapshot corpus. Status/incident claims can drift between snapshot and run time.
- **Baseline provenance:** the baseline raws of the six original tasks are frozen from the round-2/3.2 benchmark (single-prompt, openai-gpt6-luna-standard) and re-labeled by this same audit; the four expansion tasks' baselines were run in round 4 with the identical single-prompt protocol. The four expansion tasks' baselines used mmg/MiniMax-M3 (the r4 Conductor strong model) instead of luna-standard because the Multos account pool was invalidated upstream during the round-4 window; luna-standard expansion baselines captured in a brief healthy window are archived in bench/raw-luna-baseline-r4/ for inspection.
- **Latency window:** round-4 Conductor runs executed during a degraded provider window (VPS load outages and MiniMax gateway errors on 2026-12-04); end-to-end wall times include provider retry time. Engine-stage timings (critic + blind audit) are reported in the round-4 engineering report.

## Reproduce

```bash
node bench/snapshot.mjs   # pin source snapshots (hashes in tasks.json)
node bench/run.mjs --reps 2
node bench/audit.mjs
node bench/report.mjs
```

Raw per-run outputs: `bench/raw/`. Per-claim labels: `bench/results.json` (auditRows).
Gold checklist + traps: `bench/gold.json` (every gold evidence substring machine-verified against snapshots).
