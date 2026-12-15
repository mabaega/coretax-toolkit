import { zipSync } from 'fflate';
import { dedupeFilenames } from './filename';

/**
 * Trigger a browser download for in-memory content.
 *
 * Uses a temporary `<a download>` in the page, exactly like the original
 * extensions, so no `downloads` permission is needed. The object URL is
 * revoked on the next tick: revoking synchronously after `click()` (as the
 * old raw-data code did) can cancel the download in some browsers.
 */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.documentElement.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** UTF-8 BOM so Excel opens Indonesian names/addresses with the right encoding. */
const BOM = '﻿';

export function saveText(content: string, filename: string, mime: 'application/json' | 'text/csv'): void {
  const text = mime === 'text/csv' ? BOM + content : content;
  saveBlob(new Blob([text], { type: `${mime};charset=utf-8` }), filename);
}

export function saveXlsx(bytes: Uint8Array, filename: string): void {
  saveBlob(
    new Blob([bytes as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    filename,
  );
}

export function savePdf(bytes: Uint8Array, filename: string): void {
  saveBlob(new Blob([bytes as BlobPart], { type: 'application/pdf' }), filename);
}

/**
 * Bundle files into one ZIP. PDFs are already compressed, so entries are
 * stored (level 0): building the archive stays fast even for hundreds of files.
 */
export function buildZip(files: { name: string; bytes: Uint8Array }[]): Uint8Array {
  const names = dedupeFilenames(files.map((f) => f.name));
  const entries: Record<string, [Uint8Array, { level: 0 }]> = {};
  files.forEach((f, i) => {
    entries[names[i] as string] = [f.bytes, { level: 0 }];
  });
  return zipSync(entries);
}

export function saveZip(files: { name: string; bytes: Uint8Array }[], filename: string): void {
  saveBlob(new Blob([buildZip(files) as BlobPart], { type: 'application/zip' }), filename);
}
