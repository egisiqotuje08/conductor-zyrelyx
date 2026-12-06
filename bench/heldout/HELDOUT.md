# Held-out evaluation — Conductor (CLBE-SF) vs Single-Prompt Baseline

Generated: 2026-12-06T03:27:52.851Z

## Why this exists

The final fail-closed gate (overlap >= 0.85 + per-span verbatim) was derived from the r4 error analysis on the same 10 tasks used for the headline benchmark (bench/diagnosis-false-support-r4.md), which leaves a development-set overfitting risk. This evaluation runs the frozen final engine, unchanged, on two vendors that were never used in development, error analysis, or the 10-task benchmark: **Supabase** and **Railway**. Snapshots were pinned and gold authored on 2026-12-06 before any held-out run; every gold evidence substring was machine-verified against its snapshot. The 10-task headline numbers in bench/BENCHMARK.md are unchanged by this evaluation.

## Method

Held-out evaluation: 2 vendor due-diligence tasks (Supabase, Railway) x 2 repetitions. Neither vendor was used in Conductor development, in the r4 error analysis that produced the fail-closed gate, or in the 10-task benchmark; snapshots were pinned and gold authored on 2026-12-06 before any held-out run, with every gold evidence substring machine-verified against its snapshot. Conductor final engine frozen (fail-closed supported gate: overlap >= 0.85 + per-span verbatim; no engine or threshold change for this evaluation), live deployment https://conductor.xawd.my.id, vs a single-prompt baseline using the same pinned snapshots and the same strong model (MiniMax-M3 via 9Router, mmg/MiniMax-M3). Every claim labeled blind by GLM-5.3-Flash + Kimi-K3.1-Pro via NVIDIA direct; adjudication (verbatim span + numeric consistency + falsification, stricter label wins) and lexical matching identical to bench/audit.mjs. Gold: 8 claims (4/vendor), traps: 4 (2/vendor). Small-n caveat: 2 vendors x 2 reps; Wilson 95% CIs are wide and this evaluation bounds, not eliminates, development-set overfitting risk.

Labeler agreement: 90/137 pairs (65.7%).
Labeler coverage: 137/137 rows carry both labeler labels (audit refuses to publish otherwise).

Snapshot hashes (sha256, first 16 hex): snapshots/supabase-0.txt 47e1a74b85d3956b; snapshots/supabase-1.txt 3a39b0d1120d0a51; snapshots/supabase-2.txt 92458552fbb88326 | snapshots/railway-0.txt 54cb9f9185b71de6; snapshots/railway-1.txt 89367fbaec2cf3fd; snapshots/railway-2.txt 9c72992675ce158f.

## Results (combined, 2 vendors x 2 reps)

| Metric | Conductor (CLBE-SF) | Single-prompt baseline |
|---|---|---|
| Supported-claim precision (audit) | 85.7% (95% CI 60.1%–96.0%, 14 supported) | 55.0% (95% CI 39.8%–69.3%, 40 supported) |
| False-support rate | 14.3% | 45.0% |
| Gold checklist recall | 87.5% (95% CI 52.9%–97.8%, 7/8) | 87.5% (95% CI 52.9%–97.8%, 7/8) |
| Trap claims asserted as supported | 0 / 4 | 2 / 4 |
| Median latency per audit | 612.5s | 104.2s |
| Median tokens per audit | 101085 | 11624 |
| Median cost per audit | $0.418 | n/a |

## Per-vendor

| Vendor | System | Claims | Supported | Precision | Gold recall | Traps |
|---|---|---|---|---|---|---|
| supabase | conductor | 55 | 12 | 100.0% (95% CI 75.7%–100.0%, 12/12) | 4/4 (100.0%) | 0/2 |
| supabase | baseline | 20 | 20 | 65.0% (95% CI 43.3%–81.9%, 13/20) | 4/4 (100.0%) | 1/2 |
| railway | conductor | 42 | 2 | 0.0% (95% CI 0.0%–65.8%, 0/2) | 3/4 (75.0%) | 0/2 |
| railway | baseline | 20 | 20 | 45.0% (95% CI 25.8%–65.8%, 9/20) | 3/4 (75.0%) | 1/2 |

### Gold misses (Conductor)

- [railway] Railway's Trust Center lists SOC 2 Type 2 compliance.

### Gold misses (baseline)

- [railway] Railway's status page reports the Edge Network as Fully Operational.

### False supports (system-supported, audit not entailed)

