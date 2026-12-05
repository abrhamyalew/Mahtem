import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { CertStatus } from '@prisma/client';
import { Response } from 'express';
import * as QRCode from 'qrcode';
import { AuthenticatedRequest, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { IssueCertificateDto, RevokeCertificateDto } from './dto';
import { IssuanceService } from './issuance.service';

@Controller('certificates')
@UseGuards(JwtAuthGuard)
export class CertificatesController {
  constructor(private readonly issuance: IssuanceService) {}

  @Post()
  async issue(
    @Body() dto: IssueCertificateDto,
    @Req() req: AuthenticatedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const outcome = await this.issuance.issue(dto, req.user!.sub);
    res.status(outcome.httpStatus);
    return outcome.body;
  }

  @Get()
  async list(@Query('status') status?: CertStatus) {
    return this.issuance.list(status);
  }

  @Post(':id/revoke')
  @HttpCode(HttpStatus.OK)
  async revoke(@Param('id') id: string, @Body() dto: RevokeCertificateDto) {
    return this.issuance.revoke(id, dto.reasonCode);
  }

  @Post(':id/reissue')
  async reissue(
    @Param('id') id: string,
    @Body() dto: IssueCertificateDto,
    @Req() req: AuthenticatedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const outcome = await this.issuance.reissue(id, dto, req.user!.sub);
    res.status(outcome.httpStatus);
    return outcome.body;
  }

  @Post(':id/retry-anchor')
  @HttpCode(HttpStatus.OK)
  async retryAnchor(@Param('id') id: string) {
    return this.issuance.retryAnchor(id);
  }

  @Get(':id/pdf')
  async downloadPdf(@Param('id') id: string, @Res() res: Response): Promise<void> {
    const { bytes, filename } = await this.issuance.getPdfForDownload(id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', String(bytes.length));
    res.send(bytes);
  }

  @Get(':id/qr')
  async downloadQr(@Param('id') id: string, @Res() res: Response): Promise<void> {
    const verifyUrl = await this.issuance.getVerificationUrlForQr(id);
    const svg = await QRCode.toString(verifyUrl, {
      type: 'svg',
      margin: 1,
      width: 200,
      color: { dark: '#111111', light: '#FFFFFF' },
    });
    res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
    res.send(svg);
  }
}
