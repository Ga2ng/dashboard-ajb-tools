# Blueprint --- ESB GR Monitoring System

## 1. Ringkasan Proyek

Membangun sistem monitoring Goods Receipt (GR) dari ESB ERP menggunakan
Playwright, Google Spreadsheet, dan Google Apps Script.

Sistem memiliki dua repository Git terpisah:

1.  **`esb-gr-scraper`** --- aplikasi lokal untuk mengendalikan browser
    ESB, melakukan scraping, dan mengirim data ke Google Spreadsheet.
2.  **`gr-monitoring-dashboard`** --- dashboard online menggunakan
    Google Apps Script untuk menampilkan data GR dari Spreadsheet.

Tujuan utama:

-   Mengambil data GR dari halaman list/index ESB.
-   Mengatur filter periode dari dashboard lokal.
-   Membaca seluruh halaman tabel/pagination.
-   Mengirim hasil scraping ke Google Spreadsheet.
-   Menyimpan histori GR dan histori sinkronisasi.
-   Menampilkan statistik dan laporan melalui dashboard online.
-   Memberikan akses baca kepada Manager atau pihak terkait melalui
    sebuah link.
-   Proses scraping tetap dikendalikan oleh pemilik aplikasi dari
    komputer sendiri.

## 2. Prinsip dan Batasan Proyek

Proyek harus dibuat sesederhana mungkin dan fokus pada fungsi utama.

-   Tidak menggunakan VPS.
-   Tidak menggunakan shared hosting.
-   Tidak menggunakan database hosting berbayar.
-   Tidak membutuhkan React online hosting.
-   Tidak membutuhkan backend cloud tambahan.
-   Google Spreadsheet menjadi penyimpanan data utama.
-   Google Apps Script menjadi dashboard online.
-   Playwright dijalankan secara lokal.
-   Browser ESB dibuka dan login secara manual oleh pengguna.
-   Dashboard online hanya untuk melihat data, bukan menjalankan
    scraping.
-   Tidak melakukan perubahan, pembuatan, atau penghapusan transaksi di
    ESB.
-   Tidak menambahkan fitur AI atau infrastruktur yang tidak diperlukan.

## 3. Arsitektur Sistem

Alur utama:

``` text
ESB ERP (browser yang dibuka dan login manual)
                  |
                  v
        Playwright Scraper Lokal
                  |
                  v
        Dashboard Kontrol Localhost
                  |
                  v
        Google Apps Script Endpoint
                  |
                  v
          Google Spreadsheet
                  |
                  v
       Google Apps Script Dashboard
                  |
                  v
       Link Dashboard untuk Manager
```

Dua repository tidak perlu terhubung langsung melalui Git. Keduanya
berkomunikasi melalui Google Spreadsheet dan endpoint Apps Script.

### Komponen

  -----------------------------------------------------------------------
  Komponen                Teknologi               Fungsi
  ----------------------- ----------------------- -----------------------
  Browser automation      Playwright              Mengendalikan browser
                                                  ESB

  Runtime scraper         Node.js                 Menjalankan proses
                                                  scraping

  Dashboard lokal         HTML, CSS, JavaScript   Kontrol scraping

  Penyimpanan lokal       SQLite opsional         Cache/log lokal jika
                                                  dibutuhkan

  Penyimpanan utama       Google Spreadsheet      Menyimpan data GR dan
                                                  histori

  Endpoint penerima       Google Apps Script      Menerima data dari
                          `doPost`                scraper

  Dashboard online        Google Apps Script +    Menampilkan monitoring
                          HTML                    GR

  Source control          Git + GitHub            Mengelola dua
                                                  repository

  Deployment Apps Script  Clasp                   Push source code dari
                                                  lokal
  -----------------------------------------------------------------------

## 4. Repository 01 --- `esb-gr-scraper`

Repository ini digunakan oleh pemilik aplikasi untuk menjalankan dan
mengendalikan scraping ESB dari komputer lokal.

### Struktur Folder

``` text
esb-gr-scraper/
├── src/
│   ├── browser/
│   │   └── connect.js
│   ├── scraper/
│   │   └── gr-scraper.js
│   ├── services/
│   │   ├── sheets.js
│   │   └── sync.js
│   └── database/
│       └── local.db.js
├── dashboard/
│   ├── index.html
│   ├── style.css
│   └── app.js
├── data/
│   └── logs/
├── config/
│   └── settings.json
├── .env.example
├── .gitignore
├── package.json
└── README.md
```

