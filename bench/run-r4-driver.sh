#!/bin/bash
# r4 benchmark driver: wait for a healthy Multos window, then run the
# 10-task conductor benchmark sequentially (r3.2 pattern), then the
# 4 new-task baselines. Failed conductor raws are deleted and retried
# in later passes (max 6 passes). Progress: bench/run-r4-driver.log
cd /home/hatch/workspace/zyrelyx/build || exit 1
probe() {
  local t0=$SECONDS
  local out
  out=$(curl -s -m 90 -X POST http://127.0.0.1:18091/v1/chat/completions \
    -H 'Content-Type: application/json' \
    -d '{"model":"openai-gpt6-luna-standard","messages":[{"role":"user","content":"Reply OK"}],"max_tokens":10}' 2>/dev/null)
  echo "$out" | grep -q '"choices"' && [ $((SECONDS - t0)) -lt 60 ]
}
echo "[$(date -u +%FT%TZ)] driver start"
for pass in 1 2 3 4 5 6; do
  # drop failed conductor raws so run.mjs retries them
  node -e "
    const fs=require('fs');
    for (const f of fs.readdirSync('bench/raw').filter(f=>f.includes('-conductor-'))) {
      try { const d=JSON.parse(fs.readFileSync('bench/raw/'+f,'utf8')); if (d.run && d.run.status!=='completed') { fs.unlinkSync('bench/raw/'+f); console.log('dropped failed', f); } } catch {}
    }"
  missing=$(node -e "
    const fs=require('fs'); const tasks=require('./bench/tasks.json');
    let n=0; for (const t of tasks) for (const r of [1,2]) if (!fs.existsSync('bench/raw/'+t.id+'-conductor-r'+r+'.json')) n++;
    console.log(n);")
  echo "[$(date -u +%FT%TZ)] pass $pass missing conductor raws: $missing"
  [ "$missing" = "0" ] && break
  until probe; do echo "[$(date -u +%FT%TZ)] probe unhealthy, wait 300s"; sleep 300; done
  echo "[$(date -u +%FT%TZ)] probe healthy, running conductor pass $pass"
  BENCH_SKIP_BASELINE=1 node bench/run.mjs --reps 2 >> bench/run-r4-driver.log 2>&1
done
echo "[$(date -u +%FT%TZ)] conductor passes done"
for pass in 1 2 3 4; do
  missing=$(node -e "
    const fs=require('fs'); let n=0;
    for (const t of ['datadog','pagerduty','mongodb','snowflake']) for (const r of [1,2]) {
      const f='bench/raw/'+t+'-baseline-r'+r+'.json';
      let ok=false; try { ok=JSON.parse(fs.readFileSync(f,'utf8')).parsed?.claims?.length>0; } catch {}
      if (!ok) n++;
    } console.log(n);")
  echo "[$(date -u +%FT%TZ)] baseline pass $pass missing: $missing"
  [ "$missing" = "0" ] && break
  until probe; do echo "[$(date -u +%FT%TZ)] probe unhealthy, wait 300s"; sleep 300; done
  BASELINE_TASKS=datadog,pagerduty,mongodb,snowflake node bench/baseline-only.mjs 2 >> bench/run-r4-driver.log 2>&1
done
echo "[$(date -u +%FT%TZ)] DRIVER DONE"
node -e "
  const fs=require('fs'); const tasks=require('./bench/tasks.json');
  for (const t of tasks) for (const r of [1,2]) for (const s of ['conductor','baseline']) {
    const f='bench/raw/'+t.id+'-'+s+'-r'+r+'.json';
    console.log(f, fs.existsSync(f)?'OK':'MISSING');
  }"
