# Held-out R6 evaluation — Conductor (CLBE-SF) vs Single-Prompt vs Equal-Budget Baselines

Generated: 2026-12-07T04:50:51.635Z
Preregistration: bench/heldout/PREREG-R6.md (written before any R6 run; deviations, if any, are logged there §11)

## Why this exists

The R5 held-out (Supabase, Railway) was criticized for three gaps: only 2 vendors, 65.7% two-labeler agreement without human adjudication, and no equal-budget baseline. R6 is the preregistered fix: 4 new vendors, three-labeler majority vote with a published disagreement inventory and published-rule adjudication, and an equal-budget self-consistency baseline with a quality–cost Pareto comparison. The fail-closed gate (overlap >= 0.85 + per-span verbatim) is unchanged.

## Method

Held-out R6 evaluation: 4 vendor due-diligence tasks (Fly.io, Neon, PlanetScale, Render) x 2 repetitions, preregistered in bench/heldout/PREREG-R6.md before any R6 run. No vendor was used in Conductor development, the r4 error analysis, the 10-task benchmark, or the R5 held-out; snapshots pinned and gold authored 2026-12-06 with every gold evidence substring machine-verified (32/32). Conductor final engine frozen (fail-closed supported gate: overlap >= 0.85 + per-span verbatim; no engine or threshold change), vs single-prompt baseline (MiniMax-M3 via 9Router) and equal-budget baseline (same strong model, self-consistency sampling until token budget equals Conductor tokens per task, cap 12 samples). Every claim labeled blind by 3 labeler families (GLM-5.3-Flash + Kimi-K3.1-Pro via NVIDIA direct; DeepSeek V4.1 Flash via 9Router tdai/tokenharbor routes — NVIDIA-direct route EOL HTTP 410 and Multos upstream 429 verified 2026-12-06, preregistered route fallback, see PREREG-R6.md §11); majority vote 2/3, 1-1-1 splits adjudicated by published rules (human-style adjudication by published rules). Gold: 32 claims (8/vendor), traps: 12 (3/vendor). Wilson 95% CIs throughout.

Labeler agreement: unanimous 275/398 (69.1%), majority 2/3 120 (30.2%), 1-1-1 splits 3. Pairwise: GLM–Kimi 80.2%, GLM–DeepSeek 74.9%, Kimi–DeepSeek 82.4%. Labeler coverage: 398/398 rows carry all three labels (audit refuses to publish otherwise).

Snapshot hashes (sha256, first 16 hex): snapshots/flyio-0.txt b1aa3474106102f6; snapshots/flyio-1.txt d75d2f1c60450898; snapshots/flyio-2.txt 9fc3df2a9d2450a2 | snapshots/neon-0.txt 3d24ddd6223776a5; snapshots/neon-1.txt b587aef4511a6101; snapshots/neon-2.txt 7bad534f8f7b13fb | snapshots/planetscale-0.txt cfbdbfd984f2e579; snapshots/planetscale-1.txt 807335c6c802abbe; snapshots/planetscale-2.txt 789663ec17ebedd2 | snapshots/render-0.txt e13d243d941db310; snapshots/render-1.txt 9439968c91eceb2d; snapshots/render-2.txt f6b1b12a4530f2ea.

## Results (combined, 4 vendors x 2 reps)

| System | Claims | Supported | Precision | False-support | Gold recall | Traps | Median latency | Median tokens | Median cost |
|---|---|---|---|---|---|---|---|---|---|
| conductor | 202 | 82 | 100.0% (95% CI 95.5%–100.0%, 82/82) | 0.0% | 24/32 (75.0%, 95% CI 57.9%–86.7%) | 2/12 | 308.1s | 98195 | $0.336 |
| baseline | 80 | 79 | 70.9% (95% CI 60.1%–79.7%, 56/79) | 29.1% | 22/32 (68.8%, 95% CI 51.4%–82.0%) | 3/12 | 53.4s | 11807.5 | n/a |
| equalbudget | 116 | 109 | 68.8% (95% CI 59.6%–76.7%, 75/109) | 31.2% | 23/32 (71.9%, 95% CI 54.6%–84.4%) | 7/12 | 1150.6s | 102111.5 | n/a |

## Quality–cost Pareto

