#!/bin/bash
# Held-out audit runner: headline pair GLM-5.3-Flash + Kimi-K3.1-Pro, NVIDIA
# direct (identical transport to bench/run-final-audit.sh).
cd /home/hatch/workspace/zyrelyx/build || exit 1
echo "[$(date -u +%FT%TZ)] heldout audit runner start"
export LABELER1_MODEL=z-ai/glm-5.3-flash
export LABELER1_BASE=https://integrate.api.nvidia.com/v1
export LABELER1_KEY=$(cat ~/.config/zyrelyx/nvidia.key)
export LABELER2_MODEL=moonshotai/kimi-k3.1-pro
export LABELER2_BASE=https://integrate.api.nvidia.com/v1
export LABELER2_KEY=$(cat ~/.config/zyrelyx/nvidia.key)
# Dual-route transport (audit.mjs sanctioned hardening): NVIDIA direct stays
# the primary route for both labelers; attempts alternate to a fallback
# gateway serving the identical model when NVIDIA returns 429/queue windows
# (observed 2026-12-06 ~08:40 WIB: GLM hang >60s, Kimi 429; pure-NVIDIA rate
# ~1.5 pairs/min would miss the deadline). Models/prompts/temperature/
# adjudication/matching unchanged; only transport alternates.
# NOTE: Multos glm-5-3-flash probed 2026-12-06 ~08:47 WIB returns instant
# upstream 429; alternating to it only adds backoff delay, so GLM also stays
# NVIDIA-direct only, as in the final audit.
# NOTE: 9Router infinall/kimi-k3.1-pro probed 2026-12-06 ~08:47 WIB returns
# prose instead of the required JSON label (parser -> null), so Kimi stays
# NVIDIA-direct only, as in the final audit.
export LABEL_CONCURRENCY=3
export LABEL_GAP_MS=500
for attempt in 1 2 3 4 5 6; do
  echo "[$(date -u +%FT%TZ)] audit attempt $attempt"
  node bench/heldout/audit-heldout-tail.mjs > bench/heldout/audit-tail.log 2>&1 && break
  echo "[$(date -u +%FT%TZ)] audit attempt $attempt failed, tail:"; tail -n 5 bench/heldout/audit-tail.log
  sleep 120
done
echo "[$(date -u +%FT%TZ)] HELDOUT AUDIT DONE"
tail -n 30 bench/heldout/audit-tail.log
