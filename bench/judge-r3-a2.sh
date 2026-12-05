#!/bin/bash
# Judge A extended Multos loop: Luna every 150s, Astra every 6th cycle, until 21:30 WIB.
cd /home/hatch/workspace/zyrelyx/build || exit 1
LOG=bench/judge-r3-driver.log
say() { echo "[$(TZ=Asia/Jakarta date '+%F %T WIB')] $*" >> "$LOG"; }
say "A2: extended Multos loop start (until 21:30 WIB)"
n=158
while [ "$(TZ=Asia/Jakarta date +%H%M)" -lt 2130 ]; do
  n=$((n+1))
  say "A2: Luna attempt $n"
  if node bench/judge.mjs openai-gpt6-luna-standard judge-r3-luna.md >> "$LOG" 2>&1; then
    say "A2: DONE via Multos Luna attempt $n"; exit 0
  fi
  if [ $((n % 6)) -eq 0 ]; then
    say "A2: Astra attempt (cycle $n)"
    if node bench/judge.mjs openai-gpt6-astra judge-r3-astra.md >> "$LOG" 2>&1; then
      say "A2: DONE via Multos Astra cycle $n"; exit 0
    fi
  fi
  sleep 150
done
say "A2: window closed 21:30 WIB without success"; exit 1
