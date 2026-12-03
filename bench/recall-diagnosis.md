# Recall Diagnosis — Conductor Round 2 (judged) → Round 3 fixes

Date: 2026-12-03 (WIB). Data: `bench/raw/*-conductor-r{1,2}.json` (12 runs),
`bench/gold.json` (23 gold), audit matching from `bench/audit.mjs`
(`matches(a,b) = lexicalOverlap(a,b) >= 0.5 && lexicalOverlap(b,a) >= 0.35`,
`engine/entailment.js`). Gold found = union across both reps (audit counts a
gold claim found if any rep's verdict claim matches; critic status does not
affect recall, only precision).

## Result: 11/23 found, 12 lost — all 12 lost before/at representation

| Stage lost | Count | Gold claims |
|---|---|---|
| Researcher miss (no finding in either rep) | 9 | Cloudflare ×3 (status structure, Workers Queues, São Paulo GRU); GitHub ×3 (Codespaces, 90-day uptime, Secret Protection); Stripe PCI; Notion Free $0, Plus $10 |
| Researcher dilution (fact present, wording fails matching) | 3 | Stripe mTLS (compound with TLS 1.2; analyst then dropped it in r1); Linear Basic $10 (compound: +5 teams/unlimited issues/uploads/admin roles → forward overlap 0.47 < 0.5); Vercel Enterprise 99.99% SLA (buried in "custom-priced and advertises…" compound → 0.33) |
| Analyst drop (pure, union level) | 0 | Per-rep drops exist (Stripe mTLS r1, Linear AES r1) but the other rep or fallback recovered them; structural caps still bite (below) |
| Critic reject | 0 | Audit recall ignores verdict status; critic cannot lose recall. Precision is the critic's job (95.8% — keep) |
| Matching-only failure | 0 separate | Dilution cases above are matching failures caused by compound wording, fixable by atomic claims — not by touching audit matching (forbidden) |

## Root causes (evidence in raw runs)

1. **Researcher scoping bug (main cause).** Planner writes `input.sourceUrl`
   (singular, `agents/prompts.js`), but `researcherUrls()` in
   `engine/runner.js` reads `input.urls` (plural) and falls back to **all**
   run sources. Every researcher fetched all 2–3 pages (≤8000 chars each)
   and ran the strong model over the concatenation. Effects:
   - GitHub pricing + status researchers hit the 300s step timeout in both
     reps → 3 gold lost outright; only the security researcher (2 findings)
     survived.
   - Stripe security researcher timed out in r2; Notion security in r1.
   - Cloudflare trust-hub researcher returned plans-page findings
     (duplication), crowding out status content.
2. **Timeout-zombie state corruption.** Scheduler `_runWithTimeout` races a
   timer but never cancels the runner; the zombie later overwrites step
   state (`running`/`completed`) after downstream steps already read empty
   outputs. Cloudflare r1: analyst started at the 300s mark with only
   plans findings ("no Trust Hub or Status content" gap) while r2 finished
   10 minutes later — its 6 findings never reached the analyst. Linear r1
   analyst stuck `running` att=2; Notion r2 analyst burned 900s.
3. **Caps force silent drops.** Researcher ≤6 findings/source; analyst ≤10
   keyPoints; critic-fallback `slice(0,10)`. Three sources can yield 18
   findings → ≥8 must vanish. Cloudflare status page has ≥5 incident/
   maintenance items; r2 extracted Dallas + Dublin, missed Workers Queues
   and São Paulo.
4. **Compound claims fail lexical matching.** Findings bundle several facts
   ("Basic costs $10 … and adds five teams, unlimited issues…"), so forward
   overlap vs the atomic gold claim drops below 0.5. The audit measures the
   analyst's verdict wording, so dilution at either stage loses the gold.
5. **No coverage feedback loop.** Analyst gaps correctly named missing
   topics (e.g. GitHub pricing/status) but nothing re-ran research; the run
   proceeded to critic/writer with 2 claims.
6. **Unreachable gold (benchmark ceiling).** Notion pricing URL is absent
   from `tasks.json` sources (snapshot fetch error; `notion-0.txt` exists
   on disk but is not a task page), so neither system was given the pricing
   page. Notion Free/Plus gold (2) are unreachable under the pinned source
   list for both systems; reachable ceiling = 21/23 (91.3%). We do not
   change tasks/gold/snapshots; the ceiling is disclosed in BENCHMARK.md.

## Latency diagnosis (median 641.2s)

- Researcher level: 3 parallel strong calls, each over ~24k chars of
  concatenated pages (bug #1) → 30–300s each, timeouts burn a full 300s.
- Sequential levels: plan → researchers → analyst → critic (+ per-verdict
  blind calls, batches of 4) → writer → formatter. Critic strong call is
  largely redundant: CLBE-SF re-audits every verdict and replaces its
  status. Blind checks: 10 verdicts = 10 fast calls in 3 sequential batches.
- Zombie retries after timeouts add wall time without producing inputs.

## Fix plan (implemented in Round 3)

a. Researcher: fix `sourceUrl` scoping (1 page/step); coverage-checklist
   prompt (pricing, SLA/uptime, security/compliance, data handling,
   support, limits, status/incidents/maintenance, integrations/products);
   atomic single-fact claims mirroring evidence; ≤12 findings/source;
   per-item extraction for status pages and pricing tables.
b. Analyst: no silent drops — coverage-diff in engine auto-adds a keyPoint
   for every unrepresented finding (atomicized); cap raised to 24.
c. Gap-research pass (engine step, traced): deterministic topic coverage
   check after analyst; thin/empty topics or failed sources trigger
   targeted re-extraction over the fetched corpus (refetch if corpus
   missing), merge via coverage-diff, then critic.
d. Latency: scoped prompts (~3× smaller), plan normalization (deterministic
   DAG repair), critic tier strong→fast (CLBE-SF decides), batched blind
   checks (5 span-only pairs per call), timeout abandonment so zombies
   cannot corrupt downstream inputs.
e. Docs reconciled to code (Node ≥22 for `node:sqlite`, concurrency 4,
   per-agent timeouts) per judge feedback.
