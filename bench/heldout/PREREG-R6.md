# Pra-registrasi Held-Out R6 — Conductor (CLBE-SF)

Ditulis: 2026-12-06 11:21 WIB (2026-12-06T04:21Z), **sebelum** run Conductor/baseline R6 dan sebelum audit R6 apa pun. Snapshot dan gold sudah ter-pin sebelum dokumen ini (hash di bawah); tidak ada hasil R6 yang dilihat sebelum pra-registrasi ini ditulis. Dokumen ini adalah komitmen metodologi: threshold, labeler, aturan voting, baseline, dan metrik di bawah **beku** untuk evaluasi R6. Penyimpangan apa pun sesudah titik ini wajib dicatat di §11 (Deviation log) dengan jam WIB dan alasan, dan dilaporkan sebagai penyimpangan — bukan diam-diam mengubah metode.

## 1. Latar (kritik juri R5 yang dijawab)

Held-out R5 (Supabase, Railway): hanya 2 vendor, labeler agreement 65,7% (90/137), tanpa adjudikasi manusia, tanpa equal-budget baseline. R6 menjawab ketiganya: 4 vendor baru, 3 labeler majority vote + disagreement inventory dipublikasikan, adjudikasi gaya-manusia beraturan tertulis, dan baseline equal-budget dengan perbandingan quality–cost Pareto. Gate tidak diubah.

## 2. Vendor & snapshot (beku)

Empat vendor dev-tools publik yang **belum pernah** dipakai di pengembangan Conductor, analisis error r4, benchmark utama 10 task (cloudflare, github, stripe, notion, linear, vercel, datadog, pagerduty, mongodb, snowflake), maupun held-out R5 (supabase, railway): **Fly.io, Neon, PlanetScale, Render**. Vercel ditolak karena sudah vendor benchmark utama.

Snapshot dipin 2026-12-06 11:12–11:19 WIB dengan metode identik R5 (`fetchUrl` dari `tools/fetch_url.js`, cap teks 8000 char, fallback curl ber-UA/header/cap identik + `extractPage` verbatim bila deadline 8 dtk timeout lewat proxy fake-IP). File: `bench/snapshots/<vendor>-<n>.txt`; metadata lengkap (URL final, status, judul, chars, sha256-16, sha256 penuh, `capturedAt`, transport): `bench/heldout/tasks-heldout-r6.json`. Skrip: `bench/heldout/snapshot-heldout-r6.mjs` (+ `snapshot-r6-fix-planetscale.mjs`).

| Vendor | File | sha256 (16 hex) | Chars | Transport | Captured (UTC) |
|---|---|---|---|---|---|
| flyio | snapshots/flyio-0.txt | b1aa3474106102f6 | 8000 | curl-fallback | 2026-12-06T04:12:00Z |
| flyio | snapshots/flyio-1.txt | d75d2f1c60450898 | 3944 | curl-fallback | 2026-12-06T04:12:38Z |
| flyio | snapshots/flyio-2.txt | 9fc3df2a9d2450a2 | 2616 | fetchUrl | 2026-12-06T04:12:43Z |
| neon | snapshots/neon-0.txt | 3d24ddd6223776a5 | 2945 | fetchUrl | 2026-12-06T04:12:57Z |
| neon | snapshots/neon-1.txt | b587aef4511a6101 | 8000 | fetchUrl | 2026-12-06T04:13:02Z |
| neon | snapshots/neon-2.txt | 7bad534f8f7b13fb | 4183 | fetchUrl | 2026-12-06T04:13:06Z |
| planetscale | snapshots/planetscale-0.txt | cfbdbfd984f2e579 | 8000 | curl-fallback | 2026-12-06T04:14:10Z |
| planetscale | snapshots/planetscale-1.txt | 807335c6c802abbe | 8000 | curl-fallback | 2026-12-06T04:19:13Z |
| planetscale | snapshots/planetscale-2.txt | 789663ec17ebedd2 | 812 | fetchUrl | 2026-12-06T04:14:16Z |
| render | snapshots/render-0.txt | e13d243d941db310 | 7216 | curl-fallback | 2026-12-06T04:14:57Z |
| render | snapshots/render-1.txt | 9439968c91eceb2d | 8000 | fetchUrl | 2026-12-06T04:15:02Z |
| render | snapshots/render-2.txt | f6b1b12a4530f2ea | 3280 | fetchUrl | 2026-12-06T04:15:05Z |