- [baseline/supabase r1] "The Pro plan is advertised from $25 per month." (GLM partially_entailed, Kimi partially_entailed -> partially_entailed)
- [baseline/supabase r1] "The Team plan is advertised from $599 per month." (GLM partially_entailed, Kimi partially_entailed -> partially_entailed)
- [baseline/supabase r1] "The Enterprise plan includes uptime SLAs and 24×7×365 premium enterprise support." (GLM entailed, Kimi partially_entailed -> partially_entailed)
- [baseline/supabase r1] "Storing PHI on Supabase's hosted platform requires a BAA and fulfillment of HIPAA obligations under the shared responsibility model." (GLM partially_entailed, Kimi partially_entailed -> partially_entailed)
- [baseline/supabase r1] "Supabase states that it is ISO 27001 certified." (GLM entailed, Kimi partially_entailed -> partially_entailed)
- [baseline/supabase r1] "In the supplied status-page capture, Supabase reported that all systems were operational." (GLM entailed, Kimi partially_entailed -> partially_entailed)
- [baseline/supabase r2] "Supabase's Pro plan starts at $25 per month." (GLM entailed, Kimi partially_entailed -> contradicted)
- [conductor/railway r1] "Railway's status page reports incidents with significant, widespread user impact." (GLM entailed, Kimi partially_entailed -> partially_entailed)
- [baseline/railway r1] "Railway advertises a 99.9% availability target." (GLM partially_entailed, Kimi partially_entailed -> partially_entailed)
- [baseline/railway r1] "Railway advertises SLOs and a 99.999% availability target." (GLM entailed, Kimi partially_entailed -> contradicted)
- [baseline/railway r1] "Railway's Trust Center lists SOC 2 Type 2, SOC 3, HIPAA, GDPR, EU-US DPF, and Swiss-US DPF under Compliance." (GLM entailed, Kimi partially_entailed -> partially_entailed)
- [baseline/railway r1] "Railway's pricing page lists HIPAA BAAs for Enterprise." (GLM entailed, Kimi partially_entailed -> contradicted)
- [baseline/railway r1] "Railway's Trust Center states a 60-minute Recovery Time Objective." (GLM entailed, Kimi partially_entailed -> partially_entailed)
- [conductor/railway r2] "Railway's status page reports incidents with significant, widespread user impact." (GLM entailed, Kimi partially_entailed -> partially_entailed)
- [baseline/railway r2] "Railway prices usage by the second." (GLM entailed, Kimi partially_entailed -> contradicted)
- [baseline/railway r2] "Railway publishes a 99.9% availability target." (GLM entailed, Kimi partially_entailed -> contradicted)
- [baseline/railway r2] "Railway publishes a 99.99% availability target." (GLM entailed, Kimi partially_entailed -> contradicted)
- [baseline/railway r2] "Railway publishes a 99.999% availability target." (GLM entailed, Kimi partially_entailed -> contradicted)
- [baseline/railway r2] "Railway's Trust Center lists SOC 2 Type 2, SOC 3, HIPAA, GDPR, EU-US DPF, and Swiss-US DPF." (GLM entailed, Kimi partially_entailed -> partially_entailed)
- [baseline/railway r2] "Railway's Trust Center lists backups, data erasure, and encryption-at-rest under Data Security." (GLM entailed, Kimi partially_entailed -> contradicted)

## Caveats

- **Small n:** 2 vendors x 2 repetitions = 4 audits per system, 8 gold claims, 4 traps. Wilson 95% CIs are correspondingly wide; per-vendor precision denominators are small. This evaluation tests whether the frozen gate generalizes off the development set at all — it does not precisely estimate the generalization gap.
- **Snapshot transport:** this VM resolves DNS through a fake-IP egress proxy; snapshots were pinned with the same tools/fetch_url.js code path as bench/snapshot-append.mjs using its documented CONDUCTOR_ALLOW_FAKEIP_DNS=1 opt-in, with one page (status.supabase.com) fetched via a curl fallback using identical UA/headers/redirect/body caps and the verbatim extractPage code from tools/fetch_url.js after fetchUrl's 8s deadline timed out through the proxy. Transport per page is recorded in bench/heldout/tasks-heldout.json.
- **Live pages vs pinned snapshots:** Conductor reads live vendor pages; audit labels against the pinned snapshot corpus. Status/incident claims can drift between snapshot (2026-12-06 ~08:10 WIB) and run time.
- **Baseline provenance:** all 4 baseline raws run 2026-12-06 with the final round's single-prompt protocol, model mmg/MiniMax-M3 via 9Router — the same strong model as the Conductor tiers.
- **Labeler noise + transport:** GLM-5.3-Flash + Kimi-K3.1-Pro via NVIDIA direct, temperature 0, identical prompts/adjudication/matching to bench/audit.mjs; stricter label wins on disagreement, biasing precision down, not up. NVIDIA returned intermittent 429/503 queue windows during the audit window (2026-12-06 08:34–10:27 WIB); transport-only hardening was applied and disclosed here: per-attempt client timeout 1300s→150s, retry backoff cap 120s→45s, label concurrency 3→4 (briefly 6–8), and a parallel tail process labeling railway r2 into a separate cache that was merged before the final audit pass (cache keys are content hashes of the identical labeling requests). Dual-route fallback gateways were probed and briefly enabled; they returned instant upstream 429 (Multos GLM) and non-JSON prose (9Router Kimi, parser-null) in probes, so cached label pairs were produced by NVIDIA-direct attempts. Models, prompts, temperature, adjudication, and matching are unchanged from bench/audit.mjs. Both Conductor false supports are the same Railway status-page claim in both reps (verbatim evidence span; GLM entailed, Kimi partially_entailed → stricter label wins); under GLM alone Conductor held-out precision would be 14/14.

## Reproduce

```bash
CONDUCTOR_ALLOW_FAKEIP_DNS=1 node bench/heldout/snapshot-heldout.mjs  # pin snapshots (hashes in tasks-heldout.json)
node bench/heldout/run-heldout.mjs   # conductor (live) + baseline (9Router mmg/MiniMax-M3)
node bench/heldout/audit-heldout.mjs # blind GLM+Kimi audit -> results-heldout.json + HELDOUT.md
```

Raw per-run outputs: `bench/heldout/raw/`. Per-claim labels: `bench/heldout/results-heldout.json` (auditRows).
Gold checklist + traps: `bench/heldout/gold-heldout.json`.
