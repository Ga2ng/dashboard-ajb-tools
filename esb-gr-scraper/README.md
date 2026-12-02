# ESB PO-GR Automation (`esb-gr-scraper`)

Aplikasi lokal berbasis Node.js, Playwright (CDP), dan `xlsx` untuk mengotomasi penarikan **Purchase Flow Report** dari ESB ERP (`https://erp.esb.co.id/report/report-po-payment`), mengunduh file Excel terbaru dari **Report Queue (`#toggle-report-queue`)**, mengonversinya otomatis tanpa membuka aplikasi Excel, lalu menyinkronkannya ke Google Spreadsheet melalui endpoint Google Apps Script.

## Alur Kerja Wajib
1. Buka Chrome mode CDP (`npm run chrome` atau tombol **Buka Chrome (CDP)** di `http://127.0.0.1:3000`).
2. **Login ke ESB ERP** secara manual dan pastikan berada di halaman `https://erp.esb.co.id/report/report-po-payment`.
3. Di `http://127.0.0.1:3000`:
   - Klik **Connect** (indikator berubah menjadi `Ready (Login + Page OK)`).
   - Pilih **Shortcut Periode Cepat** (*Hari Ini*, *Kemarin & Hari Ini*, *3 Hari*, *7 Hari*, *Bulan Ini*, *Bulan Lalu*) atau atur tanggal manual.
   - Klik **Show Report, Download Queue & Sync**.
   - Sistem otomatis mengisi `#popaymentreport-reportdate` (`DD-MM-YYYY - DD-MM-YYYY`), menekan `#showReport` / tombol Export, memantau `#toggle-report-queue` hingga file Excel terbaru siap, mengunduh file `.xlsx` ke `data/downloads/`, mengonversi isinya, dan mengirim data PO & status GR (`BELUM GR` / `SUDAH GR` / `PARTIAL GR`) ke Google Spreadsheet.

## Menjalankan Server Lokal
```powershell
cd c:\DEV\appscirpt-dashboard-esb\esb-gr-scraper
npm start
```
Lalu buka `http://127.0.0.1:3000`.
