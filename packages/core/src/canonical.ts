// Pure field normalization, date validation, and deterministic canonical JSON serialization.
import { CertificateFields } from '@cert-verify/shared';

const MAX_FIELD_LENGTH = 200;
const CONTROL_OR_INVISIBLE = /[\u0000-\u001F\u007F\u200B-\u200D\u2060\uFEFF]/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export class CanonicalValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CanonicalValidationError';
  }
}

export function normalizeText(value: unknown, fieldName = 'field'): string {
  if (typeof value !== 'string') {
    throw new CanonicalValidationError(`${fieldName} must be a string`);
  }
  if (CONTROL_OR_INVISIBLE.test(value)) {
    throw new CanonicalValidationError(`${fieldName} contains forbidden control or invisible characters`);
  }
  const normalized = value.normalize('NFC').replace(/\s+/g, ' ').trim();
  if (normalized.length === 0) {
    throw new CanonicalValidationError(`${fieldName} must not be empty`);
  }
  if (normalized.length > MAX_FIELD_LENGTH) {
    throw new CanonicalValidationError(`${fieldName} exceeds ${MAX_FIELD_LENGTH} characters`);
  }
  return normalized;
}

export function validateGraduationDate(value: unknown): string {
  if (typeof value !== 'string' || !DATE_PATTERN.test(value)) {
    throw new CanonicalValidationError('graduationDate must match YYYY-MM-DD');
  }
  const [yearStr, monthStr, dayStr] = value.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);

  if (month < 1 || month > 12 || day < 1 || day > 31) {
    throw new CanonicalValidationError('graduationDate has out-of-range month or day');
  }

  // Validate calendar existence purely in UTC so local timezone never shifts dates.
  const utc = new Date(Date.UTC(year, month - 1, day));
  if (
    utc.getUTCFullYear() !== year ||
    utc.getUTCMonth() !== month - 1 ||
    utc.getUTCDate() !== day
  ) {
    throw new CanonicalValidationError(`graduationDate is not a real calendar date: ${value}`);
  }
  return value;
}

export function canonicalizeFields(fields: CertificateFields): CertificateFields {
  if (!fields || typeof fields !== 'object') {
    throw new CanonicalValidationError('Certificate fields must be an object');
  }
  return {
    studentId: normalizeText(fields.studentId, 'studentId'),
    graduateName: normalizeText(fields.graduateName, 'graduateName'),
    degreeTitle: normalizeText(fields.degreeTitle, 'degreeTitle'),
    department: normalizeText(fields.department, 'department'),
    classification: normalizeText(fields.classification, 'classification'),
    graduationDate: validateGraduationDate(fields.graduationDate),
  };
}

export function buildCanonicalJson(fields: CertificateFields, schemaVersion = 1): string {
  if (!Number.isInteger(schemaVersion) || schemaVersion < 1) {
    throw new CanonicalValidationError('schemaVersion must be a positive integer');
  }
  const c = canonicalizeFields(fields);
  return (
    `{"v":${schemaVersion}` +
    `,"studentId":${JSON.stringify(c.studentId)}` +
    `,"graduateName":${JSON.stringify(c.graduateName)}` +
    `,"degreeTitle":${JSON.stringify(c.degreeTitle)}` +
    `,"department":${JSON.stringify(c.department)}` +
    `,"classification":${JSON.stringify(c.classification)}` +
    `,"graduationDate":${JSON.stringify(c.graduationDate)}}`
  );
}