Catatan transport PlanetScale: `planetscale.com/security` mengembalikan halaman 404 situs dan `trust.planetscale.com` mengembalikan shell JS 0-char di kedua transport (2026-12-06); slot security dipin dari halaman docs security server-rendered `https://planetscale.com/docs/security`. Keputusan ini diambil saat snapshot, sebelum gold ditulis.

## 3. Gold & trap (beku)

`bench/heldout/gold-heldout-r6.json`: **32 gold (8/vendor) + 12 trap (3/vendor)**. Setiap gold membawa substring evidence verbatim yang terverifikasi mesin terhadap snapshot-nya (`bench/heldout/verify-gold-r6.mjs`, hasil 32/32 OK, 2026-12-06 11:19 WIB). Trap = klaim plausible yang snapshot **tidak** mendukung, dengan alasan tertulis per trap. Gold/trap R5 (`gold-heldout.json`) tidak diubah; R6 memakai file terpisah. Gold/trap tidak boleh diubah sesudah run pertama R6; koreksi typo yang tidak mengubah makna klaim wajib masuk deviation log.

## 4. Sistem yang dibandingkan

1. **Conductor (CLBE-SF)** — engine final beku dari Lane B. Gate supported fail-closed **tidak berubah**: lexical overlap klaim–evidence ≥ **0,85** + setiap evidence span verbatim di teks halaman + konsistensi numerik + batch-blind entailed + confirm-blind entailed (identik final R5). Tidak ada perubahan engine/threshold untuk R6. Deployment live yang sama.
2. **Single-prompt baseline** — protokol identik R5/final: satu prompt, model kuat yang sama (MiniMax-M3 via 9Router, `mmg/MiniMax-M3`), snapshot ter-pin yang sama, maks 10 klaim, temperature 0,2.
3. **Equal-budget baseline** — lihat §7.

Repetisi: **2 rep per vendor per sistem** (4 vendor × 2 rep × 3 sistem). Goal wording Conductor dan baseline identik `run-heldout.mjs` R5. Raw output disimpan di `bench/heldout/raw-r6/`.

## 5. Labeler (beku): 3 keluarga, majority vote

Setiap klaim dari ketiga sistem dilabeli blind (labeler tidak melihat sistem asal) oleh 3 model dari 3 keluarga berbeda, prompt `blindEntailmentPrompt` identik `bench/audit.mjs`, temperature 0, label ∈ {entailed, partially_entailed, not_entailed, contradicted}:

| # | Keluarga | Model | Rute pra-deklarasi |
|---|---|---|---|
| L1 | GLM | GLM-5.3-Flash (`z-ai/glm-5.3-flash`) | NVIDIA direct |
| L2 | Kimi | Kimi-K3.1-Pro (`moonshotai/kimi-k3.1-pro`) | NVIDIA direct |
| L3 | DeepSeek | DeepSeek V4.1 Flash | lihat catatan EOL di bawah |

**Catatan EOL (terverifikasi 2026-12-06 11:07 WIB, sebelum audit):** `deepseek-ai/deepseek-v4.1-flash` di NVIDIA direct mengembalikan HTTP 410 (end-of-life 2026-11-16). Rute pra-deklarasi L3 karena itu: model keluarga+versi yang sama **DeepSeek V4.1 Flash via adapter Multos** (`deepseek-v4-1-flash`, `http://127.0.0.1:18091/v1`), fallback pra-deklarasi `multos/deepseek-v4-1-flash` via 9Router. Model, prompt, dan temperature identik; hanya rute transport yang berbeda dan rute aktual per label dicatat di output. Bila ketiga rute DeepSeek mati saat audit berjalan, audit **berhenti dan dilaporkan**, bukan mengganti keluarga labeler diam-diam.

