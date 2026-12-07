#!/bin/bash
# R6.2 rerun benchmark driver (runs ON the VPS via setsid).
# Conductor R6.2 engine: 10 tasks x 2 reps against the local service :8795.
# Baseline: NOT rerun — raws reused from bench/raw-r6/ (R6 round).
# Raws go to bench/raw-r62/ (bench/raw-r6/ and bench/raw/ untouched).
# Failed conductor raws are dropped and retried in later passes.
cd ~/zyrelyx-build/app || exit 1
mkdir -p bench/raw-r62
say() { echo "[$(date -u +%FT%TZ)] $*"; }
say "r62 driver start"

for pass in 1 2 3 4 5 6 7 8 9 10; do
  # R6.2 drop rule: failed, degraded (critic-empty/critic-missing), or
  # verdict-empty runs are dropped and retried — findings without
  # verdicts must never reach the audit as final claims (R6 github r1
  # fallback = all 10 R6 false-supports). Drops are counted per reason
  # in bench/run-r62-drops.log.
  node -e '
    const fs=require("fs");
    const counts={failed:0,degraded:0,"verdict-empty":0,unreadable:0};
    for (const f of fs.readdirSync("bench/raw-r62").filter(f=>f.includes("-conductor-"))) {
      let d; try { d=JSON.parse(fs.readFileSync("bench/raw-r62/"+f,"utf8")); } catch { fs.unlinkSync("bench/raw-r62/"+f); counts.unreadable++; console.log("dropped unreadable", f); continue; }
      const run=d.run||{};
      let verdicts=0, findings=0;
      for (const st of Object.values(run.steps||{})) { const o=st&&st.output; if(!o) continue; if(Array.isArray(o.verdicts)) verdicts+=o.verdicts.length; if(Array.isArray(o.findings)) findings+=o.findings.length; }
      let reason=null;
      if (run.status!=="completed") reason="failed";
      else if (run.degraded) reason="degraded";
      else if (verdicts===0) reason="verdict-empty";
      if (reason) { fs.unlinkSync("bench/raw-r62/"+f); counts[reason]++; console.log("dropped", reason, f, "verdicts="+verdicts, "findings="+findings, run.degraded?("degraded="+run.degraded.reason):""); }
    }
    const total=Object.values(counts).reduce((a,b)=>a+b,0);
    if (total) fs.appendFileSync("bench/run-r62-drops.log", new Date().toISOString()+" "+JSON.stringify(counts)+"\n");
  '
  missing=$(node -e '
    const fs=require("fs"); const tasks=require("./bench/tasks.json");
    let n=0; for (const t of tasks) for (const r of [1,2]) if (!fs.existsSync("bench/raw-r62/"+t.id+"-conductor-r"+r+".json")) n++;
    console.log(n);')
  say "conductor pass $pass missing: $missing"
  [ "$missing" = "0" ] && break
  until curl -s -m 15 http://127.0.0.1:8795/api/health | grep -q '"ok":true'; do say "health down, wait 120s"; sleep 120; done
  BENCH_SKIP_BASELINE=1 CONDUCTOR_BASE=http://127.0.0.1:8795 node bench/run-r62.mjs --reps 2 >> bench/run-r62-conductor.log 2>&1
done
say "R62 DRIVER DONE"
node bench/rebuild-index-r62.mjs >> bench/run-r62-conductor.log 2>&1 || say "rebuild-index-r62 failed (raws incomplete)"
node -e '
  const fs=require("fs"); const tasks=require("./bench/tasks.json");
  for (const t of tasks) for (const r of [1,2]) {
    const f="bench/raw-r62/"+t.id+"-conductor-r"+r+".json";
    console.log(f, fs.existsSync(f)?"OK":"MISSING");
  }'
