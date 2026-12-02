# GR Monitoring Dashboard (`gr-monitoring-dashboard`)

Google Apps Script project yang berfungsi sebagai:
1. **Data Receiver (`doPost`)**: Menerima ping dan batch sinkronisasi GR dari aplikasi lokal `esb-gr-scraper`, memvalidasi token dari Script Properties, melakukan upsert anti-duplikasi ke sheet `GR_DATA` (`GR_NUMBER + OUTLET`), serta mencatat log ke `SYNC_LOG`.
2. **Online Monitoring Dashboard (`doGet`)**: Menampilkan overview, filter bulanan & custom range, rekap grafik harian/outlet/supplier, tabel GR, dan histori sinkronisasi secara **Read-Only** untuk Manager.

## Setup Cepat & Menghubungkan ke `esb-gr-scraper`

### Opsi A — Push Kode via NPM & Clasp
Project ini sudah dilengkapi script Clasp lokal. Untuk mengunggah perubahan kode ke Google Apps Script cukup jalankan dari root workspace ataupun dari dalam folder `gr-monitoring-dashboard`:

```bash
npm run push
```

Perintah lain yang tersedia:
- `npm run status` — Cek daftar file yang akan di-push Clasp
- `npm run pull` — Tarik perubahan dari Apps Script ke lokal
- `npm run open` — Buka editor Apps Script di browser
- `npm run deploy` — Buat versi deployment baru
- `npm run deployments` — Lihat daftar Deployment ID Web App

### Opsi B — Inisialisasi & Deploy Web App
1. Di editor Apps Script, pilih fungsi **`setupProject`** pada toolbar lalu klik **Run** satu kali:
   - Otomatis membuat sheet `GR_DATA`, `SYNC_LOG`, dan `SUMMARY`.
   - Otomatis menyimpan `API_TOKEN` awal (`ESB_SYNC_DEV_TOKEN_2026`) ke **Script Properties** (dapat diganti kapan saja di *Project Settings > Script Properties*).
2. Klik **Deploy > New deployment > Select type: Web app**:
   - **Execute as**: *Me*
   - **Who has access**: *Anyone* (agar request HTTP POST dari Node.js lokal dapat diterima tanpa redirect login Google HTML, terproteksi oleh `API_TOKEN` rahasia; atau sesuaikan kebijakan akses saat membagikan link baca).
3. Salin **Web App URL** (`https://script.google.com/macros/s/.../exec`), lalu tempel ke `APPS_SCRIPT_URL` di file `.env` pada repo `esb-gr-scraper`.