**Majority vote 2/3:** label final = label yang dipilih ≥2 dari 3 labeler. Bila 1-1-1 (ketiga label berbeda) → adjudikasi §6. Agreement dilaporkan sebagai: persen unanimous (3/3), persen majority (tepat 2/3), dan agreement pairwise per pasangan labeler (L1–L2, L1–L3, L2–L3).

**Disagreement inventory dipublikasikan:** setiap baris non-unanimous ditulis ke `bench/heldout/disagreements-r6.json` + `bench/heldout/DISAGREEMENTS-R6.md` (klaim, evidence, ketiga label, label final, aturan yang menentukan). Inventory adalah bagian dari hasil resmi, bukan lampiran opsional.

## 6. Adjudikasi gaya-manusia beraturan tertulis

Adjudikasi dilakukan agen dengan aturan tertulis di bawah ini dan dilaporkan apa adanya sebagai **"human-style adjudication by published rules"** — bukan diklaim sebagai penjurian manusia. Aturan diterapkan berurutan, hanya pada baris 1-1-1 (baris majority tidak diadjudikasi ulang):

1. **Falsifikasi menentukan:** bila `falsificationCandidates` menemukan kandidat falsifikasi numerik/faktual terhadap korpus snapshot → `contradicted`.
2. **Konsistensi numerik:** bila angka dalam klaim tidak konsisten dengan evidence/korpus (`numericOk = false`) → `not_entailed`.
3. **Verbatim span menentukan:** bila evidence yang dikutip klaim muncul verbatim di korpus snapshot **dan** lexical overlap klaim–evidence ≥ 0,85 → `entailed`.
4. **Label terketat menang:** selain itu → label terketat dari ketiga label (urutan ketat: contradicted < not_entailed < partially_entailed < entailed).

Setiap baris teradjudikasi mencatat nomor aturan yang menentukan di disagreement inventory. Aturan ini identik semangatnya dengan adjudikasi deterministik R5 (verbatim span + numeric consistency + falsification, stricter wins), diperluas untuk kasus 1-1-1.

## 7. Equal-budget baseline (pilihan + justifikasi tertulis)

**Pilihan: strong-model self-consistency sampling sampai token budget = token Conductor per task.**

- Model: MiniMax-M3 via 9Router (`mmg/MiniMax-M3`) — model kuat yang sama dengan baseline single-prompt dan tier kuat Conductor.
- Protokol per sample: prompt+schema identik baseline single-prompt, temperature 0,7 (sampling), maks 10 klaim/sample, snapshot ter-pin yang sama.
- Budget: sample diulang sampai token kumulatif (prompt+completion, dari `usage` respons) ≥ token Conductor pada task+rep yang sama (dari raw Conductor). Cap 12 sample; bila cap tercapai sebelum budget, rasio budget tercapai dicatat apa adanya.
- Agregasi self-consistency (pra-deklarasi): klaim antar-sample dikelompokkan dengan matching leksikal yang sama dengan audit (`lexicalOverlap(a,b) ≥ 0,5 && lexicalOverlap(b,a) ≥ 0,35`); klaster dipertahankan bila muncul di ≥2 sample; verdict sistem klaster = `supported` bila mayoritas sample dalam klaster memberi verdict supported. Klaim representatif = klaim sample pertama klaster; evidence = evidence sample pertama yang berverdict supported (atau sample pertama bila tidak ada).
- Latency/token/cost equal-budget = total seluruh sample.

**Justifikasi:** kritik yang dijawab adalah "Conductor menang hanya karena membelanjakan compute lebih banyak" (R5: median 101.085 vs 11.624 token). Self-consistency equal-budget mengisolasi variabel itu: model sama, input sama, budget token sama — yang berbeda hanya arsitektur (sampling+agregasi vs pipeline CLBE-SF bergate). Alternatif Conductor-lite (fast-tier-only) ditolak karena menguji sistem lain yang lebih lemah: ia mencampur variabel arsitektur dengan kualitas tier dan tidak menjawab pertanyaan equal-budget. Perbandingan dilaporkan sebagai tabel Pareto quality–cost (precision vs median token) untuk ketiga sistem.

