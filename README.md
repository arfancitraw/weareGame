# weareGames — Local-First Interactive TikTok Live Games

`weareGames` adalah monorepo kumpulan **game interaktif berbasis browser (`1920x1080` @ 60 FPS)** untuk **TikTok Live**, dirancang agar berjalan ringan di **OBS Studio** dan **TikTok LIVE Studio** sebagai *Browser Source*.

Proyek ini dibangun dengan prinsip **local-first**, **zero-cost**, **zero runtime dependencies**, serta **terpisah dari daemon `weareTik`** (`ws://127.0.0.1:8080/ws`) agar loop render 60 FPS tidak pernah menghambat antrean event live (`DEC-001` – `DEC-012`).

---

## Arsitektur Sistem

```mermaid
flowchart LR
    Live["TikTok Live / Replay CLI\n(scripts/replay-mock-ws.mjs)"]
    Daemon["weareTik Daemon\nws://127.0.0.1:8080/ws"]
    SDK["packages/sdk-wearetik\nNormalizer + LRU Dedupe + Like Batcher"]
    Kit["packages/game-kit\nAvatarCache + Web Audio Synth"]
    Bey["games/beyblade-arena\nPure TS Engine + Canvas 2D"]
    Mrb["games/marble-race\nPure TS Engine + Follow-Camera Canvas 2D"]
    OBS["OBS / TikTok LIVE Studio\nBrowser Source (1920x1080 @ 60 FPS)"]

    Live --> Daemon --> SDK
    SDK --> Bey
    SDK --> Mrb
    Kit --> Bey
    Kit --> Mrb
    Bey --> OBS
    Mrb --> OBS
```

---

## Teknologi & Prinsip Arsitektur

| Lapisan | Teknologi | Detail |
| --- | --- | --- |
| **Bahasa & Modul** | TypeScript `5.7+` (`ES2022` native ESM) | `strict: true`, `noUncheckedIndexedAccess`, `noImplicitReturns`, import relatif eksplisit `.js` — **tanpa bundler** (tanpa Webpack/Vite). |
| **Rendering** | HTML5 Canvas 2D | Resolusi native `1920x1080` (responsif di `1280x720`), *hard-capped particle/FX pools*, nol alokasi DOM per event chat/like/gift. |
| **Audio** | Procedural Web Audio API | Synthesizer murni di `packages/game-kit/src/synth-audio.ts` — tanpa file MP3/WAV eksternal, dengan *voice polyphony cap*, cooldown per profil, dan *autoplay unlock*. |
| **Identitas Pemain** | `AvatarCache` (Tier-1 Procedural) | Hashing deterministik FNV-1a → hue unik, monogram 2 huruf kontras tinggi (`#F8FAFC`), bounded LRU cache, tanpa hotlink avatar eksternal (`docs/ASSET_POLICY.md`). |
| **Networking & Resilience** | `packages/sdk-wearetik` | Kompatibel format ganda (**native `weareTik`** `type: "event"` & legacy `event:raw`), bounded LRU+TTL dedupe (`2048` ID / `60s`), like batching (`300ms`), gift streak guard (`repeatEnd: true`), reconnect *exponential backoff*, serta validasi **loopback-only** (`127.0.0.1` / `localhost`). |
| **Simulasi Fisika** | Pure TypeScript | Deterministik, *zero timers* (`setTimeout`/`setInterval` dilarang di dalam engine), delta ter-clamp (`dtSec <= 0.05s`). |
| **Pengujian** | Vitest `3.x` | `8` file test, `72/72` test lulus mencakup kontrak aset, SDK/throttler, fisika, state machine, lifecycle OBS, dan soak test `500+` event. |

---

## Struktur Direktori Monorepo

