#!/bin/bash
# Judge round-3 driver (2026-12-05). Two independent judges, different families.
# Judge B: glm-5-3-flash via Multos; on 429 -> NVIDIA direct z-ai/glm-5.3-flash.
# Judge A: openai-gpt6-luna-standard via Multos retry loop (~90 min, 150s gaps);
#          Astra interleaved every 6th cycle; final fallback 9Router VPS mmg.
cd /home/hatch/workspace/zyrelyx/build || exit 1
LOG=bench/judge-r3-driver.log
say() { echo "[$(TZ=Asia/Jakarta date '+%F %T WIB')] $*" >> "$LOG"; }
say "driver start"

judge_b() {
  say "B: try Multos glm-5-3-flash"
  if node bench/judge.mjs glm-5-3-flash judge-r3-glm.md >> "$LOG" 2>&1; then
    say "B: DONE via Multos glm-5-3-flash"; return 0
  fi
  say "B: Multos failed, NVIDIA direct z-ai/glm-5.3-flash"
  for i in 1 2 3 4; do
    if MULTOS_BASE=https://integrate.api.nvidia.com/v1 MULTOS_KEY="$(cat ~/.config/zyrelyx/nvidia.key)" \
       node bench/judge.mjs z-ai/glm-5.3-flash judge-r3-glm.md >> "$LOG" 2>&1; then
      say "B: DONE via NVIDIA z-ai/glm-5.3-flash attempt $i"; return 0
    fi
    say "B: NVIDIA attempt $i failed, sleep 120"; sleep 120
  done
  say "B: FAILED all routes"; return 1
}

judge_a() {
  local deadline=$((SECONDS + 5400)) n=0
  while [ $SECONDS -lt $deadline ]; do
    n=$((n+1))
    say "A: Luna attempt $n"
    if node bench/judge.mjs openai-gpt6-luna-standard judge-r3-luna.md >> "$LOG" 2>&1; then
      say "A: DONE via Multos Luna attempt $n"; return 0
    fi
    if [ $((n % 6)) -eq 0 ]; then
      say "A: Astra attempt (cycle $n)"
      if node bench/judge.mjs openai-gpt6-astra judge-r3-astra.md >> "$LOG" 2>&1; then
        say "A: DONE via Multos Astra cycle $n"; return 0
      fi
    fi
    say "A: sleep 150"; sleep 150
  done
  say "A: Multos window exhausted, 9Router VPS fallback"
  curl -s -m 8 -o /dev/null http://127.0.0.1:20127/v1/models || {
    setsid nohup ssh -N -L 20127:127.0.0.1:20127 -i /home/hatch/.ssh/id_ed25519 \
      -o ProxyCommand="/home/hatch/workspace/bin/tailscale_proxy.sh %h %p" \
      -o StrictHostKeyChecking=no -o ServerAliveInterval=30 agentuser@100.73.164.58 \
      > /tmp/tunnel20127.log 2>&1 < /dev/null &
    sleep 8
  }
  for m in "mmg/MiniMax-M3.1-Flash" "coh/command-a-plus"; do
    say "A: 9Router try $m"
    if MULTOS_BASE=http://127.0.0.1:20127/v1 MULTOS_KEY="$(cat ~/.config/zyrelyx/audit-labeler2.key)" \
       node bench/judge.mjs "$m" "judge-r3-$(echo "$m" | tr '/.' '--').md" >> "$LOG" 2>&1; then
      say "A: DONE via 9Router $m"; return 0
    fi
  done
  say "A: FAILED all routes"; return 1
}

judge_b &
BPID=$!
judge_a &
APID=$!
wait $BPID; BRC=$?
wait $APID; ARC=$?
say "driver end B_rc=$BRC A_rc=$ARC"
ls -la bench/judge-r3-*.md >> "$LOG" 2>&1