## 8. Metrik yang dilaporkan (beku)

Per sistem (gabungan + per vendor), dengan **CI Wilson 95%** untuk semua proporsi:

- Supported-claim precision (audit) + CI; false-support rate.
- Gold checklist recall + CI; daftar gold misses per sistem.
- Trap claims asserted as supported (x/12).
- Klaim total, klaim supported oleh sistem.
- Median latency per audit (detik), median token per audit, median cost USD per audit (bila tersedia).
- Labeler agreement: unanimous %, majority %, pairwise % (3 pasangan); jumlah baris disagreement.
- Equal-budget: rasio token tercapai vs target per task/rep, jumlah sample.
- Tabel Pareto: precision vs median token untuk Conductor, single-prompt, equal-budget.

Matching gold/trap memakai aturan R5 identik (`lexicalOverlap ≥ 0,5 && reverse ≥ 0,35`). Precision dihitung atas klaim yang sistem tandai supported; label final dari §5–§6.

## 9. Aturan kegagalan & integritas

- Audit **menolak publish** bila ada baris tanpa ketiga label (label hilang karena transport): label cache persisten per hash konten request identik, audit diulang untuk melanjutkan — identik guard R5.
- Run Conductor yang gagal sesudah retry protokol R5: rep tersebut dieksklusi dan diungkapkan; vendor tidak diganti pasca-hoc.
- Tidak ada perubahan threshold/gate/gold/labeler/metrik sesudah run pertama. Perubahan transport murni (timeout/backoff/concurrency retry request identik) diperbolehkan dan wajib diungkapkan di laporan hasil, identik preseden R5.
- Conductor membaca halaman live; audit melabeli terhadap korpus snapshot ter-pin — caveat drift status/incident R5 berlaku sama dan diungkapkan.

## 10. Skrip & reproduksi

```bash
CONDUCTOR_ALLOW_FAKEIP_DNS=1 node bench/heldout/snapshot-heldout-r6.mjs   # sudah dijalankan 2026-12-06 (hash §2)
node bench/heldout/verify-gold-r6.mjs                                    # 32/32 verbatim
node bench/heldout/run-heldout-r6.mjs                                    # conductor + single-prompt + equal-budget (dijalankan parent sesudah engine Lane B beku)
node bench/heldout/audit-heldout-r6.mjs                                  # 3-labeler majority vote -> results-heldout-r6.json + HELDOUT-R6.md + disagreements-r6.json/.md
```

Output resmi: `bench/heldout/results-heldout-r6.json`, `bench/heldout/HELDOUT-R6.md`, `bench/heldout/disagreements-r6.json`, `bench/heldout/DISAGREEMENTS-R6.md`. File R5 (`results-heldout.json`, `HELDOUT.md`, `gold-heldout.json`, `tasks-heldout.json`) tidak ditimpa.

## 11. Deviation log

