// Domain-tagged salted SHA256 hashing and constant-format hex hash comparison.
import { createHash, randomBytes } from 'node:crypto';
import { CertificateFields } from '@cert-verify/shared';
import { buildCanonicalJson, CanonicalValidationError } from './canonical';

const DOMAIN_TAG = 'UOGCERT:v1|';
const SALT_PATTERN = /^[0-9a-f]{64}$/;
const HEX32_PATTERN = /^0x[0-9a-fA-F]{64}$/;

export function generateSalt(): string {
  return randomBytes(32).toString('hex');
}

export function validateSalt(salt: string): string {
  if (typeof salt !== 'string' || !SALT_PATTERN.test(salt)) {
    throw new CanonicalValidationError('Salt must be 64 lowercase hex characters');
  }
  return salt;
}

export function sha256Hex(input: string | Uint8Array): string {
  const hash = createHash('sha256');
  if (typeof input === 'string') {
    hash.update(Buffer.from(input, 'utf8'));
  } else {
    hash.update(input);
  }
  return hash.digest('hex');
}

export function computeDataHash(
  fields: CertificateFields,
  salt: string,
  schemaVersion = 1,
): string {
  const validSalt = validateSalt(salt);
  const canonicalJson = buildCanonicalJson(fields, schemaVersion);
  return '0x' + sha256Hex(`${DOMAIN_TAG}${validSalt}|${canonicalJson}`);
}

export function hashesEqual(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') {
    return false;
  }
  if (!HEX32_PATTERN.test(a) || !HEX32_PATTERN.test(b)) {
    return false;
  }
  return a.toLowerCase() === b.toLowerCase();
}
