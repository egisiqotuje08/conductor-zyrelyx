#!/bin/bash
cd ~/zyrelyx-build/app || exit 1
echo "[$(date -u +%FT%TZ)] vps driver start"
for pass in 1 2 3 4 5 6 7 8; do
  node -e '
    const fs=require("fs");
    for (const f of fs.readdirSync("bench/raw").filter(f=>f.includes("-conductor-"))) {
      try { const d=JSON.parse(fs.readFileSync("bench/raw/"+f,"utf8")); if (d.run && d.run.status!=="completed") { fs.unlinkSync("bench/raw/"+f); console.log("dropped failed", f); } } catch {}
    }'
  missing=$(node -e '
    const fs=require("fs"); const tasks=require("./bench/tasks.json");
    let n=0; for (const t of tasks) for (const r of [1,2]) if (!fs.existsSync("bench/raw/"+t.id+"-conductor-r"+r+".json")) n++;
    console.log(n);')
  echo "[$(date -u +%FT%TZ)] pass $pass missing: $missing"
  [ "$missing" = "0" ] && break
  until curl -s -m 15 http://127.0.0.1:8795/api/health | grep -q '"ok":true'; do echo "[$(date -u +%FT%TZ)] health down, wait 120s"; sleep 120; done
  BENCH_SKIP_BASELINE=1 CONDUCTOR_BASE=http://127.0.0.1:8795 node bench/run.mjs --reps 2 >> bench/run-r4-vps.log 2>&1
done
echo "[$(date -u +%FT%TZ)] VPS DRIVER DONE"