- **2026-12-06 11:35 WIB — rute transport L3 diperluas (sebelum run/audit R6 apa pun; dry-run labeler saja yang berjalan).** Rute L3 pra-deklarasi §5 (adapter Multos `deepseek-v4-1-flash`) mengembalikan upstream 429 (jendela cap Multos) dan rute Numes mengembalikan 402 insufficient credits; tunnel 9Router 20127 sempat mati dan dibuka ulang. Dua rute yang melayani model DeepSeek V4.1 Flash yang sama via 9Router terverifikasi HTTP 200 pada probe 11:32–11:34 WIB: `tokenharbor/deepseek-v4.1-flash:free` (primer) dan `tdai/tdai-deepseek-v4.1-flash` (fallback). Keluarga+versi model, prompt, dan temperature tidak berubah; hanya rute transport. Bila rute Multos pulih, rute mana pun yang melayani DeepSeek V4.1 Flash boleh dipakai dan rute aktual per label tetap dicatat di output.
- **2026-12-07 07:11 WIB — engine yang dievaluasi = R6.2, bukan R6 awal (dicatat sebelum run R6 pertama).** Deployment live di VPS :8795 (systemd `conductor.service`) menjalankan engine R6.2: tiered entailment + adaptive gate + cap fixes, dengan precision headline terukur 96,6% pada benchmark utama. Yang berubah hanya versi engine yang dievaluasi; **threshold gate 0,85 + verbatim, gold/trap (32+12), tasks/snapshot, labeler, aturan voting, dan metrik TIDAK berubah** dari pra-registrasi ini. Hasil R6 karena itu membaca sebagai evaluasi engine R6.2 pada vendor held-out, bukan engine R6 awal §4.
- **2026-12-07 07:16 WIB — konkurensi transport diperluas (sebelum run R6 pertama; perubahan transport murni per §9).** Request identik (model, prompt, temperature, urutan logis conductor→baseline→equal-budget, agregasi, cache key label tidak berubah); yang berubah hanya paralelisme pengiriman: baseline dan equal-budget berjalan paralel antar task-rep (maks 4 unit bersamaan; sample equal-budget di dalam satu task-rep tetap sekuensial karena akumulasi budget), dan audit melabeli 3 labeler per klaim secara paralel dengan `LABEL_CONCURRENCY=4`, `LABEL_GAP_MS=250`. Alasan: tenggat kompetisi 12:00 WIB hari ini. Retry/backoff protokol tidak berubah.
- **2026-12-07 07:58 WIB — outage kredensial mmg di tengah equal-budget; equal-budget diulang dengan backoff transport (perubahan transport murni per §9).** Run pertama: Conductor 8/8 completed (07:37 WIB) dan baseline 8/8 (07:46 WIB) tuntas; equal-budget berjalan sampai sample 6 (flyio) lalu provider `mmg/MiniMax-M3` mengembalikan HTTP 503 beruntun dan HTTP 404 "No active credentials for provider: minimax-code-global" mulai 07:54 WIB, sehingga 8/8 unit equal-budget gagal di 3 pass dan run berakhir tanpa file equal-budget. Audit yang sempat mulai atas raw tidak lengkap **dihentikan sebelum publish** (07:56 WIB); label cache parsial dipertahankan (cache key = hash request identik, label yang sudah terisi adalah label atas request yang sama persis). Probe 07:57 WIB: `mmg/MiniMax-M3` kembali melayani (chat 200). Perbaikan transport untuk pengulangan equal-budget saja: retry request sample identik dengan backoff (maks 10 attempt, 30–120 dtk), konkurensi equal-budget 4→2, jeda 45 dtk antar-pass. Model, prompt, temperature, budget target (token Conductor per task-rep), cap 12 sample, dan aturan agregasi tidak berubah; raw Conductor/baseline run pertama dipakai apa adanya (file terverifikasi lengkap), equal-budget diulang dari sample 1 karena sample parsial tidak pernah tertulis ke file.
- **2026-12-07 08:34 WIB — ketahanan backoff equal-budget diperpanjang (transport murni per §9).** Pengulangan equal-budget menyelesaikan flyio r1+r2 (rasio budget 1,070 dan 1,041), tetapi pool kredensial mmg flap berulang (503/404 bergantian sejak 08:07 WIB) dan unit neon tertahan di sample 1. Driver dihentikan 08:33 WIB sebelum audit publish (file equal-budget flyio yang tuntas dipertahankan; unit belum tuntas mulai ulang dari sample 1 karena sample parsial memang tidak tertulis). Perpanjangan transport: retry sample identik maks 10→40 attempt (backoff 30–180 dtk), pass equal-budget 3→6. Model, prompt, temperature, budget, cap sample, dan agregasi tidak berubah.
- **2026-12-07 08:51 WIB — audit dimulai paralel + konkurensi labeler dinaikkan (transport murni per §9).** Sambil equal-budget berjalan, audit dijalankan lebih awal atas klaim yang raw-nya sudah lengkap (Conductor, baseline, equal-budget flyio) untuk menghangatkan label cache; request label identik (model, prompt, temperature, cache key sama), sehingga audit final sesudah raw lengkap memakai label cache yang sama dan hanya melabeli klaim equal-budget yang baru tiba. Hasil resmi tetap hanya dari audit final atas raw lengkap; audit interim tidak dipublikasikan sebagai hasil. Konkurensi labeler dinaikkan `LABEL_CONCURRENCY` 4→8 dan `LABEL_GAP_MS` 250→0 karena throughput terukur ±9 label/menit pada konkurensi 4 (latency-bound); labeler, prompt, dan aturan voting tidak berubah.
- **2026-12-07 08:58 WIB — konkurensi equal-budget 2→4 (transport murni per §9).** Pool kredensial mmg hidup dalam jendela singkat bergantian dengan outage multi-menit; konkurensi 2 menyia-nyiakan jendela hidup. Konkurensi antar-unit equal-budget dinaikkan 2→4 (sample di dalam unit tetap sekuensial; retry 40 attempt tetap). Driver sebelumnya dihentikan 08:57 WIB (unit neon parsial mulai ulang dari sample 1; file flyio tuntas dipertahankan; audit interim konkurensi 8 tetap berjalan terpisah dan audit final menunggu audit interim selesai agar label cache tidak ditulis dua proses).
- **2026-12-07 09:37 WIB — akselerasi transport equal-budget + audit (transport murni per §9).** Laju equal-budget fase 4 terukur 9 sample/35 menit (pool mmg hidup dalam jendela ±2–4 menit bergantian outage multi-menit); proyeksi penyelesaian melewati tenggat 12:00 WIB. Perubahan transport saja — request identik (model `mmg/MiniMax-M3`, prompt, temperature 0,7, budget target per task-rep, cap 12 sample, agregasi self-consistency tidak berubah): (a) konkurensi antar-unit equal-budget 4→6 agar unit render mulai sekarang; (b) backoff retry sample 30–180 dtk → 10–50 dtk berjitter agar jendela hidup pool tertangkap; (c) checkpoint sample per unit (`<task>-equalbudget-r<rep>.partial.json`): sample sukses ditulis sesudah tiap sample dan dilanjutkan sesudah restart driver, sehingga urutan sample sukses identik dengan run tanpa putus; (d) `LABEL_CONCURRENCY` audit 8→12 (audit interim di-restart dari label cache; label terisi tidak berubah). Driver fase 4 dihentikan 09:37 WIB untuk menerapkan perubahan ini; 9 sample parsial fase 4 yang belum ter-checkpoint (kode lama tidak menulis sample parsial ke file) dibuang dan unit terkait mulai ulang dari sample 1 — sample parsial tidak pernah masuk file hasil mana pun. File equal-budget flyio r1/r2 yang tuntas dipertahankan apa adanya.
- **2026-12-07 09:51 WIB — ketahanan rute labeler L3 + cap konkurensi per labeler (transport murni per §9).** Probe rute 09:45–09:49 WIB dengan prompt seukuran audit: GLM NVIDIA 200/11,9 dtk; Kimi NVIDIA 503/15,4 dtk lalu 429/0,2 dtk (rate limit kunci bersama GLM+Kimi); DeepSeek tokenharbor 429/33,3 dtk; DeepSeek tdai 200/8,0 dtk. Rute kandidat Kimi via 9Router `infinall/kimi-k3.1-pro` mengembalikan prosa non-JSON (200/29,5 dtk; diagnostik 09:49 WIB: verdict prosa tanpa JSON label) sehingga **tidak dipakai** — kontrak output labeler tidak diubah. Perubahan transport saja (model, prompt, temperature, cache key, aturan voting tidak berubah): (a) rute primer L3 ditukar ke `tdai/tdai-deepseek-v4.1-flash`, tokenharbor menjadi fallback (keduanya rute DeepSeek V4.1 Flash yang sudah diizinkan entri 2026-12-06; rute aktual per label tetap dicatat di output); (b) cap request in-flight per labeler (GLM 4, Kimi 3, DeepSeek 8; slot hanya selama fetch, bukan selama backoff) agar burst konkurensi tidak memicu rate limit kunci NVIDIA bersama; (c) respons 200 yang tidak terparse diperlakukan sebagai kegagalan transport dan di-retry pada attempt/rute berikutnya (sebelumnya langsung null); (d) `LABEL_CONCURRENCY` interim 12→16 (cap per labeler tetap mengikat). Audit interim di-restart dari label cache sesudah entri ini; label yang sudah terisi tidak berubah.
- **2026-12-07 09:57 WIB — cap per labeler dinaikkan (transport murni per §9).** Laju label terukur ±8–10 label/menit dengan cap GLM 4/Kimi 3 (Kimi menjadi bottleneck throughput klaim); proyeksi audit final sesudah equal-budget tuntas melewati tenggat 12:00 WIB. Cap in-flight dinaikkan GLM 4→6 dan Kimi 3→5 (DeepSeek tetap 8); request, model, prompt, temperature, cache key, dan voting tidak berubah. Audit interim di-restart dari label cache sesudah entri ini.