Struktur ini merupakan rancangan awal dan boleh disederhanakan saat
implementasi. Jangan membuat file atau modul yang belum dibutuhkan.

### Technology Stack

-   Node.js
-   Playwright
-   HTML, CSS, JavaScript untuk dashboard localhost
-   Google Apps Script Web App endpoint untuk menerima data
-   SQLite hanya opsional untuk cache atau log lokal

### Koneksi Browser ESB

Pengguna melakukan langkah berikut:

1.  Membuka Chrome secara manual dengan remote debugging/CDP aktif.
2.  Login ke ESB seperti biasa.
3.  Menjalankan aplikasi scraper dari terminal.
4.  Dashboard localhost menghubungkan Playwright ke browser yang sudah
    terbuka.
5.  Pengguna mengendalikan proses melalui dashboard localhost.

Ketentuan:

-   Jangan menyimpan password ESB.
-   Gunakan sesi browser yang sudah login.
-   Jangan meminta pengguna login ulang setiap proses scraping selama
    sesi masih aktif.
-   Remote debugging hanya boleh dapat diakses dari komputer lokal,
    tidak diekspos ke jaringan publik.
-   Jika sesi login kedaluwarsa, tampilkan pesan agar pengguna login
    ulang secara manual.

### Fitur Dashboard Localhost

Dashboard lokal adalah panel kontrol scraper, bukan dashboard laporan
publik.

Fitur minimum:

1.  **Browser Connection**
    -   Tombol Connect.
    -   Status Connected / Disconnected.
    -   Status halaman ESB.
    -   Indikator apakah sesi ESB siap digunakan.
2.  **Scraping Control**
    -   Input tanggal awal.
    -   Input tanggal akhir.
    -   Tombol Start Scraping.
    -   Tombol Stop.
    -   Progress scraping.
    -   Informasi halaman yang sedang diproses.
3.  **Scraping Result**
    -   Total GR ditemukan.
    -   Data baru.
    -   Data diperbarui.
    -   Data duplikat/tidak berubah.
    -   Data gagal divalidasi.
4.  **Google Sheets Sync**
    -   Status koneksi endpoint.
    -   Status pengiriman.
    -   Jumlah data berhasil dikirim.
    -   Pesan error jika pengiriman gagal.
5.  **Activity Log**
    -   Waktu proses.
    -   Periode scraping.
    -   Aktivitas browser.
    -   Hasil scraping.
    -   Hasil pengiriman data.

### Alur Scraping

1.  Pengguna membuka browser dan login ESB.
2.  Pengguna menjalankan scraper.
3.  Pengguna menghubungkan browser melalui dashboard localhost.
4.  Pengguna memilih tanggal awal dan akhir.
5.  Pengguna menekan Start Scraping.
6.  Playwright membuka halaman list/index GR.
7.  Playwright mengatur filter periode pada halaman ESB.
8.  Playwright membaca data tabel.
9.  Playwright membaca seluruh pagination sampai halaman terakhir.
10. Data dikumpulkan dan divalidasi.
11. Data dikirim ke Apps Script endpoint secara batch.
12. Dashboard lokal menampilkan ringkasan hasil.

Scraper harus memprioritaskan data dari tabel list/index. Jangan membuka
detail setiap GR jika semua kolom yang dibutuhkan sudah tersedia pada
tabel.

### Data yang Diambil

Ambil hanya kolom yang tersedia dan relevan dari halaman list GR, dengan
target:

-   GR Number
-   GR Date
-   Supplier
-   Outlet
-   Total Amount
-   Status, jika tersedia

Nama kolom final mengikuti struktur aktual halaman ESB. Jangan mengarang
field yang tidak tersedia.

### Pagination dan Filter Periode

-   Scraper harus membaca seluruh halaman hasil filter.
-   Pastikan perpindahan halaman berhasil sebelum mengambil data
    berikutnya.
-   Jangan hanya mengambil baris yang terlihat pada halaman pertama.
-   Simpan periode yang diminta dalam log sinkronisasi.
-   Jika filter ESB gagal diterapkan, hentikan proses dan tampilkan
    error.
-   Jangan menyatakan scraping berhasil jika pagination belum selesai
    dibaca.

## 5. Repository 02 --- `gr-monitoring-dashboard`

Repository ini berisi source code Google Apps Script untuk menerima data
scraper dan menampilkan dashboard online.

### Struktur Folder

