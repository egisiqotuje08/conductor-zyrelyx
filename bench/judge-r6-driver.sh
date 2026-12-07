#!/bin/bash
# Judge R6 driver — independent re-judge after R6.2 fixes.
# Judges (different families from builder):
#  1. pixis-opus (ML.ai) via 9Router tunnel 20127 — model mlai/pixis-opus
#  2. GPT-6.1 Sol (today.ai Pro) via 9Router — model tdai/model.gpt-6.1-sol (GPT gate >=9.9)
#  3. GLM-5.3-Flash NVIDIA direct (continuity with R5 GLM 8.59)
cd /home/hatch/workspace/zyrelyx/build || exit 1
LOG=bench/judge-r63-driver.log
say() { echo "[$(TZ=Asia/Jakarta date '+%F %T WIB')] $*" >> "$LOG"; }
say "r6 judge driver start"

tunnel() {
  curl -s -m 8 -o /dev/null http://127.0.0.1:20127/v1/models || {
    setsid nohup ssh -N -L 20127:127.0.0.1:20127 -i /home/hatch/.ssh/id_ed25519 \
      -o ProxyCommand="/home/hatch/workspace/bin/tailscale_proxy.sh %h %p" \
      -o StrictHostKeyChecking=no -o ServerAliveInterval=30 agentuser@100.73.164.58 \
      > /tmp/tunnel20127.log 2>&1 < /dev/null &
    sleep 8
  }
}

judge_gw() { # $1=model $2=outfile $3=label
  tunnel
  for i in 1 2 3 4 5; do
    say "$3: attempt $i"
    if MULTOS_BASE=http://127.0.0.1:20127/v1 MULTOS_KEY="$(cat ~/.config/zyrelyx/audit-labeler2.key)" \
       node bench/judge.mjs "$1" "$2" >> "$LOG" 2>&1; then
      say "$3: DONE attempt $i"; return 0
    fi
    say "$3: attempt $i failed, sleep 90"; sleep 90
  done
  say "$3: FAILED"; return 1
}

judge_glm() {
  for i in 1 2 3 4 5; do
    say "GLM: NVIDIA attempt $i"
    if MULTOS_BASE=https://integrate.api.nvidia.com/v1 MULTOS_KEY="$(cat ~/.config/zyrelyx/nvidia.key)" \
       node bench/judge.mjs z-ai/glm-5.3-flash judge-r63-glm.md >> "$LOG" 2>&1; then
      say "GLM: DONE attempt $i"; return 0
    fi
    say "GLM: attempt $i failed, sleep 120"; sleep 120
  done
  say "GLM: FAILED"; return 1
}

judge_gw mlai/pixis-opus judge-r63-pixis-opus.md PIXIS-OPUS &
judge_gw tdai/model.gpt-6.1-sol judge-r63-gpt61sol.md GPT61SOL &
judge_glm &
wait
say "r6 judge driver done"
