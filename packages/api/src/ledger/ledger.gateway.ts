// Single gateway for all JSON-RPC and CertificateRegistry smart contract calls.
import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { RevokeReasonCode } from '@cert-verify/shared';
import {
  Contract,
  encodeBytes32String,
  FetchRequest,
  Interface,
  JsonRpcProvider,
  Network,
  TransactionReceipt,
  TransactionResponse,
  Wallet,
} from 'ethers';
import { AppConfig } from '../config/config';
import { CERTIFICATE_REGISTRY_ABI } from './certificate-registry.abi';
import {
  ChainRevertError,
  InsufficientFundsError,
  LedgerMisconfiguredError,
  LedgerUnavailableError,
} from './ledger.errors';
import { NonceQueue } from './nonce-queue';

export interface OnChainCredential {
  dataHash: string;
  pdfHash: string;
  issuer: string;
  issuedAt: number;
  revokedAt: number;
  isRevoked: boolean;
  latestBlock?: number | null;
}

export interface PendingTxHandle {
  txHash: string;
  wait(confirmations?: number, timeoutMs?: number): Promise<TransactionReceipt | null>;
}

export interface LedgerHealthStatus {
  ok: boolean;
  chainId: number;
  actualChainId?: number;
  contractAddress: string;
  contractCodePresent: boolean;
  issuerRoleOk: boolean;
  balanceWei?: string;
  error?: string;
}

@Injectable()
export class LedgerGateway implements OnModuleDestroy {
  private readonly logger = new Logger(LedgerGateway.name);
  private readonly provider: JsonRpcProvider;
  private readonly wallet: Wallet;
  private readonly contract: Contract;
  private readonly iface: Interface;
  private readonly queue = new NonceQueue();

  constructor(private readonly config: AppConfig) {
    const req = new FetchRequest(config.rpcUrl);
    req.timeout = 10000;
    const net = Network.from(config.chainId);
    this.provider = new JsonRpcProvider(req, net, {
      staticNetwork: net,
      cacheTimeout: -1,
    });
    this.wallet = new Wallet(config.issuerPrivateKey, this.provider);
    this.iface = new Interface(CERTIFICATE_REGISTRY_ABI);
    this.contract = new Contract(config.contractAddress, CERTIFICATE_REGISTRY_ABI, this.wallet);
  }

  onModuleDestroy(): void {
    this.provider.destroy();
  }

  get walletAddress(): string {
    return this.wallet.address;
  }

  async anchor(certId: string, dataHash: string, pdfHash: string): Promise<PendingTxHandle> {
    return this.queue.enqueue(async () => {
      try {
        await this.assertNetworkAndContract();
        const nonce = await this.provider.getTransactionCount(this.wallet.address, 'pending');
        const tx: TransactionResponse = await this.contract.issueCertificate(
          certId,
          dataHash,
          pdfHash,
          { nonce },
        );
        return this.wrapTx(tx);
      } catch (err) {
        throw this.mapError(err);
      }
    });
  }

  async revoke(certId: string, reasonCode: RevokeReasonCode): Promise<PendingTxHandle> {
    return this.queue.enqueue(async () => {
      try {
        await this.assertNetworkAndContract();
        const nonce = await this.provider.getTransactionCount(this.wallet.address, 'pending');
        const reasonBytes = encodeBytes32String(reasonCode);
        const tx: TransactionResponse = await this.contract.revokeCertificate(
          certId,
          reasonBytes,
          { nonce },
        );
        return this.wrapTx(tx);
      } catch (err) {
        throw this.mapError(err);
      }
    });
  }

  async get(certId: string): Promise<OnChainCredential | null> {
    return this.withReadRetry(async () => {
      const [, callOutcome, latestBlock] = await Promise.all([
        this.assertNetworkAndContract(),
        this.contract.getCertificate(certId).then(
          (res) => ({ ok: true as const, res }),
          (err: unknown) => ({ ok: false as const, err }),
        ),
        this.provider.getBlockNumber().catch(() => null),
      ]);
      if (!callOutcome.ok) {
        throw callOutcome.err;
      }
      const res = callOutcome.res;
      const issuedAt = Number(res.issuedAt);
      if (issuedAt === 0) {
        return null;
      }
      return {
        dataHash: String(res.dataHash).toLowerCase(),
        pdfHash: String(res.pdfHash).toLowerCase(),
        issuer: String(res.issuer),
        issuedAt,
        revokedAt: Number(res.revokedAt),
        isRevoked: Boolean(res.isRevoked),
        latestBlock,
      };
    });
  }

  async getTransaction(txHash: string): Promise<TransactionResponse | null> {
    return this.withReadRetry(async () => {
      return this.provider.getTransaction(txHash);
    });
  }

  async getTransactionReceipt(txHash: string): Promise<TransactionReceipt | null> {
    return this.withReadRetry(async () => {
      return this.provider.getTransactionReceipt(txHash);
    });
  }

