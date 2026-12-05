#!/bin/bash
# Judge A round-3 retry loop (restarted 2026-12-05 14:32 WIB after first driver died).
# Luna via Multos every 150s until ~16:05 WIB; Astra every 6th cycle; then 9Router VPS fallback.
cd /home/hatch/workspace/zyrelyx/build || exit 1
LOG=bench/judge-r3-driver.log
say() { echo "[$(TZ=Asia/Jakarta date '+%F %T WIB')] $*" >> "$LOG"; }
say "A: loop restarted (setsid)"
deadline=$((SECONDS + 5580))  # ~93 min
n=9
while [ $SECONDS -lt $deadline ]; do
  n=$((n+1))
  say "A: Luna attempt $n"
  if node bench/judge.mjs openai-gpt6-luna-standard judge-r3-luna.md >> "$LOG" 2>&1; then
    say "A: DONE via Multos Luna attempt $n"; exit 0
  fi
  if [ $((n % 6)) -eq 0 ]; then
    say "A: Astra attempt (cycle $n)"
    if node bench/judge.mjs openai-gpt6-astra judge-r3-astra.md >> "$LOG" 2>&1; then
      say "A: DONE via Multos Astra cycle $n"; exit 0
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
    say "A: DONE via 9Router $m"; exit 0
  fi
done
say "A: FAILED all routes"; exit 1