| System | Precision | 95% CI | Median tokens/audit | Median latency |
|---|---|---|---|---|
| conductor | 100.0% | 95.5%–100.0% | 98195 | 308.1s |
| baseline | 70.9% | 60.1%–79.7% | 11807.5 | 53.4s |
| equalbudget | 68.8% | 59.6%–76.7% | 102111.5 | 1150.6s |

Equal-budget achieved ratios (equal-budget tokens / Conductor tokens): flyio r1: 1.07 (11 samples); flyio r2: 1.041 (10 samples); neon r1: 1.017 (10 samples); neon r2: 0.862 (8 samples); planetscale r1: 1.05 (9 samples); planetscale r2: 1.055 (12 samples); render r1: 0.86 (10 samples); render r2: 0.746 (10 samples).

## Per-vendor

| Vendor | System | Claims | Supported | Precision | Gold recall | Traps |
|---|---|---|---|---|---|---|
| flyio | conductor | 59 | 21 | 100.0% (95% CI 84.5%–100.0%, 21/21) | 4/8 (50.0%) | 1/3 |
| flyio | baseline | 20 | 19 | 63.2% (95% CI 41.0%–80.9%, 12/19) | 7/8 (87.5%) | 1/3 |
| flyio | equalbudget | 26 | 23 | 78.3% (95% CI 58.1%–90.3%, 18/23) | 6/8 (75.0%) | 1/3 |
| neon | conductor | 49 | 27 | 100.0% (95% CI 87.5%–100.0%, 27/27) | 7/8 (87.5%) | 1/3 |
| neon | baseline | 20 | 20 | 80.0% (95% CI 58.4%–91.9%, 16/20) | 6/8 (75.0%) | 0/3 |
| neon | equalbudget | 30 | 30 | 73.3% (95% CI 55.6%–85.8%, 22/30) | 6/8 (75.0%) | 3/3 |
| planetscale | conductor | 46 | 25 | 100.0% (95% CI 86.7%–100.0%, 25/25) | 7/8 (87.5%) | 0/3 |
| planetscale | baseline | 20 | 20 | 95.0% (95% CI 76.4%–99.1%, 19/20) | 2/8 (25.0%) | 0/3 |
| planetscale | equalbudget | 36 | 32 | 78.1% (95% CI 61.2%–89.0%, 25/32) | 4/8 (50.0%) | 0/3 |
| render | conductor | 48 | 9 | 100.0% (95% CI 70.1%–100.0%, 9/9) | 6/8 (75.0%) | 0/3 |
| render | baseline | 20 | 20 | 45.0% (95% CI 25.8%–65.8%, 9/20) | 7/8 (87.5%) | 2/3 |
| render | equalbudget | 24 | 24 | 41.7% (95% CI 24.5%–61.2%, 10/24) | 7/8 (87.5%) | 3/3 |

### Gold misses

**conductor:**
- [flyio] Fly.io's smallest always-on app costs $2.19 per 30 days.
- [flyio] Fly.io Machines are billed by the second while they are running.
- [flyio] Fly.io volumes cost $0.15 per GB per month.
- [flyio] Fly.io's status page reports all systems fully operational with no known issues.
- [neon] Neon enforces TLS 1.2+ encryption for data in transit.
- [planetscale] PlanetScale connections are encrypted by default.
- [render] Render SSDs cost $0.25 per GB per month.
- [render] Render lists SOC 2 Type 2 under Compliance.

**baseline:**
- [flyio] Fly.io volumes cost $0.15 per GB per month.
- [neon] Neon's Free plan includes 100 CU-hrs monthly per project.
- [neon] Neon enforces TLS 1.2+ encryption for data in transit.
- [planetscale] PlanetScale Neki PS-10 on arm64 costs $30 per month.
- [planetscale] PlanetScale pricing on the page is based on AWS us-east-1 (N. Virginia).
- [planetscale] Each PlanetScale Neki shard includes a primary and two replicas.
- [planetscale] PlanetScale can enter into Business Associate Agreements with customers who meet qualifying criteria.
- [planetscale] PlanetScale's status page reports all systems fully operational.
- [planetscale] PlanetScale's status page shows Postgres us-east-1 (Northern Virginia) at 99.98% uptime.
- [render] Render SSDs cost $0.25 per GB per month.

