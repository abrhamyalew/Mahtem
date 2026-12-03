import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ErrorCode } from '@cert-verify/shared';
import { VerifyMethod } from '@prisma/client';
import { AppError } from '../common/app-error';
import { AppConfig } from '../config/config';
import { VerificationService } from './verification.service';

@Controller('verify')
export class VerificationController {
  constructor(
    private readonly verification: VerificationService,
    private readonly config: AppConfig,
  ) {}

  @Get('code/:code')
  async verifyByCode(@Param('code') code: string, @Query('source') source?: string) {
    const method = source === 'link' ? VerifyMethod.LINK : VerifyMethod.CODE;
    return this.verification.verifyCode(code, method);
  }

  @Post('pdf')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(FileInterceptor('file'))
  async verifyByPdf(@UploadedFile() file?: Express.Multer.File) {
    if (!file) {
      throw new AppError(HttpStatus.BAD_REQUEST, ErrorCode.VALIDATION_ERROR, 'Missing multipart file field');
    }
    if (file.mimetype !== 'application/pdf') {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Uploaded file must have MIME type application/pdf',
      );
    }
    if (!file.buffer || file.buffer.length === 0) {
      throw new AppError(HttpStatus.BAD_REQUEST, ErrorCode.VALIDATION_ERROR, 'Uploaded PDF is empty');
    }
    if (file.buffer.length > this.config.maxPdfBytes) {
      throw new AppError(
        HttpStatus.PAYLOAD_TOO_LARGE,
        ErrorCode.PAYLOAD_TOO_LARGE,
        `Uploaded PDF exceeds max limit of ${this.config.maxPdfBytes} bytes`,
      );
    }
    return this.verification.verifyPdf(file.buffer);
  }
}
