/**
 * Portal-level constants. Kept separate from pages.ts so the MAIN-world
 * interceptor (which runs inside the portal page) bundles only this file.
 */

export const CORETAX_ORIGIN = 'https://coretaxdjp.pajak.go.id';

export type Portal = 'einvoice' | 'ebupot';

export const PORTAL_API_PREFIX: Record<Portal, string> = {
  einvoice: '/einvoiceportal/api/',
  ebupot: '/withholdingslipsportal/api/',
};

export function apiPath(url: string): string | null {
  try {
    return new URL(url, CORETAX_ORIGIN).pathname.toLowerCase();
  } catch {
    return null;
  }
}

/** True for any request under one of the two CoreTax portal APIs. */
export function isPortalApiUrl(url: string): boolean {
  const path = apiPath(url);
  return !!path && Object.values(PORTAL_API_PREFIX).some((prefix) => path.includes(prefix));
}