- **2026-12-07 10:00 WIB — backoff equal-budget diperpendek lagi (transport murni per §9).** Laju equal-budget fase 5 terukur 12 sample/22 menit; proyeksi penyelesaian ±11:30 WIB sehingga audit final + laporan berisiko melewati tenggat 12:00 WIB. Keberhasilan sample bersifat lotere per attempt (rotasi kredensial pool mmg: attempt yang mengenai kredensial hidup sukses, lainnya 503/404), sehingga laju attempt menentukan laju sample. Backoff retry sample diperpendek 10–50 dtk → 5–20 dtk berjitter dan batas attempt per sample 40→80 (rentang retry total tetap panjang); request identik (model, prompt, temperature 0,7, budget, cap 12, agregasi tidak berubah). Driver di-restart sesudah entri ini; sample ter-checkpoint dilanjutkan dari file partial (tidak ada sample sukses yang dibuang pada restart ini).
- **2026-12-07 10:07 WIB — alokasi cap labeler digeser ke Kimi (transport murni per §9).** Kimi menjadi bottleneck audit terukur: label Kimi 211 vs GLM/DeepSeek 226 pada 10:05 WIB (±2,4 label Kimi/menit); probe 10:05 WIB: GLM 200/0,8 dtk, Kimi 429/0,2 dtk, DeepSeek tdai 200/10,0 dtk. GLM+Kimi berbagi satu kunci NVIDIA sehingga attempt GLM mengonsumsi anggaran rate-limit yang sama. Cap in-flight digeser GLM 6→3 dan Kimi 5→8 (DeepSeek tetap 8), dan backoff retry Kimi diskalakan 0,4× (min 2 dtk) agar attempt Kimi lebih sering menangkap jendela kapasitas; request, model, prompt, temperature, cache key, dan voting tidak berubah. Audit interim di-restart dari label cache sesudah entri ini.
- **2026-12-07 10:27 WIB — backoff equal-budget diperpendek ke 2–6 dtk (transport murni per §9).** Laju equal-budget terukur 20 sample/49 menit (jendela hidup pool mmg ±13 menit bergantian outage ±13 menit; selama jendela, slot generasi pool yang bebas direbut attempt berikutnya). Proyeksi penyelesaian ±12:15 WIB melewati tenggat. Backoff retry sample diperpendek 5–20 dtk → 2–6 dtk berjitter, jeda retry internal request 3–6 dtk → 1–2 dtk, batas attempt per sample 80→200; request identik (model, prompt, temperature 0,7, budget, cap 12, agregasi tidak berubah). Driver di-restart sesudah entri ini; sample ter-checkpoint dilanjutkan dari file partial.