**equalbudget:**
- [flyio] Fly.io Machines are billed by the second while they are running.
- [flyio] Fly.io volumes cost $0.15 per GB per month.
- [neon] Neon's Free plan includes 100 CU-hrs monthly per project.
- [neon] Neon's Scale plan charges $0.222 per CU-hr.
- [planetscale] PlanetScale pricing on the page is based on AWS us-east-1 (N. Virginia).
- [planetscale] Each PlanetScale Neki shard includes a primary and two replicas.
- [planetscale] PlanetScale connections are encrypted by default.
- [planetscale] PlanetScale's status page reports all systems fully operational.
- [render] Render SSDs cost $0.25 per GB per month.

### False supports (system-supported, audit not entailed)

- [baseline/flyio r1] "Fly.io states the smallest always-on app costs $2.19 per 30 days." (GLM entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, majority 2/3)
- [baseline/flyio r1] "Fly.io states tenants never share kernels." (GLM entailed, Kimi partially_entailed, DeepSeek not_entailed -> not_entailed, adjudication R4 strictest label wins)
- [baseline/flyio r1] "Fly.io states it is SOC 2 Type 2 certified." (GLM entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, majority 2/3)
- [equalbudget/flyio r1] "Fly.io says tenants never share kernels." (GLM entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, majority 2/3)
- [equalbudget/flyio r1] "Fly.io says the smallest always-on app costs $2.19 per 30 days." (GLM entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, majority 2/3)
- [baseline/flyio r2] "Fly.io states that the smallest always-on app costs $2.19 per 30 days." (GLM entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, majority 2/3)
- [baseline/flyio r2] "Fly.io says its tenants never share kernels." (GLM entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, majority 2/3)
- [baseline/flyio r2] "Fly.io states that its hardware runs in ISO 27001 datacenters." (GLM entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, majority 2/3)
- [baseline/flyio r2] "At the supplied status snapshot, Fly.io described its systems as fully operational and reported no known issues." (GLM entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, majority 2/3)
- [equalbudget/flyio r2] "Fly.io’s status page reports that it is fully operational and has no known system issues." (GLM entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, majority 2/3)
- [equalbudget/flyio r2] "Fly.io says its tenants never share kernels." (GLM entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, majority 2/3)
- [equalbudget/flyio r2] "Fly.io's status page displays 100% uptime for Managed Postgres." (GLM entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, majority 2/3)
- [baseline/neon r1] "The Scale plan lists SLAs, HIPAA, and private network among its features." (GLM entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, majority 2/3)
- [equalbudget/neon r1] "Neon's pricing page advertises SLAs." (GLM partially_entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, unanimous 3/3)
- [equalbudget/neon r1] "At capture, Neon's status page reported all systems operational." (GLM entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, majority 2/3)
- [equalbudget/neon r1] "Neon's status page records a database connectivity degradation in AWS us-east-1 (from 13 Nov 2026 17:20 UTC) that was mitigated and resolved." (GLM partially_entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, unanimous 3/3)
- [equalbudget/neon r1] "The Scale plan lists SLAs, HIPAA, and a private network." (GLM entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, majority 2/3)
- [baseline/neon r2] "Neon's Launch plan charges $0.106 per CU-hour and $0.35 per GB-month." (GLM partially_entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, unanimous 3/3)
- [baseline/neon r2] "Neon's Scale plan charges $0.222 per CU-hour and $0.35 per GB-month." (GLM entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, majority 2/3)
- [baseline/neon r2] "Neon's Scale plan lists SLAs among its included features." (GLM partially_entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, unanimous 3/3)
- [equalbudget/neon r2] "The Scale plan lists SLAs, HIPAA, and private network." (GLM entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, majority 2/3)
- [equalbudget/neon r2] "Neon says all stored data is encrypted using AES-256 and follows key-rotation policies." (GLM entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, majority 2/3)
- [equalbudget/neon r2] "The Scale plan advertises SLAs." (GLM partially_entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, unanimous 3/3)
- [equalbudget/neon r2] "Neon hosts its PostgreSQL service on AWS and Azure." (GLM entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, majority 2/3)
- [baseline/planetscale r1] "Actual PlanetScale prices vary by cloud provider and region." (GLM partially_entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, unanimous 3/3)
- [equalbudget/planetscale r1] "Neki's pricing comprises shard compute, routers, network storage, backups, and network usage." (GLM entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, majority 2/3)
- [equalbudget/planetscale r1] "Neki network-attached storage, backups, and network transfer are billed separately from SKU rates." (GLM partially_entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, unanimous 3/3)
- [equalbudget/planetscale r2] "PlanetScale's Neki standard PS-10 arm64 SKU (1/8 vCPU, 1 GiB) is priced at $30/month, with a $10/month additional-replica rate." (GLM partially_entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, unanimous 3/3)
- [equalbudget/planetscale r2] "PlanetScale Postgres pricing comprises cluster size + storage (EBS) + backups + egress + optional dedicated PgBouncer + optional additional replicas." (GLM entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, majority 2/3)
- [equalbudget/planetscale r2] "PlanetScale reports 99.98% uptime for Postgres (AWS) database connectivity (12 components) for Sep 2026 - Dec 2026, with the other listed regions at 100% uptime." (GLM partially_entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, unanimous 3/3)
- [equalbudget/planetscale r2] "Neki is billed per shard as shard compute plus routers, network storage, backups and network usage, and each shard runs one primary and two replicas." (GLM entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, majority 2/3)
- [equalbudget/planetscale r2] "The Neki standard PS-10 arm64 SKU has a monthly price of $30." (GLM partially_entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, unanimous 3/3)
- [baseline/render r1] "The Scale plan is priced at $499/month plus compute and includes HIPAA-compliant workspaces." (GLM partially_entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, unanimous 3/3)
- [baseline/render r1] "Enterprise plan pricing is custom and includes contractual uptime SLAs." (GLM entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, majority 2/3)
- [baseline/render r1] "Support response SLAs are a Scale-tier feature; Enterprise adds a dedicated technical account team and Slack channel." (GLM partially_entailed, Kimi contradicted, DeepSeek partially_entailed -> partially_entailed, majority 2/3)
- [baseline/render r1] "Render offers zero-cost deployment with a stated bandwidth allowance on paid tiers (25 GB Pro, 1 TB Scale)." (GLM partially_entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, unanimous 3/3)
- [baseline/render r1] "Render's Data Processing Framework is certified under the EU-US Data Privacy Framework including UK extension and Swiss-US DPF." (GLM entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, majority 2/3)
- [baseline/render r1] "Render discloses its subprocessors, including AWS, GCP, Cloudflare, Anthropic, and Temporal, all listed in the United States." (GLM partially_entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, unanimous 3/3)
- [baseline/render r1] "Render's status page reports all listed services and regions as Operational with uptime tracked over the past 90 days." (GLM entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, majority 2/3)
- [equalbudget/render r1] "Render offers contractual uptime SLAs." (GLM entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, majority 2/3)
- [equalbudget/render r1] "Render lists ISO 27001 among its compliance frameworks." (GLM not_entailed, Kimi not_entailed, DeepSeek not_entailed -> not_entailed, unanimous 3/3)
- [equalbudget/render r1] "Render says healthcare applications can be built and scaled on a HIPAA-compliant platform." (GLM entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, majority 2/3)
- [equalbudget/render r1] "Render's Enterprise workspace plan has custom pricing and is intended for dedicated support and uptime SLAs." (GLM entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, majority 2/3)
- [equalbudget/render r1] "Render lists SOC 2 Type 2 under its compliance offerings." (GLM partially_entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, unanimous 3/3)
- [equalbudget/render r1] "Render's Enterprise plan uses custom pricing." (GLM entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, majority 2/3)
- [equalbudget/render r1] "Render's Scale plan offers HIPAA-compliant workspaces." (GLM not_entailed, Kimi not_entailed, DeepSeek partially_entailed -> not_entailed, majority 2/3)
- [baseline/render r2] "The Scale plan includes contractual uptime SLAs." (GLM contradicted, Kimi not_entailed, DeepSeek not_entailed -> not_entailed, majority 2/3)
- [baseline/render r2] "Render lists ISO 27001 and SOC 2 Type 2 as compliance frameworks." (GLM partially_entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, unanimous 3/3)
- [baseline/render r2] "Render says its Data Processing Framework is certified under the EU-US Data Privacy Framework, including the UK extension and Swiss-US DPF." (GLM entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, majority 2/3)
- [baseline/render r2] "Render lists AWS, GCP, and Cloudflare as United States hosting/cloud subprocessors." (GLM entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, majority 2/3)
- [equalbudget/render r2] "Render's Pro workspace plan costs $25 per month plus compute." (GLM entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, majority 2/3)
- [equalbudget/render r2] "Render lists ISO 27001 among its compliance frameworks." (GLM not_entailed, Kimi not_entailed, DeepSeek not_entailed -> not_entailed, unanimous 3/3)
- [equalbudget/render r2] "Render states that healthcare applications can be built and scaled on its HIPAA-compliant platform." (GLM entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, majority 2/3)
- [equalbudget/render r2] "Render presents ISO 27001 for information-security management systems and SOC 2 Type 2 for security, confidentiality, and availability criteria." (GLM entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, majority 2/3)
- [equalbudget/render r2] "Render lists GDPR-DPA and HIPAA under its compliance offerings." (GLM partially_entailed, Kimi partially_entailed, DeepSeek entailed -> partially_entailed, majority 2/3)
- [equalbudget/render r2] "Render identifies AWS, GCP, and Cloudflare as U.S.-based hosting or cloud-platform subprocessors." (GLM entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, majority 2/3)
- [equalbudget/render r2] "Render's status page displays "All Systems Operational."" (GLM entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, majority 2/3)

