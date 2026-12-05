# Diagnosis false-support r4 (headline GLM+Kimi) — dasar gate final

Sumber: `bench/results.json` auditRows (627 baris) + raw `bench/raw/*-conductor-r*.json`.
Metode: supported conductor = systemVerdict `supported`; false-support = finalLabel != `entailed`.
Overlap dihitung ulang dengan `engine/entailment.js lexicalOverlap` (fungsi produksi yang sama).

## Angka

- Conductor supported: 114. True (entailed): 87. False: 27 → precision 76,3%, false-support 23,7%.
- **27/27 false-support berlabel akhir `partially_entailed`** — tidak ada satu pun `not_entailed`/`contradicted`.
  26/27 pola labeler: GLM `entailed` / Kimi `partially_entailed`. Ini bukan halusinasi; ini klaim
  parafrase perbatasan yang verifier internal (dual-blind MiniMax) nilai entailed, auditor eksternal
  Kimi nilai partially.
- Per-task: snowflake 0/2 (0%), mongodb 8/18 (44,4%), vercel 4/8 (50%), notion 14/18 (77,8%),
  github 21/23 (91,3%), linear 14/16, pagerduty 13/15, stripe 6/7, cloudflare 5/5, datadog 2/2.

## Pola penyebab (snowflake/mongodb/vercel dibedah satu-satu)

1. **Prefiks entitas/scope yang tidak ada di span** — klaim menambah subjek yang span tidak sebut:
   "The status site is protected by reCAPTCHA" (span: "This site is protected by reCAPTCHA"),
   "Google Privacy Policy ... apply to the status site" (span tanpa "status site"),
   "MongoDB actual pricing can vary..." (span tanpa "MongoDB"), "Vercel security is built into..."
   (span tanpa "Vercel"). Token tambahan ini menekan overlap tepat ke 0,75–0,80.
2. **Parafrase dekat-verbatim** — "can vary"→"varies", "in accordance with"→"under",
   "are encouraged"→"encourages", urutan kata dibalik ("From code to runtime, security is built...").
   Overlap 0,85–1,00; dual-blind internal tetap entailed.
3. **Leak spanMatch=false**: gate lama TIDAK mensyaratkan span verbatim. Raw r4 menunjukkan verdict
   `supported_by_cited_evidence` dengan `spanMatch=false` (mongodb Slack/Teams/Email notifications,
   vercel Google status-site). Sebagian karena spanMatch dihitung atas gabungan multi-span
   (`join('\n')`) yang tidak pernah verbatim sebagai satu string — cek harus per-span.

## Distribusi overlap (claim↔evidence audit)

| Kelompok | n | median | [0,75–0,85) | ≥0,85 |
|---|---|---|---|---|
| True entailed | 87 | 0,89 | 32 | 55 |
| False (partially) | 27 | 0,80 | 19 | 8 |

Proyeksi mekanis gate overlap ≥0,85 saja (tanpa rerun): supported tersisa 55 true + 8 false = 63
→ precision 87,3%, false-support 12,7%. Harga: 32 klaim true turun ke partially_supported
(efek ke gold recall tergantung definisi matching audit — diukur saat rerun, tidak diklaim di sini).
8 false ≥0,85 adalah parafrase nyaris verbatim (mongodb pricing/security-team/NTSE, vercel VAT/security,
notion ISO, pagerduty training) — gate deterministik tidak bisa membedakannya dari true tanpa
mengorbankan true lain; sisa ini batas verifier, bukan batas gate.

## Kesimpulan untuk gate final

Gate lama (overlap ≥0,75, tanpa syarat span) lolos tepat di pita tempat false-support terkumpul.
Gate final menyasar penyebab nyata:
- overlap ≥0,85 → memotong 19/27 false (pita prefiks-entitas).
- span verbatim per-span wajib lolos snapping (`spanMatch===true` per span, fail-closed bila
  null/false) → menutup leak spanMatch=false dan span parafrase yang gagal snap.
- batch-blind entailed + confirm-blind entailed + numericOk + bukan fragmen tetap wajib (sudah ada).
Selain itu → partially_supported. Tidak ada jalur supported lain.
