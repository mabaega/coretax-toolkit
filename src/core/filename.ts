/**
 * Keep letters, digits and dashes only. Same rule as the original extension,
 * so file names stay identical for users who rely on them.
 */
export function sanitizePart(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/[^a-zA-Z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function buildFilename(prefix: string, parts: unknown[], extension: string): string {
  return `${prefix}_${parts.map(sanitizePart).join('_')}.${extension}`;
}

/**
 * Make names unique by appending ` (2)`, ` (3)`, ... before the extension.
 * Needed when several documents collapse to the same name (e.g. a missing
 * number) and they are written into a single ZIP, where a duplicate entry
 * would silently overwrite the previous one.
 */
export function dedupeFilenames(names: string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((name) => {
    const key = name.toLowerCase();
    const count = (seen.get(key) ?? 0) + 1;
    seen.set(key, count);
    if (count === 1) return name;
    const dot = name.lastIndexOf('.');
    return dot > 0 ? `${name.slice(0, dot)} (${count})${name.slice(dot)}` : `${name} (${count})`;
  });
}

/** `2025-08-23T10-15-30` style stamp that is safe in file names. */
export function fileTimestamp(date = new Date()): string {
  return date.toISOString().replace(/\.\d+Z$/, '').replace(/:/g, '-');
}