```text
weareGame/
├── docs/
│   ├── ASSET_POLICY.md              # Kebijakan aset Tier-1 prosedural & Tier-2 CC0
│   └── DECISIONS.md                 # Log keputusan arsitektur (DEC-001 s.d. DEC-012)
├── games/
│   ├── beyblade-arena/              # Game #1 (tag: games-bey-v0.1.0)
│   │   ├── game.manifest.json
│   │   ├── public/index.html
│   │   └── src/
│   │       ├── audio/bey-sfx.ts
│   │       ├── engine/{arena-state,physics,queue,themes}.ts
│   │       ├── render/{arena-canvas,arena-themes,bey-sprite}.ts
│   │       ├── index.ts
│   │       └── main.ts
│   └── marble-race/                 # Game #2 (tag: games-mrb-v0.1.0)
│       ├── game.manifest.json
│       ├── public/index.html
│       └── src/
│           ├── audio/marble-sfx.ts
│           ├── engine/{course-layouts,physics,queue,race-state,themes}.ts
│           ├── render/{course-themes,marble-sprite,race-canvas}.ts
│           ├── index.ts
│           └── main.ts
├── packages/
│   ├── game-kit/src/                # Utilitas lintas game (AvatarCache, SynthAudio)
│   └── sdk-wearetik/src/            # Klien WS, normalizer, throttler, tipe & validator manifest
├── scripts/
│   └── replay-mock-ws.mjs           # CLI replay & generator trafik sintetis lokal (zero-dependency)
├── tests/
│   ├── bey-01-assets.test.ts
│   ├── bey-02-sdk-throttler.test.ts
│   ├── bey-03-physics-queue.test.ts
│   ├── bey-04-soak-replay.test.ts
│   ├── mrb-01-assets.test.ts
│   ├── mrb-02-course-physics.test.ts
│   ├── mrb-03-race-state-queue.test.ts
│   └── mrb-04-soak-replay.test.ts
├── AI_NOTES.md                      # Status gate & log verifikasi
├── CLAUDE.md                        # Governance & hard rules repository
├── package.json
├── tsconfig.json
└── tsconfig.build.json
```

---

## Katalog & Detail Game

### 1. Beyblade Arena (`games/beyblade-arena`) — `games-bey-v0.1.0`

Pertarungan gasing (*battle royale* 2D) di dalam stadium melingkar dengan efek benturan, percikan api, shockwave dari likes, perubahan tema arena dari gift, dan *Sudden Death* agar setiap ronde selalu berakhir seru.

- **Batas Manifest:** `maxActiveEntities: 16`, `maxQueueSize: 100`, `likeBatchWindowMs: 300`, `targetFps: 60`, `1920x1080` (`browser-source`).
- **Fase Ronde:**
  1. `idle` — Mengisi arena dari antrean hingga maksimal `16` pemain.
  2. `battle` — Pertarungan aktif di dalam stadium dengan fisika tabrakan & stamina.
  3. `sudden_death` (mulai detik ke-`35`) — Radius efektif arena menyempit untuk memaksa duel penentuan.
  4. `victory` (`2.5s`) — Menampilkan pemenang, mencatat `winStreak`, dan opsional *carry-over champion* ke ronde berikutnya.
- **Tema Arena (5 `ARENA_THEME_IDS`):** `Classic Arena` (`default`), `Glacier Bowl` (`ice`), `Magma Core` (`lava`), `Void Orbit` (`gravity`), `Volt Tempest` (`storm`).
- **FX Pools (`DEC-007`):** `maxSparks: 160`, `maxShockwaveRings: 8`.
- **Interaksi TikTok Live:**
  - **Comment / Chat (`spawn_player`):** Bergabung ke arena (atau masuk antrean jika penuh `16/16`).
  - **Like (`arena_like_batch`):** Mengakumulasi like per jendela `300ms` dan memicu gelombang *shockwave* di arena.
  - **Gift (`arena_gift`, `repeatEnd: true`):** Mengganti tema arena & efek khusus sementara (dibatasi `giftEffectMaxDurationMs: 30000`).
