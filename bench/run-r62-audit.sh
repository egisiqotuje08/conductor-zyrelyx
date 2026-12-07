#!/bin/bash
# R6.2 headline audit runner (runs ON the VPS after raws complete).
# Headline pair: GLM-5.3-Flash + Kimi-K3.1-Pro, both NVIDIA direct,
# FROZEN HEAD 3fed178 blind prompt via bench/audit-r62.mjs.
# Baseline raws + labels reused from the R6 round; conductor label
# reuse via seeded caches + hash(claim+evidence) map.
# Writes bench/results-r62.json + bench/labels-r62-glm.json /
# bench/labels-r62-kimi.json. Never overwrites results-r6.json.
cd ~/zyrelyx-build/app || exit 1
echo "[$(date -u +%FT%TZ)] r62 audit runner start"
node bench/rebuild-index-r62.mjs || exit 1
export LABELER1_MODEL=z-ai/glm-5.3-flash
export LABELER1_BASE=https://integrate.api.nvidia.com/v1
export LABELER1_KEY=$(cat ~/.config/zyrelyx/nvidia.key)
export LABELER2_MODEL=moonshotai/kimi-k3.1-pro
export LABELER2_BASE=https://integrate.api.nvidia.com/v1
export LABELER2_KEY=$(cat ~/.config/zyrelyx/nvidia.key)
export LABEL_CONCURRENCY=12
export LABEL_GAP_MS=100
for attempt in 1 2 3 4 5 6; do
  echo "[$(date -u +%FT%TZ)] audit-r62 attempt $attempt"
  node bench/audit-r62.mjs > bench/audit-r62.log 2>&1 && break
  echo "[$(date -u +%FT%TZ)] audit-r62 attempt $attempt failed, tail:"; tail -n 5 bench/audit-r62.log
  sleep 120
done
echo "[$(date -u +%FT%TZ)] R62 AUDIT DONE rc=$?"
tail -n 20 bench/audit-r62.log
