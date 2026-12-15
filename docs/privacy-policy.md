# Kebijakan Privasi — CoreTax Toolkit

Terakhir diperbarui: 8 Desember 2026

CoreTax Toolkit adalah ekstensi browser tidak resmi untuk mengunduh PDF dan mengekspor data dari portal CoreTax DJP. Ekstensi ini tidak berafiliasi dengan Direktorat Jenderal Pajak.

## Data yang diproses

Ekstensi bekerja hanya di halaman `https://coretaxdjp.pajak.go.id/*`. Saat Anda menggunakannya, ekstensi membaca di dalam browser Anda:

- daftar dokumen (e-Faktur dan e-Bupot) yang ditampilkan portal;
- token sesi yang dikirim portal pada permintaannya sendiri, supaya ekstensi dapat meminta PDF dan data tambahan ke server CoreTax atas nama Anda.

## Yang tidak dilakukan

- Tidak ada data yang dikirim ke pengembang atau server pihak ketiga mana pun. Satu-satunya server yang dihubungi adalah `coretaxdjp.pajak.go.id`.
- Tidak ada analitik, pelacakan, iklan, atau kode yang diunduh dari luar paket ekstensi.
- Token sesi hanya disimpan di memori halaman selama tab terbuka dan tidak ditulis ke penyimpanan.
- Data pajak tidak disimpan oleh ekstensi. File PDF, ZIP, Excel (.xlsx), dan JSON hasil unduhan disimpan ke komputer Anda lewat fitur unduh browser.

## Penyimpanan lokal

Ekstensi menyimpan lima preferensi tampilan di penyimpanan lokal browser (tab terakhir, sumber PDF, ZIP atau tidak, format ekspor, sertakan detail atau tidak). Preferensi ini tidak memuat data pajak dan tidak meninggalkan browser Anda.

## Izin yang diminta

- `storage`: menyimpan preferensi di atas.
- Akses ke `https://coretaxdjp.pajak.go.id/*`: membaca daftar dokumen dan meminta PDF atau data dokumen dari portal.

## Kontak

Pertanyaan atau laporan masalah: https://github.com/mabaega/coretax-toolkit/issues