- **Query Params:**
  - `?ws=ws://127.0.0.1:8080/ws` (strict loopback-only)
  - `?max=8` (atur maksimal pemain `2..16`, langsung mulai jika penuh sebelum 10s)
  - `?lobby=10` (durasi countdown lobby `0..60` detik setelah ≥ 2 pemain)
  - `?layout=portrait` (mode vertikal `1080x1920` untuk TikTok LIVE Studio 9:16)
  - `?bgm=0` (matikan backsound Lo-Fi saja, SFX tetap aktif)
  - `?mute=1` (nonaktifkan BGM + SFX)
  - `?bg=solid` (latar solid untuk testing di luar overlay transparan)
- **Debug Hook Lokal:** `window.__BEYBLADE_ARENA__` (`getSnapshot()`, `getPoolStats()`, `getConnectionStatus()`, `dispose()`).

---

### 2. Marble Race (`games/marble-race`) — `games-mrb-v0.1.0`

Balapan kelereng vertikal prosedural ber-seed dengan rintangan Plinko, ramp miring, baling-baling berputar, bumper pantul kuat, funnel sempit, dan speed pad. Dirancang dengan layout **3 zona `1920x1080`** yang rapi untuk stream 16:9:

- **Left HUD (`x: 0..480`):** Judul, `ROUND #N`, badge fase + countdown timer, `TRACK THEME`, **`LIVE TOP 5`** (monogram, nama, progres `%` / waktu finis, `★winStreak`), **`ACTIVE MARBLES` (`x/24`)**, **`QUEUE` (`x/128`)**, dan kartu **`REIGNING CHAMPION`**.
- **Center Track (`x: 480..1440`):** Lintasan vertikal `960x4600` dengan **damped follow-camera** (ter-clamp `[0, course.height - 1080]`), gerbang start kuning, checkerboard finis rata dinding, efek partikel, overlay countdown `3–2–1`, kartu `PODIUM` Top-3, dan pill status WebSocket.
- **Right HUD (`x: 1440..1920`):** **`TURBO METER (LIKES)`**, **Vertical Progress Minimap** (`START → FINISH` menampilkan semua titik marble live), panel **`ACTIVE FX`** dengan sisa detik, dan **`GIFT ACTIONS`** legend.

- **Batas Manifest:** `maxActiveEntities: 24`, `maxQueuedPlayers: 128`, `likeBatchWindowMs: 300`, `targetFps: 60`, `1920x1080` (`browser-source`).
- **Fase Ronde (`DEC-011`):**
  1. `lobby` (`6s` setelah ≥ 2 pemain; dipercepat ke `1s` jika penuh `24/24`) — Menarik antrean ke 24 slot start non-overlapping.
  2. `countdown` (`3s`) — Gerbang start tertutup, countdown `3–2–1`.
  3. `racing` (DNF hard cap `55s`) — Fisika 2D sub-stepped (`substeps: 4`), anti-stuck hop/nudge (`< 12px` selama `1.5s`), ranking real-time.
  4. `photo_finish` (`2.5s`) — Memberi jendela dramatis setelah juara 1 melewati garis finis.
  5. `podium` (`4s`) — Selebrasi Top-3 dengan confetti kipas, update `winStreak`, rotasi `courseSeed`, lalu kembali ke `lobby`.
- **Lintasan & Fisika 5 Tema (`DEC-010`):**
  - `default` (**Neon Circuit**): gravitasi & pantulan seimbang.
  - `ice` (**Glacier Chute**): friksi dinding & drag rendah, seluncur cepat.
  - `lava` (**Magma Foundry**): restitusi bumper & peg tinggi.
  - `gravity` (**Zero-G Void**): gravitasi rendah (`395 px/s²`), pantulan melambung.
  - `storm` (**Thunder Spire**): hembusan angin lateral sinusoidal periodik.