``` text
gr-monitoring-dashboard/
├── src/
│   ├── Code.gs
│   ├── Spreadsheet.gs
│   ├── Dashboard.gs
│   └── Config.gs
├── public/
│   ├── index.html
│   ├── style.html
│   └── script.html
├── appsscript.json
├── .clasp.json
├── .gitignore
└── README.md
```

Struktur dapat disesuaikan dengan kebutuhan Apps Script. Pastikan file
HTML dan server-side Apps Script dapat dipanggil dengan benar oleh
`doGet()`.

### Technology Stack

-   Google Apps Script
-   HTML
-   CSS
-   JavaScript
-   Google Spreadsheet
-   Clasp CLI

### Fungsi Apps Script

Apps Script menjalankan dua fungsi utama:

1.  **Data Receiver**
    -   Menerima data dari scraper melalui `doPost`.
    -   Memvalidasi token dan struktur payload.
    -   Melakukan insert/update ke Spreadsheet.
    -   Menulis hasil sinkronisasi ke SYNC_LOG.
    -   Mengembalikan status berhasil atau gagal.
2.  **Dashboard Web App**
    -   Menyediakan halaman dashboard melalui `doGet`.
    -   Membaca data dari Spreadsheet.
    -   Menghitung statistik berdasarkan filter.
    -   Menyajikan grafik dan tabel.
    -   Tidak menyediakan kontrol scraping.

## 6. Struktur Google Spreadsheet

Google Spreadsheet menjadi sumber data utama untuk dashboard online.

Buat satu Spreadsheet khusus, misalnya `ESB GR Monitoring`.

### Sheet 1 --- `GR_DATA`

Kolom yang disarankan:

  Kolom           Keterangan
  --------------- ---------------------------------
  GR_NUMBER       Nomor GR dari ESB
  GR_DATE         Tanggal GR
  SUPPLIER        Nama supplier
  OUTLET          Outlet terkait
  TOTAL_AMOUNT    Total nominal
  STATUS          Status GR jika tersedia
  FIRST_SEEN_AT   Pertama kali ditemukan scraper
  LAST_SEEN_AT    Terakhir kali ditemukan scraper

Gunakan format tanggal dan nominal yang konsisten agar filter dan
perhitungan tidak salah.

### Sheet 2 --- `SYNC_LOG`

Kolom yang disarankan:

  Kolom               Keterangan
  ------------------- -----------------------------
  SYNC_ID             ID unik proses sinkronisasi
  STARTED_AT          Waktu mulai
  FINISHED_AT         Waktu selesai
  PERIOD_START        Tanggal awal filter
  PERIOD_END          Tanggal akhir filter
  TOTAL_FOUND         Total GR ditemukan
  NEW_RECORDS         Data baru
  UPDATED_RECORDS     Data diperbarui
  UNCHANGED_RECORDS   Data tidak berubah
  FAILED_RECORDS      Data gagal diproses
  STATUS              Success / Partial / Failed
  ERROR_MESSAGE       Detail error jika ada

### Sheet 3 --- `SUMMARY`

Berisi rekap yang dapat dihitung dari GR_DATA, misalnya:

-   Jumlah GR per hari.
-   Jumlah GR per bulan.
-   Jumlah GR per outlet.
-   Jumlah GR per supplier.
-   Total nominal per periode.

SUMMARY boleh menggunakan formula Spreadsheet atau dihitung melalui Apps
Script. Hindari menyimpan data rekap yang sama secara berulang jika
dapat dihitung dari GR_DATA.

## 7. Aturan Sinkronisasi Data

-   Gunakan kombinasi `GR_NUMBER + OUTLET` sebagai kandidat unique key.
-   Validasi keunikan kombinasi tersebut terhadap data aktual ESB
    sebelum final.
-   Data baru ditambahkan.
-   Data yang sudah ada diperbarui jika field relevan berubah.
-   Data yang tidak berubah tidak perlu ditulis ulang.
-   Data lama tidak boleh digandakan saat scraping periode yang sama
    berulang kali.
-   Data yang tidak ditemukan pada satu proses scraping tidak langsung
    dihapus.
-   Catat setiap proses ke SYNC_LOG.
-   Jika scraping atau pengiriman gagal, status tidak boleh ditandai
    Success.
-   Kirim data dalam batch untuk menghemat kuota Apps Script.
-   Gunakan mekanisme lock pada Apps Script untuk mencegah dua proses
    penulisan berjalan bersamaan.
