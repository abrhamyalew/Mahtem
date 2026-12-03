import * as fs from 'node:fs';
import * as path from 'node:path';
import { CertificateFields } from '@cert-verify/shared';
import vectors from './golden-vectors.json';
import {
  buildCanonicalJson,
  CanonicalValidationError,
  computeDataHash,
  normalizeText,
  validateGraduationDate,
} from '../src';

describe('Canonicalization and validation', () => {
  const base: CertificateFields = {
    ...vectors.baseFields,
    graduateName: 'Hanna Bekele',
  };
  const salt = vectors.vectors[0].salt;

  test('H1 input object keys in different orders yield identical canonical JSON and hash', () => {
    const reordered: CertificateFields = {
      graduationDate: base.graduationDate,
      classification: base.classification,
      department: base.department,
      degreeTitle: base.degreeTitle,
      graduateName: base.graduateName,
      studentId: base.studentId,
    };
    expect(buildCanonicalJson(base)).toBe(buildCanonicalJson(reordered));
    expect(computeDataHash(base, salt)).toBe(computeDataHash(reordered, salt));
  });

  test('H2 composed vs decomposed Unicode (vectors E1, E2) produce identical hash', () => {
    const e1 = vectors.vectors.find((v) => v.id === 'E1')!;
    const e2 = vectors.vectors.find((v) => v.id === 'E2')!;
    const h1 = computeDataHash({ ...base, graduateName: e1.graduateName }, e1.salt);
    const h2 = computeDataHash({ ...base, graduateName: e2.graduateName }, e2.salt);
    expect(h1).toBe(e1.dataHash);
    expect(h2).toBe(e2.dataHash);
    expect(h1).toBe(h2);
  });

  test('H3 leading, trailing, and repeated spaces (vector B) match vector A', () => {
    const a = vectors.vectors.find((v) => v.id === 'A')!;
    const b = vectors.vectors.find((v) => v.id === 'B')!;
    const hashA = computeDataHash({ ...base, graduateName: a.graduateName }, a.salt);
    const hashB = computeDataHash({ ...base, graduateName: b.graduateName }, b.salt);
    expect(hashA).toBe(a.dataHash);
    expect(hashB).toBe(hashA);
  });

  test('H4 quotes, backslash, and Geez script (vectors C, D) match golden hashes', () => {
    const c = vectors.vectors.find((v) => v.id === 'C')!;
    const d = vectors.vectors.find((v) => v.id === 'D')!;
    expect(computeDataHash({ ...base, graduateName: c.graduateName }, c.salt)).toBe(c.dataHash);
    expect(computeDataHash({ ...base, graduateName: d.graduateName }, d.salt)).toBe(d.dataHash);
  });

  test('H5 invalid dates are rejected and valid dates pass', () => {
    expect(validateGraduationDate('2027-07-15')).toBe('2027-07-15');
    expect(validateGraduationDate('2024-02-29')).toBe('2024-02-29');
    for (const bad of ['2027-02-30', '2027-02-29', '2027-7-15', '15/07/2027', '', '2027-13-01']) {
      expect(() => validateGraduationDate(bad)).toThrow(CanonicalValidationError);
    }
  });

  test('H6 missing, empty, or over-length fields are rejected', () => {
    expect(() => normalizeText('')).toThrow(CanonicalValidationError);
    expect(() => normalizeText('   ')).toThrow(CanonicalValidationError);
    expect(() => normalizeText('a'.repeat(201))).toThrow(CanonicalValidationError);
    expect(normalizeText('a'.repeat(200))).toHaveLength(200);
    expect(() =>
      buildCanonicalJson({ ...base, studentId: undefined as unknown as string }),
    ).toThrow(CanonicalValidationError);
  });

  test('H15 control and invisible characters are rejected', () => {
    const forbidden = [
      'Hanna\u0000Bekele',
      'Hanna\nBekele',
      'Hanna\u007FBekele',
      'Hanna\u200BBekele',
      'Hanna\u200DBekele',
      'Hanna\u2060Bekele',
      'Hanna\uFEFFBekele',
    ];
    for (const bad of forbidden) {
      expect(() => normalizeText(bad)).toThrow(CanonicalValidationError);
    }
  });

  test('H16 hashing and canonicalization sources do not use local Date getters', () => {
    const srcDir = path.resolve(__dirname, '../src');
    const files = fs.readdirSync(srcDir).filter((f) => f.endsWith('.ts'));
    for (const file of files) {
      const content = fs.readFileSync(path.join(srcDir, file), 'utf8');
      expect(content).not.toMatch(/\.get(FullYear|Month|Date|Day|Hours|Minutes|Seconds)\(/);
      expect(content).not.toMatch(/toLocale(Date|Time)?String/);
    }
  });
});
