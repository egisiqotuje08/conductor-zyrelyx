# Independent judge: openai-gpt6-luna-standard

Architecture: 8.6/10 — Strong engineering evidence: modular DAG execution, bounded concurrency, retries and failure policies, SQLite persistence, SSE replay, SSRF controls, 77 passing tests, and a live crash-resume test. The single-node limitation is clearly stated. The score stops short of exceptional because most implementation evidence is summarized rather than independently inspected here, and the deployment is not shown to have production-scale reliability.

Innovation: 7.4/10 — Multi-agent orchestration and vendor diligence are not novel by themselves. The claim-level blind verification, falsification step, fail-closed support gate, and unusually candid benchmark disclosures provide meaningful differentiation, but the core approach remains an evolution of existing agent and retrieval patterns.

Utility: 6.7/10 — Vendor diligence is a concrete use case, and the benchmark suggests gains over a single-prompt baseline. But the headline result is only a sensitivity pair that shares a model family with Conductor; the independent held-out evaluation is small, has low labeler agreement, and finds a Conductor false support. A median audit takes about 8–10 minutes and costs roughly $0.41, limiting practical throughput.

Demo: 8.2/10 — The pack describes a live deployment, an end-to-end video, replayable run data, screenshots, and a benchmark panel. Tests and crash-resume evidence support the walkthrough. The evidence is substantial, though the video and screenshots themselves are referenced rather than presented in the pack.

Weighted total: 7.77/10  
Rank prediction: 18 of 236 (range 10–30)

Weakest points & fixes:
1. **Latency and token cost:** Median audits take over eight minutes and use roughly 101k tokens. Profile cost and time by stage, then cut redundant verification or batch work while preserving the fail-closed gate; publish the resulting quality-versus-cost comparison.
2. **Benchmark confidence:** The headline audit is incomplete, and held-out results include a Conductor false support with only 65.7% labeler agreement. Complete the pre-registered independent headline labeling and expand the frozen evaluation to more unseen vendors, reporting disagreements and confidence intervals.
3. **Demo evidence accessibility:** The pack references, but does not include, the video and screenshots. Embed the short end-to-end walkthrough and one evidence-inspector view directly in the submission.

Verdict: This is a strong, unusually well-instrumented prototype and could place highly, but I would not call it a likely winner: the independent evidence for its central accuracy claim is incomplete, and the demonstrated quality comes with substantial latency and cost. The single change most likely to raise the score is to reduce audit time and token use substantially without weakening the verification gate, then validate that tradeoff on a broader held-out set.