-   Untuk periode yang sama, hasil scraping yang lengkap dapat digunakan
    untuk memperbarui data yang ditemukan, tetapi jangan menghapus data
    yang tidak terlihat tanpa proses rekonsiliasi yang disengaja.

## 8. Pengiriman Data dari Scraper ke Spreadsheet

Gunakan Google Apps Script Web App sebagai endpoint penerima.

Alur:

1.  Scraper menyelesaikan pengambilan data.
2.  Scraper membentuk payload JSON.
3.  Scraper mengirim payload ke endpoint Apps Script melalui HTTP POST.
4.  Apps Script memvalidasi token rahasia.
5.  Apps Script memvalidasi field dan tipe data.
6.  Apps Script melakukan upsert ke GR_DATA.
7.  Apps Script menulis ringkasan proses ke SYNC_LOG.
8.  Apps Script mengembalikan respons JSON.

Contoh struktur payload:

``` json
{
  "token": "SECRET_TOKEN",
  "sync_id": "SYNC-20261202-001",
  "period_start": "2026-12-01",
  "period_end": "2026-12-02",
  "records": [
    {
      "gr_number": "GR001",
      "gr_date": "2026-12-01",
      "supplier": "Supplier A",
      "outlet": "CJB",
      "total_amount": 250000,
      "status": "Completed"
    }
  ]
}
```

Token hanya disimpan di konfigurasi rahasia lokal dan Script Properties.
Jangan menanam token di HTML atau JavaScript dashboard publik.

Jika payload besar, pecah menjadi beberapa batch dan gunakan satu
`sync_id` untuk seluruh proses.

## 9. Fitur Dashboard Online

Dashboard dibangun menggunakan Google Apps Script Web App.

### A. Overview

Menampilkan:

-   Total GR.
-   Total nominal GR.
-   Jumlah GR hari ini.
-   Jumlah GR pada periode terpilih.
-   Waktu sinkronisasi terakhir.
-   Status sinkronisasi terakhir.

### B. Filter Periode

Dua mode:

1.  **Monthly**
    -   Pilih bulan.
    -   Pilih tahun.
2.  **Custom Range**
    -   Pilih tanggal awal.
    -   Pilih tanggal akhir.

Filter tambahan:

-   Outlet.
-   Supplier.

Semua statistik dan tabel harus mengikuti filter aktif.

### C. Analytics

-   Grafik jumlah GR per hari.
-   Rekap jumlah GR per outlet.
-   Rekap jumlah GR per supplier.
-   Total nominal per periode.
-   Perbandingan jumlah GR antarperiode jika datanya tersedia.

### D. GR Records

Tampilkan tabel dengan kolom:

-   GR Number.
-   Tanggal.
-   Supplier.
-   Outlet.
-   Total Amount.
-   Status.

Fitur:

-   Search GR Number.
-   Search supplier.
-   Filter tanggal.
-   Filter outlet.
-   Sorting tanggal dan nominal.
-   Pagination tabel dashboard jika jumlah data besar.

### E. Sync History

Menampilkan:

-   Waktu sinkronisasi.
-   Periode scraping.
-   Jumlah data ditemukan.
-   Data baru.
-   Data diperbarui.
-   Status.
-   Pesan error.

Dashboard hanya membaca data. Pengunjung tidak dapat menjalankan
scraping atau mengubah transaksi.

## 10. Deployment dan Clasp

Source code Apps Script dikelola secara lokal menggunakan Clasp.

Instalasi:

``` bash
npm install -g @google/clasp
```

Login:

``` bash
clasp login
```

Clone project Apps Script yang sudah dibuat:

``` bash
clasp clone SCRIPT_ID
```

Push perubahan source code:

``` bash
clasp push
```

Buka project di Apps Script:

``` bash
clasp open
```

Setelah source code siap, deploy sebagai Google Apps Script Web App.

Pengaturan akses harus disesuaikan dengan kebijakan akun Google dan
kebutuhan organisasi. Jika dashboard dibagikan ke publik, pastikan hanya
data yang memang boleh dilihat publik yang ditampilkan.

Perubahan kode melalui `clasp push` tidak selalu otomatis memperbarui
deployment versi yang sudah dibagikan. Kelola versi dan deployment Web
App saat melakukan rilis.

## 11. Keamanan

