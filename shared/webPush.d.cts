export interface Keys {
  publicKey: string;
  privateKey: string;
}
/** As a browser gives it: `subscription.toJSON()`. */
export interface Subscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}
export function makeKeys(): Keys;
export function encrypt(message: string, device: Subscription["keys"], given?: { privateKey?: string; salt?: string }): Buffer;
export function introduce(endpoint: string, keys: Keys, contact: string, now?: number): { header: string; until: number };
export function push(device: Subscription, message: string, keys: Keys, how: { contact: string; lasts: number; topic?: string }): Promise<"sent" | "gone">;
