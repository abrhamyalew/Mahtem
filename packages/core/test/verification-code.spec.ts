import * as crypto from 'node:crypto';
import * as fc from 'fast-check';
import vectors from './golden-vectors.json';

jest.mock('node:crypto', () => {
  const actual = jest.requireActual<typeof import('node:crypto')>('node:crypto');
  return {
    ...actual,
    randomInt: jest.fn((...args: Parameters<typeof actual.randomInt>) =>
      (actual.randomInt as (...a: unknown[]) => number)(...args),
    ),
  };
});

import {
  CODE_ALPHABET,
  computeCheckSymbol,
  deriveCertId,
  formatDisplayCode,
  generateCode,
  InvalidVerificationCodeError,
  normalizeCode,
  sha256Hex,
} from '../src';

describe('Verification code', () => {
  test('K1 generateCode produces 10 valid chars using crypto.randomInt', () => {
    const mockedRandomInt = crypto.randomInt as unknown as jest.Mock;
    mockedRandomInt.mockClear();
    const code = generateCode();
    expect(code).toHaveLength(10);
    expect(normalizeCode(code)).toBe(code);
    expect(mockedRandomInt.mock.calls.length).toBe(9);
  });

  test('K2 every single character substitution in a valid code is detected as invalid', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 0, max: CODE_ALPHABET.length - 1 }), {
          minLength: 9,
          maxLength: 9,
        }),
        fc.integer({ min: 0, max: 9 }),
        fc.integer({ min: 1, max: CODE_ALPHABET.length - 1 }),
        (indices, pos, delta) => {
          const body = indices.map((i) => CODE_ALPHABET[i]).join('');
          const full = body + computeCheckSymbol(body);
          const origIdx = CODE_ALPHABET.indexOf(full[pos]);
          const replacement = CODE_ALPHABET[(origIdx + delta) % CODE_ALPHABET.length];
          const mutated = full.slice(0, pos) + replacement + full.slice(pos + 1);
          expect(() => normalizeCode(mutated)).toThrow(InvalidVerificationCodeError);
        },
      ),
      { numRuns: 300 },
    );
  });

  test('K3 normalize handles lowercase, spaces, hyphens, newlines, O/I/L and is idempotent', () => {
    const sample = vectors.codes[0];
    const messy = `  ${sample.display.toLowerCase().replace(/0/g, 'o').replace(/1/g, 'i').replace(/ /g, '-')}\n\t`;
    const normalized = normalizeCode(messy);
    expect(normalized).toBe(sample.normalized);
    expect(normalizeCode(normalized)).toBe(normalized);
    expect(formatDisplayCode(normalized)).toBe(sample.display);

    // Explicit O -> 0, I -> 1, L -> 1 mapping check.
    const bodyWithZerosOnes = '011012345';
    const check = computeCheckSymbol(bodyWithZerosOnes);
    expect(normalizeCode(`oil012345${check}`)).toBe(bodyWithZerosOnes + check);
  });

  test('K4 invalid lengths, U, out-of-alphabet chars, and non-ASCII including dotless i are rejected', () => {
    const valid = vectors.codes[0].normalized;
    const badInputs = [
      valid.slice(0, 9),
      valid + 'A',
      'U' + valid.slice(1),
      '!' + valid.slice(1),
      '7K4M9QXD2' + 'ı', // Turkish dotless i (non-ASCII)
      '7K4M9QXD2' + 'É',
      '',
    ];
    for (const bad of badInputs) {
      expect(() => normalizeCode(bad)).toThrow(InvalidVerificationCodeError);
    }
  });

  test('K6 check vector 7K4M9QXD2 gives C and 3H8R2ZVP5 gives B', () => {
    for (const entry of vectors.codes) {
      expect(computeCheckSymbol(entry.body)).toBe(entry.check);
      expect(normalizeCode(entry.display)).toBe(entry.normalized);
    }
  });

  test('H12 certId keccak256 matches golden vectors and differs from sha256', () => {
    for (const entry of vectors.codes) {
      const certId = deriveCertId(entry.normalized);
      expect(certId).toBe(entry.certId);
      const sha = '0x' + sha256Hex(entry.normalized);
      expect(certId).not.toBe(sha);
      if (entry.sha256) {
        expect(sha).toBe(entry.sha256);
      }
    }
  });
});
