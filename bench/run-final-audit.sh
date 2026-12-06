#!/bin/bash
# Final-round audit runner (runs on the VM after raws are pulled back).
# Headline pair: GLM-5.3-Flash + Kimi-K3.1-Pro, both NVIDIA direct.
# Then report.mjs enriches BENCHMARK.md. Sensitivity pair (GLM+MiniMax)
# runs afterwards via relabel-l2-minimax.mjs on the headline results.
cd /home/hatch/workspace/zyrelyx/build || exit 1
echo "[$(date -u +%FT%TZ)] final audit runner start"
node bench/rebuild-index.mjs || exit 1
export LABELER1_MODEL=z-ai/glm-5.3-flash
export LABELER1_BASE=https://integrate.api.nvidia.com/v1
export LABELER1_KEY=$(cat ~/.config/zyrelyx/nvidia.key)
# Kimi transport (2026-12-06): 9Router infinall/kimi-k3.1-pro fails real
# blind prompts at the gateway timeout (~300s fetch failed, 2/2 samples);
# NVIDIA direct returns HTTP 503 queue-overload in windows. The r4-proven
# pattern is NVIDIA-only with the built-in 30-attempt backoff riding out
# 503 windows; the 9Router route only adds 300s dead time per attempt.
export LABELER2_MODEL=moonshotai/kimi-k3.1-pro
export LABELER2_BASE=https://integrate.api.nvidia.com/v1
export LABELER2_KEY=$(cat ~/.config/zyrelyx/nvidia.key)
export LABEL_CONCURRENCY=3
export LABEL_GAP_MS=500
for attempt in 1 2 3 4; do
  echo "[$(date -u +%FT%TZ)] audit attempt $attempt"
  node bench/audit.mjs > bench/audit-final.log 2>&1 && break
  echo "[$(date -u +%FT%TZ)] audit attempt $attempt failed, tail:"; tail -n 5 bench/audit-final.log
  sleep 120
done
node bench/report.mjs > bench/report-final.log 2>&1
echo "[$(date -u +%FT%TZ)] FINAL AUDIT DONE rc=$?"
tail -n 20 bench/audit-final.log
