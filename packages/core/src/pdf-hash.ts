// Raw PDF byte hashing without parsing.
import { sha256Hex } from './hashing';

export function computePdfHash(bytes: Uint8Array | Buffer): string {
  return '0x' + sha256Hex(bytes);
}
