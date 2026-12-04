#!/bin/bash
cd /home/hatch/workspace/zyrelyx/build || exit 1
echo "[$(date -u +%FT%TZ)] baseline driver start"
probe() {
  local out
  out=$(curl -s -m 90 -X POST http://127.0.0.1:18091/v1/chat/completions \
    -H 'Content-Type: application/json' \
    -d '{"model":"openai-gpt6-luna-standard","messages":[{"role":"user","content":"Reply OK"}],"max_tokens":10}' 2>/dev/null)
  echo "$out" | grep -q '"choices"'
}
for pass in 1 2 3 4 5 6 7 8; do
  missing=$(node -e '
    const fs=require("fs"); let n=0;
    for (const t of ["datadog","pagerduty","mongodb","snowflake"]) for (const r of [1,2]) {
      let ok=false; try { ok=JSON.parse(fs.readFileSync("bench/raw/"+t+"-baseline-r"+r+".json","utf8")).parsed?.claims?.length>0; } catch {}
      if (!ok) n++;
    } console.log(n);')
  echo "[$(date -u +%FT%TZ)] baseline pass $pass missing: $missing"
  [ "$missing" = "0" ] && break
  until probe; do echo "[$(date -u +%FT%TZ)] probe unhealthy, wait 240s"; sleep 240; done
  BASELINE_TASKS=datadog,pagerduty,mongodb,snowflake node bench/baseline-only.mjs 2 >> bench/run-r4-baseline.log 2>&1
done
echo "[$(date -u +%FT%TZ)] BASELINE DRIVER DONE"
