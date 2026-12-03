import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { ApiErrorResponse, ErrorCode } from '@cert-verify/shared';
import { Response } from 'express';
import { AppError } from './app-error';
import {
  LedgerMisconfiguredError,
  LedgerUnavailableError,
  InsufficientFundsError,
} from '../ledger/ledger.errors';

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();

    if (exception instanceof AppError) {
      res.status(exception.getStatus()).json(exception.getResponse());
      return;
    }

    if (exception instanceof LedgerUnavailableError) {
      this.send(res, HttpStatus.BAD_GATEWAY, ErrorCode.LEDGER_UNAVAILABLE, exception.message);
      return;
    }

    if (exception instanceof LedgerMisconfiguredError) {
      this.send(
        res,
        HttpStatus.INTERNAL_SERVER_ERROR,
        ErrorCode.LEDGER_MISCONFIGURED,
        exception.message,
      );
      return;
    }

    if (exception instanceof InsufficientFundsError) {
      this.send(
        res,
        HttpStatus.SERVICE_UNAVAILABLE,
        ErrorCode.INSUFFICIENT_FUNDS,
        exception.message,
      );
      return;
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      if (status === HttpStatus.PAYLOAD_TOO_LARGE) {
        this.send(res, status, ErrorCode.PAYLOAD_TOO_LARGE, 'Uploaded file exceeds size limit');
        return;
      }
      if (status === HttpStatus.UNAUTHORIZED) {
        this.send(res, status, ErrorCode.UNAUTHENTICATED, 'Authentication required');
        return;
      }
      if (status === HttpStatus.FORBIDDEN) {
        this.send(res, status, ErrorCode.FORBIDDEN, 'Access forbidden');
        return;
      }
      const raw = exception.getResponse();
      const msg =
        typeof raw === 'string'
          ? raw
          : Array.isArray((raw as { message?: unknown }).message)
            ? ((raw as { message: string[] }).message).join('; ')
            : (raw as { message?: string }).message || exception.message;
      const code =
        status === HttpStatus.NOT_FOUND ? ErrorCode.NOT_FOUND : ErrorCode.VALIDATION_ERROR;
      this.send(res, status, code, msg);
      return;
    }

    // Handle Multer file-size error surfaced outside Nest PayloadTooLargeException.
    const errObj = exception as { code?: string; message?: string };
    if (errObj?.code === 'LIMIT_FILE_SIZE') {
      this.send(
        res,
        HttpStatus.PAYLOAD_TOO_LARGE,
        ErrorCode.PAYLOAD_TOO_LARGE,
        'Uploaded file exceeds size limit',
      );
      return;
    }

    this.send(
      res,
      HttpStatus.INTERNAL_SERVER_ERROR,
      ErrorCode.VALIDATION_ERROR,
      errObj?.message || 'Internal server error',
    );
  }

  private send(
    res: Response,
    status: number,
    errorCode: ErrorCode,
    message: string,
    certificateId?: string,
  ): void {
    const payload: ApiErrorResponse = { errorCode, message };
    if (certificateId) payload.certificateId = certificateId;
    res.status(status).json(payload);
  }
}
