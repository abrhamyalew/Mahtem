export class LedgerUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LedgerUnavailableError';
  }
}

export class LedgerMisconfiguredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LedgerMisconfiguredError';
  }
}

export class ChainRevertError extends Error {
  readonly reason: string;

  constructor(reason: string, message?: string) {
    super(message || `Chain transaction reverted: ${reason}`);
    this.name = 'ChainRevertError';
    this.reason = reason;
  }
}

export class InsufficientFundsError extends Error {
  constructor(message = 'Issuer wallet has insufficient funds for gas') {
    super(message);
    this.name = 'InsufficientFundsError';
  }
}
