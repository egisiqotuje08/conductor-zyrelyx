# Independent judge: openai-gpt6-luna-standard

Architecture: 7.8/10 — The design describes substantial engineering: DAG orchestration, checkpoints, persisted event replay, crash recovery, failure isolation, SSRF controls, and fault-injection tests. I’m withholding higher credit because the pack gives a test count rather than test output, and its documentation conflicts on Node version, concurrency, timeouts, and SQLite versus JSON persistence.

Innovation: 8.0/10 — Claim-level blind entailment, a falsification pass, and inspectable evidence spans meaningfully distinguish this from a generic multi-agent wrapper. The approach is thoughtful, though it combines established techniques rather than demonstrating a fundamentally new method.

Utility: 6.7/10 — Vendor diligence is a practical use case, and the reported precision and zero asserted traps are promising. But the benchmark finds only 11 of 23 gold claims, while taking a median 641 seconds and 31,373 tokens per audit; that makes it a cautious analyst aid, not yet a reliable or efficient completeness check.

Demo: 6.8/10 — The setup guide and walkthrough are clear, and a deployed URL is provided. The pack does not include a captured end-to-end run or actual video, however; the video field is still a placeholder, and only the health and models endpoints are specifically reported live.

Weighted total: 7.43/10

Rank prediction: 28 of 236 (range 15–50)

Weakest points & fixes:
1. **Low coverage and slow runs:** Add a parallel, checklist-driven gap-research pass for topics the first audit misses. Rerun the benchmark and report whether recall improves while precision stays high, with latency and token use included.
2. **Limited evidence for benchmark generality:** Six tasks with two repetitions each, plus 87.7% labeler agreement, leave meaningful uncertainty. Expand the task set, publish per-task results and disagreement cases, and include a human review of a sample of labels.
3. **Conflicting engineering documentation:** Reconcile the stated Node versions, concurrency limits, timeouts, and persistence behavior against the tested commit; make one version of the architecture and quickstart authoritative.
4. **Unverified end-to-end demo:** Replace the video placeholder with a short recording of a real audit, including the plan checkpoint, evidence inspection, and final briefing; include a replayable run artifact.

Verdict: This is a strong, unusually auditable engineering submission, but I would not select it as the winner on this evidence: the benchmark shows substantial omissions and long runtimes, and the end-to-end demo is not demonstrated in the pack. The single change most likely to raise its score is a parallel, checklist-driven gap-research pass, backed by a broader benchmark showing higher recall without giving up the low false-support rate.

