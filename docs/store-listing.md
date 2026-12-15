# Store listing material

Text to paste into the Chrome Web Store and AMO forms. Store-facing text is in
Indonesian because the audience is Indonesian taxpayers.

## Name

CoreTax Toolkit

## Short description (max 132 chars, Chrome)

Unduh PDF massal dan ekspor data e-Faktur & e-Bupot dari CoreTax DJP ke ZIP atau Excel.

## Full description

Ekstensi tidak resmi, tidak berafiliasi dengan Direktorat Jenderal Pajak.

CoreTax Toolkit menambahkan panel di portal CoreTax DJP untuk dua pekerjaan:

UNDUH PDF
• Dari baris yang dicentang, semua baris di halaman tabel, atau seluruh dokumen dalam satu periode (diambil dari server, tidak terbatas halaman yang tampil).
• Simpan sebagai satu ZIP atau file terpisah.
• Laporan dokumen yang gagal, bisa dibatalkan kapan saja; file yang sudah terunduh tetap tersimpan.

DATA MENTAH
• Daftar semua dokumen untuk tahun dan rentang bulan pilihan, sebagai Excel (.xlsx) atau JSON untuk developer. Excel tersedia dalam dua pilihan: Ringkas (kolom yang umum dibutuhkan, berlabel Indonesia, tanggal dan angka tampil benar di Excel versi Indonesia) dan Lengkap (semua kolom dari portal). Pilihan Ringkas saat ini tersedia untuk Pajak Masukan.
• Opsional: dokumen detail lengkap tiap e-Faktur, satu baris per transaksi.

Halaman yang didukung: Pajak Masukan, Retur Pajak Masukan, Pajak Keluaran, Retur Pajak Keluaran, dan e-Bupot (BPU, BPNR, BP21, BP26, SP, CY).

Status pengujian: fitur diuji penuh pada halaman e-Faktur Pajak Masukan. Halaman lain (Retur Pajak Masukan, Pajak Keluaran, Retur Pajak Keluaran, dan e-Bupot) menggunakan mekanisme yang sama tetapi belum semuanya diverifikasi di portal asli. Jika ekspor gagal atau hasilnya tidak lengkap, ekstensi akan menampilkan pesan, dan mohon laporkan lewat https://github.com/mabaega/coretax-toolkit/issues

Catatan:
• Tahun dan bulan mengikuti pilihan di panel, bukan filter periode di tabel. Filter lain di tabel (misalnya NPWP) tetap berlaku; kosongkan dulu untuk mengambil semua.
• Seluruh proses berjalan di browser Anda. Tidak ada data yang dikirim ke pihak lain.
• Ada opsi donasi sukarela (QRIS) di dalam panel. Semua fitur tetap gratis.
• Jika Anda masih memasang CoreTax Enhanced PDF Downloader atau Raw Data Downloader, tidak perlu memasang keduanya sekaligus.

## Category

Productivity

## Chrome Web Store: Privacy tab

- Single purpose: Mengunduh PDF dan mengekspor data dari tabel e-Faktur dan e-Bupot di portal CoreTax DJP.
- `storage` justification: Menyimpan preferensi tampilan (tab terakhir, format ekspor, opsi ZIP). Tidak berisi data pajak.
- Host permission justification (`https://coretaxdjp.pajak.go.id/*`): Membaca daftar dokumen yang ditampilkan portal dan meminta PDF atau data dokumen dari server portal atas nama pengguna yang sedang login.
- Remote code: No, I am not using remote code.
- Data collected: tick **Website content** (documents shown on the portal are read) and, if the form asks about authentication information, **Authentication information** (the portal's session token is read in memory). State that none of it is transmitted, sold, or used outside the extension's single purpose.
- Certify all three data-use statements.
- Privacy policy URL: the published URL of `docs/privacy-policy.md` (see below).

## AMO (Firefox)

- Add-on ID: `coretax-toolkit@mabaega.github.io` (already in the manifest).
- Data collection: the manifest declares `required: ["none"]`. This is consistent with the policy: nothing leaves the browser.
- Upload `coretax-toolkit-<version>-firefox.zip` and, when asked for source code, `coretax-toolkit-<version>-sources.zip`.
- Build instructions for reviewers: `npm install` then `npm run zip:firefox` (Node 20+).

## Screenshots to capture (1280x800)

1. The panel open on Pajak Masukan, "Unduh PDF" tab, period source selected.
2. The "Data Mentah" tab with a period and Excel format.
3. A finished result card ("Unduhan selesai").

Mask taxpayer names, NPWP and invoice numbers before uploading.