- **FX Pools (`DEC-012`):** `maxSparks: 160`, `maxTrails: 192`, `maxConfetti: 120`, `maxShockwaveRings: 8`.
- **Interaksi TikTok Live:**
  - **Comment / Chat (`spawn_player`):** Bergabung ke lobby atau antrean FIFO `128` (dedupe `uniqueId` case-insensitive).
  - **Like (`arena_like_batch`):** Mengisi `TURBO METER` (`+2/like`) dan mendorong laju marble; mencapai `100%` memicu **`TURBO SURGE` (`3s`)**.
  - **Gift (`arena_gift`, `repeatEnd: true`, durasi maksimal `30s`):**
    - **Tier 1 (`1–9` coins):** *Giant/Heavy Marble* (`mass: 2.2`, `radius: 22`, `12s`) + *Speed Surge* (`+260 px/s`), atau *VIP priority enqueue* bila belum masuk lintasan.
    - **Tier 2 (`10–99` coins):** *Shockwave Scatter* di pusat kerumunan + *Spinner 2x Overdrive* (`10s`).
    - **Tier 3 (`100+` coins):** *Theme Shift* (keyword `ice`/`lava`/`gravity`/`storm` atau rotasi tema berikutnya) + *Zero-G Chaos* (`gravityMultiplier: 0.72`, `12s`) + buff VIP/Giant pengirim.
- **Query Params:**
  - `?ws=ws://127.0.0.1:8080/ws` (strict loopback-only)
  - `?max=12` (atur maksimal pemain `2..24`, langsung mulai jika penuh sebelum 10s)
  - `?lobby=10` (durasi countdown lobby `0.5..60` detik setelah ≥ 2 pemain)
  - `?layout=portrait` (mode vertikal `1080x1920` untuk TikTok LIVE Studio 9:16)
  - `?bgm=0` (matikan backsound Lo-Fi saja, SFX tetap aktif)
  - `?mute=1` (nonaktifkan BGM + SFX)
  - `?bg=transparent` (transparan untuk overlay di atas video/kamera)
- **Debug Hook Lokal:** `window.__weareMarble` (`getSnapshot()`, `setTheme()`, `injectEvent()`, `setMuted()`, `getPoolStats()`, `getConnectionStatus()`, `dispose()`).

---

## Cara Menjalankan Semua Game (Quick Start)

### Prasyarat
- **Node.js `20+`** dan **npm**
- *(Catatan Windows PowerShell)* Bila muncul error *running scripts is disabled* pada `npm.ps1`, gunakan **`npm.cmd`** sebagai pengganti `npm`.

### 1. Install Dependencies & Build

```bash
npm ci
npm run build
```

*(Windows PowerShell: `npm.cmd ci` lalu `npm.cmd run build`)*

Perintah `npm run build` mengompilasi TypeScript ke folder `dist/` yang diimpor langsung oleh `public/index.html` masing-masing game.

### 2. Jalankan Server HTTP Statis Lokal

Dari root repository (`weareGame/`), pilih salah satu opsi di bawah untuk menyajikan file pada port `4173`:

**Opsi A — Python (cepat & bawaan):**
```bash
python -m http.server 4173 --bind 127.0.0.1
```

**Opsi B — Node `npx serve`:**
```bash
npx serve -l tcp://127.0.0.1:4173 .
```

**Opsi C — Node satu baris (zero-dependency):**
```powershell
node -e "import('node:http').then(h=>import('node:fs').then(f=>import('node:path').then(p=>{const m={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.json':'application/json','.css':'text/css'};h.createServer((q,r)=>{const u=p.join(process.cwd(),(q.url||'/').split('?')[0]);if(!f.existsSync(u)||f.statSync(u).isDirectory()){r.writeHead(404);return r.end('Not found');}r.writeHead(200,{'Content-Type':m[p.extname(u)]||'application/octet-stream','Cache-Control':'no-store'});f.createReadStream(u).pipe(r);}).listen(4173,'127.0.0.1',()=>console.log('Serving http://127.0.0.1:4173'));})))"
```

### 3. Buka URL Game di Browser

| Game | URL Lokal |
| --- | --- |
| **Beyblade Arena** | `http://127.0.0.1:4173/games/beyblade-arena/public/index.html` |
| **Marble Race** | `http://127.0.0.1:4173/games/marble-race/public/index.html` |

Contoh dengan parameter opsional:
```text
http://127.0.0.1:4173/games/marble-race/public/index.html?ws=ws://127.0.0.1:8080/ws&mute=1
http://127.0.0.1:4173/games/beyblade-arena/public/index.html?ws=ws://127.0.0.1:8080/ws&bg=solid
```

