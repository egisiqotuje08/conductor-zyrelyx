#!/bin/bash
# Judge round-4 driver (final). Proven r3 routes:
#  Judge GLM: NVIDIA direct z-ai/glm-5.3-flash.
#  Judge MiniMax: 9Router VPS mmg/MiniMax-M3.1-Flash via tunnel 20127.
#  Opportunistic: GPT Luna/Astra via Multos, bounded 30-min retry loop.
cd /home/hatch/workspace/zyrelyx/build || exit 1
LOG=bench/judge-r4-driver.log
say() { echo "[$(TZ=Asia/Jakarta date '+%F %T WIB')] $*" >> "$LOG"; }
say "r4 judge driver start"

tunnel() {
  curl -s -m 8 -o /dev/null http://127.0.0.1:20127/v1/models || {
    setsid nohup ssh -N -L 20127:127.0.0.1:20127 -i /home/hatch/.ssh/id_ed25519 \
      -o ProxyCommand="/home/hatch/workspace/bin/tailscale_proxy.sh %h %p" \
      -o StrictHostKeyChecking=no -o ServerAliveInterval=30 agentuser@100.73.164.58 \
      > /tmp/tunnel20127.log 2>&1 < /dev/null &
    sleep 8
  }
}

judge_glm() {
  for i in 1 2 3 4 5; do
    say "GLM: NVIDIA attempt $i"
    if MULTOS_BASE=https://integrate.api.nvidia.com/v1 MULTOS_KEY="$(cat ~/.config/zyrelyx/nvidia.key)" \
       node bench/judge.mjs z-ai/glm-5.3-flash judge-r4-glm.md >> "$LOG" 2>&1; then
      say "GLM: DONE attempt $i"; return 0
    fi
    say "GLM: attempt $i failed, sleep 120"; sleep 120
  done
  say "GLM: FAILED"; return 1
}

judge_minimax() {
  tunnel
  for i in 1 2 3 4 5; do
    say "MiniMax: 9Router attempt $i"
    if MULTOS_BASE=http://127.0.0.1:20127/v1 MULTOS_KEY="$(cat ~/.config/zyrelyx/audit-labeler2.key)" \
       node bench/judge.mjs mmg/MiniMax-M3.1-Flash judge-r4-minimax.md >> "$LOG" 2>&1; then
      say "MiniMax: DONE attempt $i"; return 0
    fi
    say "MiniMax: attempt $i failed, sleep 120"; sleep 120
  done
  say "MiniMax: FAILED"; return 1
}

judge_multos() {
  local deadline=$((SECONDS + 1800)) n=0
  while [ $SECONDS -lt $deadline ]; do
    n=$((n+1))
    say "Multos: Luna attempt $n"
    if node bench/judge.mjs openai-gpt6-luna-standard judge-r4-luna.md >> "$LOG" 2>&1; then
      say "Multos: DONE Luna attempt $n"; return 0
    fi
    if [ $((n % 3)) -eq 0 ]; then
      say "Multos: Astra attempt (cycle $n)"
      if node bench/judge.mjs openai-gpt6-astra judge-r4-astra.md >> "$LOG" 2>&1; then
        say "Multos: DONE Astra cycle $n"; return 0
      fi
    fi
    sleep 150
  done
  say "Multos: 30-min window exhausted without success"; return 1
}

judge_glm & GPID=$!
judge_minimax & MPID=$!
judge_multos & XPID=$!
wait $GPID; GRC=$?
wait $MPID; MRC=$?
wait $XPID; XRC=$?
say "r4 judge driver end glm_rc=$GRC minimax_rc=$MRC multos_rc=$XRC"
ls -la bench/judge-r4-*.md >> "$LOG" 2>&1