  async checkHealth(): Promise<LedgerHealthStatus> {
    try {
      const actualChainId = await this.fetchLiveChainId();
      if (actualChainId !== this.config.chainId) {
        return {
          ok: false,
          chainId: this.config.chainId,
          actualChainId,
          contractAddress: this.config.contractAddress,
          contractCodePresent: false,
          issuerRoleOk: false,
          error: `Chain ID mismatch: expected ${this.config.chainId}, got ${actualChainId}`,
        };
      }

      const code = await this.provider.getCode(this.config.contractAddress);
      const contractCodePresent = code !== '0x';
      if (!contractCodePresent) {
        return {
          ok: false,
          chainId: this.config.chainId,
          actualChainId,
          contractAddress: this.config.contractAddress,
          contractCodePresent: false,
          issuerRoleOk: false,
          error: `No contract bytecode at ${this.config.contractAddress}`,
        };
      }

      const issuerRole = await this.contract.ISSUER_ROLE();
      const issuerRoleOk = Boolean(await this.contract.hasRole(issuerRole, this.wallet.address));
      const balance = await this.provider.getBalance(this.wallet.address);
      if (balance < this.config.minBalanceWei) {
        this.logger.warn(
          `Issuer wallet ${this.wallet.address} balance (${balance.toString()} wei) is below MIN_BALANCE_WEI (${this.config.minBalanceWei.toString()})`,
        );
      }

      return {
        ok: issuerRoleOk,
        chainId: this.config.chainId,
        actualChainId,
        contractAddress: this.config.contractAddress,
        contractCodePresent,
        issuerRoleOk,
        balanceWei: balance.toString(),
        ...(issuerRoleOk ? {} : { error: `Wallet ${this.wallet.address} lacks ISSUER_ROLE` }),
      };
    } catch (err) {
      const mapped = this.mapError(err);
      return {
        ok: false,
        chainId: this.config.chainId,
        contractAddress: this.config.contractAddress,
        contractCodePresent: false,
        issuerRoleOk: false,
        error: mapped.message,
      };
    }
  }

  async assertStartupReady(): Promise<void> {
    const status = await this.checkHealth();
    if (!status.ok) {
      if (status.error?.includes('Chain ID mismatch') || !status.contractCodePresent || !status.issuerRoleOk) {
        throw new LedgerMisconfiguredError(status.error || 'Ledger misconfigured at startup');
      }
      throw new LedgerUnavailableError(status.error || 'Ledger unavailable at startup');
    }
  }

  private wrapTx(tx: TransactionResponse): PendingTxHandle {
    return {
      txHash: tx.hash,
      wait: async (confirmations = this.config.confirmations, timeoutMs = 90000) => {
        try {
          const receipt = await this.provider.waitForTransaction(tx.hash, confirmations, timeoutMs);
          if (!receipt) {
            return null;
          }
          if (receipt.status === 0) {
            throw new ChainRevertError('TX_REVERTED', `Transaction ${tx.hash} reverted on chain`);
          }
          return receipt;
        } catch (err) {
          const mapped = this.mapError(err);
          if (mapped instanceof LedgerUnavailableError && /timeout/i.test(mapped.message)) {
            return null;
          }
          throw mapped;
        }
      },
    };
  }

  private async fetchLiveChainId(): Promise<number> {
    const hexChainId = (await this.provider.send('eth_chainId', [])) as string;
    return Number(BigInt(hexChainId));
  }

  private async assertNetworkAndContract(): Promise<void> {
    const [actualChainId, code] = await Promise.all([
      this.fetchLiveChainId(),
      this.provider.getCode(this.config.contractAddress),
    ]);
    if (actualChainId !== this.config.chainId) {
      throw new LedgerMisconfiguredError(
        `Configured CHAIN_ID ${this.config.chainId} does not match RPC chainId ${actualChainId}`,
      );
    }
    if (code === '0x') {
      throw new LedgerMisconfiguredError(`No contract deployed at ${this.config.contractAddress}`);
    }
  }

  private async withReadRetry<T>(fn: () => Promise<T>): Promise<T> {
    const delays = [150, 300];
    let lastErr: unknown;
    for (let attempt = 0; attempt <= delays.length; attempt++) {
      try {
        return await fn();
      } catch (err) {
        const mapped = this.mapError(err);
        lastErr = mapped;
        if (!(mapped instanceof LedgerUnavailableError) || attempt === delays.length) {
          throw mapped;
        }
        await new Promise((r) => setTimeout(r, delays[attempt]));
      }
    }
    throw lastErr;
  }

  mapError(err: unknown): Error {
    if (
      err instanceof LedgerUnavailableError ||
      err instanceof LedgerMisconfiguredError ||
      err instanceof ChainRevertError ||
      err instanceof InsufficientFundsError
    ) {
      return err;
    }

    const e = err as {
      code?: string;
      message?: string;
      data?: string;
      info?: { error?: { data?: string; message?: string }; responseStatus?: string };
      cause?: { code?: string };
    };

    const code = e?.code || e?.cause?.code || '';
    const msg = e?.message || '';

    if (code === 'INSUFFICIENT_FUNDS' || /insufficient funds|doesn't have enough funds/i.test(msg)) {
      return new InsufficientFundsError(msg || 'Issuer wallet has insufficient funds');
    }

    if (code === 'CALL_EXCEPTION') {
      const data = e?.data || e?.info?.error?.data;
      if (data && typeof data === 'string' && data.startsWith('0x')) {
        try {
          const parsed = this.iface.parseError(data);
          if (parsed) {
            return new ChainRevertError(parsed.name, `Contract reverted with ${parsed.name}`);
          }
        } catch {
          // Fall through to generic revert reason if ABI decode fails.
        }
      }
      return new ChainRevertError('CALL_EXCEPTION', msg || 'Contract call reverted');
    }

    if (code === 'BAD_DATA' || code === 'UNCONFIGURED_NAME') {
      return new LedgerMisconfiguredError(msg || 'Contract ABI or address mismatch');
    }

    if (
      code === 'NETWORK_ERROR' ||
      code === 'TIMEOUT' ||
      code === 'SERVER_ERROR' ||
      code === 'ECONNREFUSED' ||
      code === 'ETIMEDOUT' ||
      code === 'ECONNRESET' ||
      /ECONNREFUSED|timeout|rate limit|429|502|503|504|network/i.test(msg)
    ) {
      return new LedgerUnavailableError(msg || 'Blockchain RPC unavailable');
    }

    return new LedgerUnavailableError(msg || 'Unexpected blockchain RPC error');
  }
}