## Disagreements

123 non-unanimous rows are published in full: `bench/heldout/disagreements-r6.json` + `bench/heldout/DISAGREEMENTS-R6.md`. Adjudication of 1-1-1 splits is human-style adjudication by published rules (PREREG-R6.md §6), applied by an agent — not human judges.

## Caveats

- **n:** 4 vendors x 2 repetitions = 8 audits per system, 32 gold claims, 12 traps. Wilson 95% CIs remain wide for per-vendor cells; combined cells are the primary readout.
- **Snapshot transport:** this VM resolves DNS through a fake-IP egress proxy; snapshots were pinned with the tools/fetch_url.js code path using its documented CONDUCTOR_ALLOW_FAKEIP_DNS=1 opt-in, with curl fallback (identical UA/headers/redirect/body caps, verbatim extractPage) where fetchUrl timed out. Transport + capture timestamp per page: bench/heldout/tasks-heldout-r6.json. PlanetScale's security slot uses its docs security page (planetscale.com/security is a site 404; trust.planetscale.com returned a 0-char JS shell on both transports).
- **Live pages vs pinned snapshots:** Conductor reads live vendor pages; audit labels against the pinned snapshot corpus. Status/incident claims can drift between snapshot (2026-12-06 ~11:12 WIB) and run time.
- **Labeler routes:** GLM-5.3-Flash + Kimi-K3.1-Pro via NVIDIA direct; DeepSeek V4.1 Flash via 9Router (tdai/tdai-deepseek-v4.1-flash primary, tokenharbor/deepseek-v4.1-flash:free fallback; primary swapped 2026-12-07 after tokenharbor returned HTTP 429 on probes, PREREG-R6.md §11) because the NVIDIA-direct route returned HTTP 410 (end-of-life 2026-11-16) and the Multos adapter upstream returned 429, verified 2026-12-06 before labeling (PREREG-R6.md §5 + §11 deviation log). Per-row routes are recorded in results-heldout-r6.json.
- **Equal-budget accounting:** budget target = Conductor total tokens (prompt+completion) for the same task+rep; equal-budget tokens are summed from provider usage across samples; the 12-sample cap and achieved ratios are reported above.
- **Equal-budget provider outage (R6.3 deviation, PREREG-R6.md §11):** during the final sampling window the equal-budget route (mmg/MiniMax-M3 via 9Router) returned sustained HTTP 404 ("No active credentials for provider: minimax-code-global") / 503 errors. Runs that had not reached their budget were finalized from their checkpointed samples under the identical preregistered aggregation rule (bench/heldout/finalize-eq-r63.mjs), each flagged budgetReached:false in its raw file; achieved ratios per run are reported in the Pareto section above and must be read with the equal-budget metrics (a ratio below 1.0 means that run's baseline saw proportionally less sampling budget than Conductor). Sample counts per run are published alongside every ratio; no vendor is reported with zero equal-budget claims.

## Reproduce

```bash
CONDUCTOR_ALLOW_FAKEIP_DNS=1 node bench/heldout/snapshot-heldout-r6.mjs
node bench/heldout/verify-gold-r6.mjs
node bench/heldout/run-heldout-r6.mjs
node bench/heldout/audit-heldout-r6.mjs
```

Raw per-run outputs: `bench/heldout/raw-r6/`. Per-claim labels: `bench/heldout/results-heldout-r6.json` (auditRows).
Gold checklist + traps: `bench/heldout/gold-heldout-r6.json`. Preregistration: `bench/heldout/PREREG-R6.md`.
