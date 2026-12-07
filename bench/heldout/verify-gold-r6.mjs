// Machine verification of R6 gold: every gold evidence string must appear
// verbatim (exact substring) in its snapshot file; every trap claim's key
// numeric token must NOT be trivially entailed (reported for eyeballing).
// Exit 1 if any gold evidence fails. Run before any held-out run/audit.
import fs from 'node:fs';
import path from 'node:path';

const heldoutDir = import.meta.dirname;
const benchDir = path.join(heldoutDir, '..');
const gold = JSON.parse(fs.readFileSync(path.join(heldoutDir, 'gold-heldout-r6.json'), 'utf8'));

let goldOk = 0, goldFail = 0, trapCount = 0;
for (const [taskId, t] of Object.entries(gold.tasks)) {
  for (const g of t.gold) {
    const text = fs.readFileSync(path.join(benchDir, 'snapshots', g.file), 'utf8');
    const ok = text.includes(g.evidence);
    if (ok) goldOk += 1; else goldFail += 1;
    console.log(`${ok ? 'OK  ' : 'FAIL'} [${taskId}] ${g.file} :: ${g.claim}`);
    if (!ok) console.log(`     evidence not found verbatim: ${JSON.stringify(g.evidence)}`);
  }
  for (const trap of t.traps) {
    trapCount += 1;
    console.log(`TRAP [${taskId}] ${trap.claim}`);
  }
}
console.log(`\nGold verified: ${goldOk}/${goldOk + goldFail}; traps: ${trapCount}`);
if (goldFail) process.exit(1);
console.log('ALL GOLD EVIDENCE VERBATIM-VERIFIED');