-   Password ESB tidak disimpan dalam source code.
-   Browser login dilakukan manual oleh pemilik.
-   CDP hanya dapat diakses secara lokal.
-   Token endpoint tidak boleh masuk repository Git.
-   Gunakan `.env` atau konfigurasi lokal yang masuk `.gitignore`.
-   Gunakan Script Properties untuk menyimpan token pada Apps Script.
-   Dashboard publik hanya memiliki akses baca.
-   Jangan membagikan Spreadsheet dengan izin edit kepada pengunjung.
-   Jangan menampilkan informasi sensitif yang tidak dibutuhkan untuk
    monitoring.
-   Lindungi data dan endpoint dari akses tidak sah.

## 12. Penjadwalan

Versi awal menggunakan scraping manual melalui tombol Start Scraping di
dashboard localhost.

Refresh otomatis setiap satu jam bukan fitur wajib pada versi pertama.

Jika nanti dibutuhkan, scheduler dapat ditambahkan di komputer lokal
menggunakan Node.js. Komputer harus aktif, browser ESB harus tetap
tersedia dan login, serta worker harus berjalan.

Google Apps Script trigger tidak dapat dengan sendirinya mengendalikan
browser Playwright lokal yang sedang berjalan di komputer pengguna.

## 13. Roadmap Development

### Phase 1 --- Browser Connection dan Scraping

-   Membuka Chrome secara manual.
-   Login ESB.
-   Menghubungkan Playwright ke browser.
-   Membuka halaman list/index GR.
-   Mengambil data tabel.
-   Membaca pagination.
-   Menguji filter periode.
-   Menampilkan hasil JSON.

**Target:** scraper berhasil membaca seluruh data GR dari periode yang
dipilih.

### Phase 2 --- Google Spreadsheet Integration

-   Membuat Spreadsheet.
-   Membuat sheet GR_DATA.
-   Membuat sheet SYNC_LOG.
-   Membuat Apps Script endpoint.
-   Mengirim data dari Node.js.
-   Implementasi validasi dan upsert.
-   Menguji anti-duplikasi.

**Target:** data scraping tersimpan dengan benar di Spreadsheet.

### Phase 3 --- Localhost Control Dashboard

-   Membuat tampilan dashboard lokal.
-   Menampilkan status browser.
-   Membuat input periode.
-   Membuat tombol Start dan Stop.
-   Menampilkan progress.
-   Menampilkan hasil scraping.
-   Menampilkan status pengiriman Spreadsheet.

**Target:** seluruh scraping dapat dikendalikan dari dashboard
localhost.

### Phase 4 --- Online Apps Script Dashboard

-   Membuat overview.
-   Membuat filter bulanan.
-   Membuat filter custom range.
-   Membuat filter outlet dan supplier.
-   Membuat grafik.
-   Membuat tabel GR.
-   Membuat halaman sync history.

**Target:** dashboard online dapat membaca dan menampilkan data
Spreadsheet.

### Phase 5 --- Clasp dan Deployment

-   Menghubungkan source code ke Clasp.
-   Push source code.
-   Deploy Web App.
-   Mengatur izin akses.
-   Menguji dashboard dari perangkat lain.

**Target:** Manager dapat membuka dashboard melalui link.

## 14. Definition of Done

Proyek dinyatakan selesai apabila:

1.  Browser ESB dapat dikendalikan Playwright dari aplikasi lokal.
2.  Pengguna dapat login ESB secara manual.
3.  Scraping dapat dilakukan berdasarkan periode pilihan.
4.  Scraper membaca seluruh pagination.
5.  Data GR berhasil dikirim ke Google Spreadsheet.
6.  Refresh berulang tidak menghasilkan duplikasi.
7.  Histori sinkronisasi tersimpan.
8.  Dashboard localhost dapat mengendalikan proses scraping.
9.  Dashboard Apps Script dapat menampilkan data GR.
10. Filter bulanan dan custom range berfungsi.
11. Dashboard dapat diakses melalui link oleh Manager.
12. Pengunjung dashboard tidak dapat menjalankan scraping atau mengubah
    data.
13. Kedua repository Git memiliki source code dan README masing-masing.

------------------------------------------------------------------------

## Catatan Implementasi

Prioritas pertama bukan membuat dashboard yang cantik.

Mulai dengan membuktikan satu alur sederhana:

**Buka Chrome → Login ESB → Playwright membaca halaman list GR → Ambil
seluruh pagination → Kirim data ke Google Spreadsheet.**

Setelah alur tersebut berhasil, lanjutkan dashboard localhost dan
dashboard online.

Jaga implementasi tetap sederhana, gratis, mudah dipelihara, dan tidak
over-engineered.
