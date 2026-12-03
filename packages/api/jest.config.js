/** @type {import('jest').Config} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/test'],
  moduleNameMapper: {
    '^@cert-verify/shared$': '<rootDir>/../shared/src/index.ts',
    '^@cert-verify/core$': '<rootDir>/../core/src/index.ts',
  },
  testTimeout: 60000,
};
