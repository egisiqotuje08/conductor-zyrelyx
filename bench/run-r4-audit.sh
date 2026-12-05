#!/bin/bash
cd /home/hatch/workspace/zyrelyx/build || exit 1
echo "[$(date -u +%FT%TZ)] audit runner start"
# wait for snowflake baselines (Multos window)
until node -e '
  const fs=require("fs"); let ok=true;
  for (const r of [1,2]) { try { ok = ok && JSON.parse(fs.readFileSync("bench/raw/snowflake-baseline-r"+r+".json","utf8")).parsed?.claims?.length>0; } catch { ok=false; } }
  process.exit(ok?0:1);'; do echo "[$(date -u +%FT%TZ)] waiting snowflake baselines"; sleep 240; done
echo "[$(date -u +%FT%TZ)] baselines complete"
node bench/rebuild-index.mjs || exit 1
# ensure MiniMax tunnel
curl -s -m 8 -o /dev/null http://127.0.0.1:20127/v1/models || setsid nohup ssh -N -L 20127:127.0.0.1:20127 -i /home/hatch/.ssh/id_ed25519 -o ProxyCommand="/home/hatch/workspace/bin/tailscale_proxy.sh %h %p" -o StrictHostKeyChecking=no -o ServerAliveInterval=30 agentuser@100.73.164.58 > /tmp/tunnel20127.log 2>&1 < /dev/null &
sleep 5
export LABELER1_MODEL=z-ai/glm-5.3-flash
export LABELER1_BASE=https://integrate.api.nvidia.com/v1
export LABELER1_KEY=$(cat ~/.config/zyrelyx/nvidia.key)
export LABELER1_FALLBACK_BASE=http://127.0.0.1:20127/v1
export LABELER1_FALLBACK_MODEL=slm/glm-5.3-flash:free
export LABELER1_FALLBACK_KEY=$(cat ~/.config/zyrelyx/audit-labeler2.key)
export LABELER2_MODEL=slm/nemotron-3.5-lightning-30b-a3b:free
export LABELER2_BASE=http://127.0.0.1:20127/v1
export LABELER2_KEY=$(cat ~/.config/zyrelyx/audit-labeler2.key)
export LABELER2_FALLBACK_BASE=https://integrate.api.nvidia.com/v1
export LABELER2_FALLBACK_MODEL=nvidia/nemotron-3.5-lightning-30b-a3b
export LABELER2_FALLBACK_KEY=$(cat ~/.config/zyrelyx/nvidia.key)
export LABEL_CONCURRENCY=3
export LABEL_GAP_MS=500
for attempt in 1 2 3; do
  echo "[$(date -u +%FT%TZ)] audit attempt $attempt"
  node bench/audit.mjs > bench/audit-r4.log 2>&1 && break
  echo "[$(date -u +%FT%TZ)] audit attempt $attempt failed, tail:"; tail -n 5 bench/audit-r4.log
  sleep 120
done
node bench/report.mjs > bench/report-r4.log 2>&1
echo "[$(date -u +%FT%TZ)] AUDIT RUNNER DONE rc=$?"
tail -n 20 bench/audit-r4.log
