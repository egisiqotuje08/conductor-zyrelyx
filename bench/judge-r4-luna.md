# Independent judge: openai-gpt6-luna-standard

Architecture: 8.4/10 — The pack documents a well-separated scheduler, runner, router, tools, and SQLite store, with concrete limits, failure policies, and live crash-resume evidence. The 77 passing tests and fault-injection coverage are strong prototype evidence. I’m not scoring this as production-grade: it is explicitly single-node, and the evidence does not establish independent code review or sustained-load behavior.

Innovation: 7.5/10 — Claim-level blind entailment, falsification checks, and a fail-closed evidence gate give the product a meaningful angle beyond a generic multi-agent wrapper. The engineering is thoughtful, but the underlying workflow—agents gathering and summarizing vendor pages—is not itself novel, and the benchmark’s strongest result is still a sensitivity analysis rather than the pre-registered headline audit.

Utility: 6.7/10 — Vendor diligence is a real use case, and citations, surfaced gaps, and replayable traces could make audits easier to review. But the measured median is about 8.4 minutes and 101,093 tokens per audit, versus 52 seconds and 10,458 tokens for the baseline. Ten tasks, two repetitions, model-based labeling, and an incomplete headline audit limit confidence in the quality advantage.

Demo: 8.2/10 — The pack provides a live deployment, a short demo video, screenshots, a replayable run, and a clear walkthrough. The test output and crash-resume log add useful verification. The benchmark presentation is candid about its pending headline result, but that unresolved result weakens the central demo claim.

Weighted total: 7.71/10  
Rank prediction: 18 of 236 (range 8–35)

Weakest points & fixes:
1. **Headline benchmark incomplete and labeler independence limited.** Finish the pre-registered GLM+Kimi audit, publish the complete labels and adjudication, and add a human-reviewed sample so the headline quality claim does not rely on a sensitivity pair that includes a Conductor model family.
2. **Audit latency and token use undermine practical adoption.** Profile the slowest stages, reduce repeated verification calls where safe, and publish a quality-versus-latency/cost curve with a target budget for routine audits.
3. **Benchmark scale is small.** Expand the pinned task set and repetitions, and include less favorable source conditions; report uncertainty and failure cases alongside aggregate scores.
4. **Single-node deployment limits scaling.** Keep the limitation explicit, but demonstrate a documented backup/restore and load test, or add a shared durable store and worker coordination if multi-node use is a goal.

Verdict: This looks like a strong, carefully engineered hackathon entry, but I would not yet call it the likely winner: its auditability and reliability evidence stand out, while the headline benchmark is incomplete and the measured cost and latency are substantial. The single change most likely to raise the score is to complete the independent headline audit and publish its full results; that would either validate the main differentiator or expose exactly what needs improvement.