### 4. Koneksi Live & Simulasi Trafik (`scripts/replay-mock-ws.mjs`)

- **Live Stream:** Jalankan daemon **`weareTik`** lokal yang mengekspos WebSocket di `ws://127.0.0.1:8080/ws`. Kedua game otomatis terhubung dan melakukan reconnect bila terputus.
- **Simulasi / Replay Tanpa Live:**

```bash
# Dry-run: cek jumlah frame sintetis tanpa mengirim ke jaringan
node scripts/replay-mock-ws.mjs --dry-run --burst-likes 150 --like-step 30 --gift-combo

# Kirim replay sintetis ke endpoint WebSocket / API simulate lokal
node scripts/replay-mock-ws.mjs --ws ws://127.0.0.1:8080/ws --burst-likes 120 --gift-combo --repeat 2 --pace-ms 80
```

Daftar flag `scripts/replay-mock-ws.mjs`:
- `--ws <url>` — Target WebSocket loopback (default: `ws://127.0.0.1:8080/ws`)
- `--simulate-url <url>` — Opsional target HTTP loopback (mis. `POST /api/simulate`)
- `--fixture <path>` — File JSONL event kustom
- `--pace-ms <ms>` — Jeda antar event (default: `50`)
- `--repeat <n>` — Jumlah pengulangan replay (default: `1`)
- `--burst-likes <n>` — Total like sintetis yang dikirim
- `--like-step <n>` — Jumlah like per event (default: `1`)
- `--gift-combo` — Mengirim streak gift (`repeatEnd: false` lalu `true`)
- `--dry-run` — Cetak ringkasan JSON frame ke stdout tanpa koneksi jaringan

---

## Setup OBS Studio & TikTok LIVE Studio

1. Tambahkan sumber baru → **Browser / Browser Source**.
2. Isi **URL** ke game yang diinginkan (mis. `http://127.0.0.1:4173/games/marble-race/public/index.html`).
3. Atur **Width: `1920`**, **Height: `1080`**, dan **FPS: `60`**.
4. Centang **Shutdown source when not visible** — kedua game sudah mendukung teardown/reconnect bersih lewat `visibilitychange`, `pagehide`, dan `beforeunload` sehingga tidak menimbulkan listener ganda atau lonjakan shockwave (`DEC-007`, `DEC-012`).
5. Untuk overlay tanpa latar penuh, tambahkan `?bg=transparent` pada URL (untuk `marble-race`) atau default pada `beyblade-arena`.
6. **Background 9:16 Pribadi (TikTok LIVE Studio):** File background anime energy-burst bebas copyright tersedia di `assets/backgrounds/beyblade-portrait-9x16.jpg` — tambahkan sebagai layer **Image** paling bawah di TikTok LIVE Studio di belakang source game `?layout=portrait`.

---

## Pengembangan, Verifikasi & Governance

### Perintah Verifikasi Lengkap

```bash
npm run typecheck   # tsc --noEmit
npm run lint        # tsc --noEmit --noUnusedLocals --noUnusedParameters --noFallthroughCasesInSwitch
npm run build       # tsc -p tsconfig.build.json -> dist/
npm test            # vitest run (8 test files, 72/72 tests)
```

### Aturan Governance (`CLAUDE.md`)
1. **Assets First:** Semua game baru wajib memiliki `game.manifest.json` valid dan aset prosedural/CC0 sebelum logika gameplay digabung ke `main`.
2. **Strict Scope Lock:** Hanya ubah file yang menjadi milik issue aktif; hindari memodifikasi `weareTik` daemon atau shared package tanpa kebutuhan eksplisit.
3. **Local & Zero-Cost:** Semua endpoint default mengarah ke loopback `127.0.0.1`, tanpa CDN eksternal dan tanpa dependensi berbayar.
4. **Branch & PR Flow:** Selalu mulai dari `main` terbaru → buat branch `feature/<slug>` → jalankan verifikasi lengkap → buka PR ke `main`.
