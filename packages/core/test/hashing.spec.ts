import * as fc from 'fast-check';
import { CertificateFields } from '@cert-verify/shared';
import vectors from './golden-vectors.json';
import {
  buildCanonicalJson,
  CanonicalValidationError,
  computeDataHash,
  computePdfHash,
  generateSalt,
  hashesEqual,
} from '../src';

describe('Hashing and golden vectors', () => {
  const base: CertificateFields = {
    ...vectors.baseFields,
    graduateName: 'Hanna Bekele',
  };
  const salt = vectors.vectors[0].salt;

  test('H7 changing any single field changes dataHash', () => {
    const safeText = fc
      .string({ minLength: 1, maxLength: 40 })
      .map((s) => s.replace(/[\u0000-\u001F\u007F\u200B-\u200D\u2060\uFEFF]/g, '').trim())
      .filter((s) => s.length > 0);

    fc.assert(
      fc.property(
        fc.constantFrom<keyof Omit<CertificateFields, 'graduationDate'>>(
          'studentId',
          'graduateName',
          'degreeTitle',
          'department',
          'classification',
        ),
        safeText,
        (field, newVal) => {
          fc.pre(newVal.normalize('NFC').replace(/\s+/g, ' ').trim() !== base[field]);
          const modified = { ...base, [field]: newVal };
          expect(computeDataHash(modified, salt)).not.toBe(computeDataHash(base, salt));
        },
      ),
      { numRuns: 100 },
    );

    expect(
      computeDataHash({ ...base, graduationDate: '2027-07-16' }, salt),
    ).not.toBe(computeDataHash(base, salt));
  });

  test('H8 different salt changes hash and malformed salt is rejected', () => {
    const s1 = generateSalt();
    const s2 = generateSalt();
    expect(s1).toMatch(/^[0-9a-f]{64}$/);
    expect(computeDataHash(base, s1)).not.toBe(computeDataHash(base, s2));

    for (const badSalt of [
      '0'.repeat(63),
      '0'.repeat(65),
      '0x' + '0'.repeat(64),
      'A'.repeat(64),
      'z'.repeat(64),
    ]) {
      expect(() => computeDataHash(base, badSalt)).toThrow(CanonicalValidationError);
    }
  });

  test('H9 schema version v is part of the hashed payload', () => {
    const h1 = computeDataHash(base, salt, 1);
    const h2 = computeDataHash(base, salt, 2);
    expect(h1).not.toBe(h2);
  });

  test('H10 all golden vectors reproduce exact canonicalJson and dataHash', () => {
    for (const vec of vectors.vectors) {
      const fields: CertificateFields = {
        ...vectors.baseFields,
        graduateName: vec.graduateName,
      };
      if (vec.canonicalJson) {
        expect(buildCanonicalJson(fields, 1)).toBe(vec.canonicalJson);
      }
      expect(computeDataHash(fields, vec.salt)).toBe(vec.dataHash);
    }
  });

  test('H11 hex format is 0x plus 64 lowercase and hashesEqual ignores case', () => {
    const h = computeDataHash(base, salt);
    expect(h).toMatch(/^0x[0-9a-f]{64}$/);
    expect(hashesEqual(h, h.toUpperCase().replace('0X', '0x'))).toBe(true);
    expect(hashesEqual(h, '0x' + '0'.repeat(64))).toBe(false);
    expect(hashesEqual('invalid', h)).toBe(false);
  });

  test('H13 computePdfHash detects a single flipped byte', () => {
    const bytes = Buffer.from('%PDF-1.7 sample bytes');
    const copy = Buffer.from(bytes);
    expect(computePdfHash(bytes)).toBe(computePdfHash(copy));
    copy[0] ^= 0x01;
    expect(computePdfHash(bytes)).not.toBe(computePdfHash(copy));
  });
});
