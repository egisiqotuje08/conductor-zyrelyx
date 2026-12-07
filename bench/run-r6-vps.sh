#!/bin/bash
# R6 rerun benchmark driver (runs ON the VPS via setsid, run-final-vps.sh pattern).
# Conductor R6 engine: 10 tasks x 2 reps against the local service :8795.
# Baseline: 10 tasks x 2 reps, single-prompt MiniMax-M3 via local 9Router
# (BENCH_STRONG_MODEL=mmg/MiniMax-M3, env from ~/zyrelyx-build/conductor.env —
# identical model to the final round).
# Raws go to bench/raw-r6/ (bench/raw/ final-round raws untouched).
# Failed conductor raws are dropped and retried in later passes.
cd ~/zyrelyx-build/app || exit 1
mkdir -p bench/raw-r6
say() { echo "[$(date -u +%FT%TZ)] $*"; }
say "r6 driver start"

# --- baseline (fast; run first so its 9Router strong-tier load does not
# --- contend with the long conductor passes for hours) ---
for pass in 1 2 3 4 5 6 7 8; do
  missing=$(node -e '
    const fs=require("fs"); const tasks=require("./bench/tasks.json"); let n=0;
    for (const t of tasks) for (const r of [1,2]) {
      let ok=false; try { ok=JSON.parse(fs.readFileSync("bench/raw-r6/"+t.id+"-baseline-r"+r+".json","utf8")).parsed?.claims?.length>0; } catch {}
      if (!ok) n++;
    } console.log(n);')
  say "baseline pass $pass missing: $missing"
  [ "$missing" = "0" ] && break
  ( set -a; . ~/zyrelyx-build/conductor.env; set +a
    MULTOS_BASE="${LLM_BASE_URL%/}" MULTOS_KEY="$LLM_API_KEY" \
      BENCH_STRONG_MODEL=mmg/MiniMax-M3 node bench/baseline-only-r6.mjs 2 ) >> bench/run-r6-baseline.log 2>&1
done
say "baseline passes done"

# --- conductor ---
for pass in 1 2 3 4 5 6 7 8 9 10; do
  node -e '
    const fs=require("fs");
    for (const f of fs.readdirSync("bench/raw-r6").filter(f=>f.includes("-conductor-"))) {
      try { const d=JSON.parse(fs.readFileSync("bench/raw-r6/"+f,"utf8")); if (!d.run || d.run.status!=="completed") { fs.unlinkSync("bench/raw-r6/"+f); console.log("dropped failed", f); } } catch { fs.unlinkSync("bench/raw-r6/"+f); console.log("dropped unreadable", f); }
    }'
  missing=$(node -e '
    const fs=require("fs"); const tasks=require("./bench/tasks.json");
    let n=0; for (const t of tasks) for (const r of [1,2]) if (!fs.existsSync("bench/raw-r6/"+t.id+"-conductor-r"+r+".json")) n++;
    console.log(n);')
  say "conductor pass $pass missing: $missing"
  [ "$missing" = "0" ] && break
  until curl -s -m 15 http://127.0.0.1:8795/api/health | grep -q '"ok":true'; do say "health down, wait 120s"; sleep 120; done
  BENCH_SKIP_BASELINE=1 CONDUCTOR_BASE=http://127.0.0.1:8795 node bench/run-r6.mjs --reps 2 >> bench/run-r6-conductor.log 2>&1
done
say "R6 DRIVER DONE"
node bench/rebuild-index-r6.mjs >> bench/run-r6-conductor.log 2>&1 || say "rebuild-index-r6 failed (raws incomplete)"
node -e '
  const fs=require("fs"); const tasks=require("./bench/tasks.json");
  for (const t of tasks) for (const r of [1,2]) for (const s of ["conductor","baseline"]) {
    const f="bench/raw-r6/"+t.id+"-"+s+"-r"+r+".json";
    console.log(f, fs.existsSync(f)?"OK":"MISSING");
  }'
