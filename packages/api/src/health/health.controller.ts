import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import { Response } from 'express';
import { LedgerGateway } from '../ledger/ledger.gateway';
import { PrismaService } from '../prisma/prisma.service';

@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: LedgerGateway,
  ) {}

  @Get()
  async health(@Res({ passthrough: true }) res: Response) {
    let dbOk = false;
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      dbOk = true;
    } catch {
      dbOk = false;
    }

    const ledger = await this.gateway.checkHealth();
    const ok = dbOk && ledger.ok;
    res.status(ok ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE);

    return {
      ok,
      dbOk,
      chainId: ledger.chainId,
      actualChainId: ledger.actualChainId,
      contractAddress: ledger.contractAddress,
      contractCodePresent: ledger.contractCodePresent,
      issuerRoleOk: ledger.issuerRoleOk,
      ...(ledger.error ? { error: ledger.error } : {}),
    };
  }
}
