import type { CoreTaxRow, ListRequestBody } from '@/core/types';

/**
 * Messages between the MAIN-world interceptor and the isolated content
 * script, carried by `window.postMessage`.
 *
 * Trust model: any script on the portal page can read and forge these
 * messages. That is acceptable here because such a script could equally read
 * the token from the portal's own requests. What matters is that a malformed
 * or forged message can never crash the extension, hence the strict shape
 * checks in `parseBridgeMessage`.
 */

export const BRIDGE_CHANNEL = 'coretax-toolkit/v1';

/** Interceptor -> content script: a bearer token was seen on a portal request. */
export interface TokenMessage {
  channel: typeof BRIDGE_CHANNEL;
  kind: 'token';
  token: string;
}

/** Interceptor -> content script: a portal API call returned `Payload.Data[]`. */
export interface ListMessage {
  channel: typeof BRIDGE_CHANNEL;
  kind: 'list';
  url: string;
  requestBody: ListRequestBody | null;
  rows: CoreTaxRow[];
}

/**
 * Content script -> interceptor: "send me what you already captured".
 * Both scripts start at document_start and their order is not guaranteed,
 * so the content script asks for a replay once its listener is in place.
 */
export interface ReplayRequestMessage {
  channel: typeof BRIDGE_CHANNEL;
  kind: 'replay';
}

export type BridgeMessage = TokenMessage | ListMessage | ReplayRequestMessage;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export function parseBridgeMessage(data: unknown): BridgeMessage | null {
  if (!isObject(data) || data.channel !== BRIDGE_CHANNEL) return null;
  switch (data.kind) {
    case 'token':
      return typeof data.token === 'string' && data.token.length > 0 && data.token.length < 16_384
        ? { channel: BRIDGE_CHANNEL, kind: 'token', token: data.token }
        : null;
    case 'list':
      if (typeof data.url !== 'string' || !Array.isArray(data.rows)) return null;
      return {
        channel: BRIDGE_CHANNEL,
        kind: 'list',
        url: data.url,
        requestBody: isObject(data.requestBody) ? (data.requestBody as ListRequestBody) : null,
        rows: data.rows.filter(isObject) as CoreTaxRow[],
      };
    case 'replay':
      return { channel: BRIDGE_CHANNEL, kind: 'replay' };
    default:
      return null;
  }
}

export function postBridgeMessage(message: BridgeMessage): void {
  window.postMessage(message, window.location.origin);
}
