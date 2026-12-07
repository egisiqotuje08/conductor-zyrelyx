# Independent judge: tdai/model.gpt-6.1-sol

Architecture: 8.4/10 — Strong modular DAG, bounded concurrency, SQLite persistence, retries, SSRF controls, crash-resume evidence, and 133 passing tests; still a single-node design.
Innovation: 7.8/10 — Claim-level blind entailment plus falsification is a thoughtful, differentiated approach, though it builds on familiar agent orchestration and verification patterns.
Utility: 7.2/10 — Addresses a real diligence task and beats the baseline on measured precision, but recall remains 75–79.5%, with substantial latency and token costs.
Demo: 8.2/10 — Live-run, replay, crash-resume, concurrency, screenshots, and test evidence make the end-to-end story unusually concrete.
Weighted total: 7.92/10
Rank prediction: 12 of 236 (range 5–30)
Weakest points & fixes:
1. Benchmark breadth and label certainty are limited: the main set covers 10 vendors, held-out evaluation covers four, and held-out unanimous labeler agreement is 69.1%. Expand the preregistered evaluation and use human-adjudicated labels.
2. Recall misses meaningful checklist items. Add explicit coverage targets for high-value facts and report precision-recall trade-offs by topic.
3. Full audits are costly and slow at 81,043 median tokens and 218.9 seconds. Reduce repeated context and verification calls while preserving the measured accuracy.
Verdict: This looks like a strong finalist contender, but the pack does not make it a clear winner: the evidence for precision is compelling, while recall, evaluation breadth, and operating cost leave room for doubt. The single biggest score-raiser would be a larger, independently human-adjudicated held-out benchmark that confirms the precision-recall balance across more vendors.
