// Pure verification code generation, normalization, check symbol, and certId derivation.
import { randomInt } from 'node:crypto';
import { keccak256, toUtf8Bytes } from 'ethers';

export const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const BODY_LENGTH = 9;
const CODE_PATTERN = /^[0-9A-HJKMNP-TV-Z]{10}$/;
const NON_ASCII_PATTERN = /[^\x00-\x7F]/;

export class InvalidVerificationCodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidVerificationCodeError';
  }
}

export function computeCheckSymbol(body: string): string {
  if (body.length !== BODY_LENGTH) {
    throw new InvalidVerificationCodeError(`Code body must be ${BODY_LENGTH} characters`);
  }
  let sum = 0;
  for (let i = 0; i < BODY_LENGTH; i++) {
    const idx = CODE_ALPHABET.indexOf(body[i]);
    if (idx === -1) {
      throw new InvalidVerificationCodeError(`Invalid character in code body: ${body[i]}`);
    }
    sum += (2 * i + 1) * idx;
  }
  return CODE_ALPHABET[sum % CODE_ALPHABET.length];
}

export function generateCode(): string {
  let body = '';
  for (let i = 0; i < BODY_LENGTH; i++) {
    body += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  }
  return body + computeCheckSymbol(body);
}

export function normalizeCode(input: string): string {
  if (typeof input !== 'string') {
    throw new InvalidVerificationCodeError('Verification code must be a string');
  }
  if (NON_ASCII_PATTERN.test(input)) {
    throw new InvalidVerificationCodeError('Verification code contains non-ASCII characters');
  }
  const cleaned = input
    .toUpperCase()
    .replace(/[ \t\r\n-]+/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');

  if (!CODE_PATTERN.test(cleaned)) {
    throw new InvalidVerificationCodeError('Verification code format is invalid');
  }

  const body = cleaned.slice(0, BODY_LENGTH);
  const expectedCheck = computeCheckSymbol(body);
  if (cleaned[BODY_LENGTH] !== expectedCheck) {
    throw new InvalidVerificationCodeError('Verification code check symbol mismatch');
  }
  return cleaned;
}

export function formatDisplayCode(normalizedCode: string): string {
  const valid = normalizeCode(normalizedCode);
  return `${valid.slice(0, 4)} ${valid.slice(4, 8)} ${valid.slice(8, 10)}`;
}

export function deriveCertId(normalizedCode: string): string {
  const valid = normalizeCode(normalizedCode);
  return keccak256(toUtf8Bytes(valid)).toLowerCase();
}
