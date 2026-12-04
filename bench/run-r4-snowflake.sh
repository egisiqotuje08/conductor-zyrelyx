#!/bin/bash
cd /home/hatch/workspace/zyrelyx/build || exit 1
echo "[$(date -u +%FT%TZ)] snowflake baseline hunter start"
for i in $(seq 1 80); do
  ok=$(node -e '
    const fs=require("fs"); let ok=true;
    for (const r of [1,2]) { try { ok = ok && JSON.parse(fs.readFileSync("bench/raw/snowflake-baseline-r"+r+".json","utf8")).parsed?.claims?.length>0; } catch { ok=false; } }
    console.log(ok?"1":"0");')
  [ "$ok" = "1" ] && break
  out=$(curl -s -m 150 -X POST http://127.0.0.1:18091/v1/chat/completions \
    -H 'Content-Type: application/json' \
    -d '{"model":"openai-gpt6-luna-standard","messages":[{"role":"user","content":"Reply OK"}],"max_tokens":10}' 2>/dev/null)
  if echo "$out" | grep -q '"choices"'; then
    echo "[$(date -u +%FT%TZ)] probe $i healthy, running baseline"
    BASELINE_TASKS=snowflake node bench/baseline-only.mjs 2 >> bench/baseline-snowflake.log 2>&1
  else
    echo "[$(date -u +%FT%TZ)] probe $i unhealthy: $(echo "$out" | head -c 80)"
    sleep 25
  fi
done
echo "[$(date -u +%FT%TZ)] SNOWFLAKE HUNTER DONE"
ls -la bench/raw/snowflake-baseline* 2>/dev/null
