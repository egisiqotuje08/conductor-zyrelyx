# Append the Held-out evaluation summary section to bench/BENCHMARK.md.
# Reads bench/heldout/results-heldout.json; does not alter any 10-task numbers.
import json
r = json.load(open('bench/heldout/results-heldout.json'))
c, b = r['conductor'], r['baseline']
ci = r['combinedCI95']
def pct(v): return 'n/a' if v is None else f"{v*100:.1f}%"
def cir(x): return 'n/a' if not x else f"{x['lo']*100:.1f}%–{x['hi']*100:.1f}%"
def vrow(vid, sys):
    v = r['perVendor'][vid][sys]
    return f"| {vid} | {sys} | {pct(v['supportedClaimPrecision'])} (95% CI {cir(v['precisionCI95'])}, {v['trueSupported']}/{v['claimsSupportedBySystem']}) | {v['goldFound']}/{v['goldTotal']} | {v['trapsAsserted']}/{v['trapTotal']} |"
section = f"""
## Held-out evaluation

The final fail-closed gate above was derived from the r4 error analysis on the same 10 tasks, leaving a development-set overfitting risk. To test generalization, the frozen final engine (no engine or threshold change) was evaluated on two vendors never used in development, error analysis, or this benchmark — **Supabase** and **Railway** — with snapshots pinned and gold authored on 2026-12-06 before any held-out run (every gold evidence substring machine-verified; 8 gold claims, 4 traps). Protocol otherwise identical: 2 reps per vendor, live deployment vs single-prompt MiniMax-M3 baseline via 9Router, blind GLM-5.3-Flash + Kimi-K3.1-Pro audit (NVIDIA direct), same adjudication and matching. Full detail: `bench/heldout/HELDOUT.md`; raw outputs `bench/heldout/raw/`; per-claim labels `bench/heldout/results-heldout.json`. The 10-task headline numbers above are unchanged.

| Metric (held-out, 2 vendors × 2 reps) | Conductor (CLBE-SF) | Single-prompt baseline |
|---|---|---|
| Supported-claim precision (audit) | {pct(c['supportedClaimPrecision'])} (95% CI {cir(ci['conductorPrecision'])}, {c['claimsSupportedBySystem']} supported) | {pct(b['supportedClaimPrecision'])} (95% CI {cir(ci['baselinePrecision'])}, {b['claimsSupportedBySystem']} supported) |
| Gold checklist recall | {pct(c['goldRecall'])} (95% CI {cir(ci['conductorGoldRecall'])}, {c['goldFound']}/{c['goldTotal']}) | {pct(b['goldRecall'])} (95% CI {cir(ci['baselineGoldRecall'])}, {b['goldFound']}/{b['goldTotal']}) |
| Trap claims asserted as supported | {c['trapsAsserted']} / {c['trapTotal']} | {b['trapsAsserted']} / {b['trapTotal']} |

| Vendor | System | Precision | Gold recall | Traps |
|---|---|---|---|---|
{vrow('supabase','conductor')}
{vrow('supabase','baseline')}
{vrow('railway','conductor')}
{vrow('railway','baseline')}

Labeler agreement (held-out): {r['labelerAgreement']['agreements']}/{r['labelerAgreement']['pairs']} pairs ({pct(r['labelerAgreement']['rate'])}). Small-n caveat: 4 audits per system, 8 gold claims, 4 traps — Wilson CIs are wide; this bounds, not eliminates, the overfitting risk. Reproduce: `node bench/heldout/snapshot-heldout.mjs`, `node bench/heldout/run-heldout.mjs`, `node bench/heldout/audit-heldout.mjs`.
"""
md = open('bench/BENCHMARK.md').read()
assert '## Held-out evaluation' not in md, 'section already present'
open('bench/BENCHMARK.md', 'w').write(md.rstrip() + '\n' + section)
print('BENCHMARK.md held-out section appended')
