# ESB PO &rarr; GR Monitoring System

Monorepo untuk sistem monitoring **Purchase Order (PO) yang belum/sudah Goods Receipt (GR)** dari ESB ERP ke Google Spreadsheet dan Dashboard Online Google Apps Script.

## Struktur Folder

```text
appscirpt-dashboard-esb/
├── esb-gr-scraper/            # Aplikasi lokal (Node.js + Playwright CDP + Auto-Konversi Excel)
├── gr-monitoring-dashboard/   # Receiver doPost & Online Dashboard (Google Apps Script + Clasp)
├── Blueprint.md               # Dokumen rancangan sistem
├── package.json               # Shortcut NPM dari root folder
└── .gitignore                 # Ignore terpusat (.env, node_modules, .clasp.json, profil Chrome, log)
```

## Perintah Cepat dari Root Folder

- **Jalankan Panel Kontrol Lokal (`http://127.0.0.1:3000`)**:
  ```bash
  npm run scraper
  ```
- **Buka Chrome Mode CDP (`127.0.0.1:9222`)**:
  ```bash
  npm run chrome
  ```
- **Push & Auto-Redeploy Kode Google Apps Script**:
  ```bash
  npm run push
  ```
- **Cek Daftar File Clasp**:
  ```bash
  npm run status
  ```

