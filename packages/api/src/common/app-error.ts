import { HttpException, HttpStatus } from '@nestjs/common';
import { ApiErrorResponse, ErrorCode } from '@cert-verify/shared';

export class AppError extends HttpException {
  readonly errorCode: ErrorCode;
  readonly certificateId?: string;

  constructor(
    status: HttpStatus,
    errorCode: ErrorCode,
    message: string,
    certificateId?: string,
  ) {
    const body: ApiErrorResponse = { errorCode, message };
    if (certificateId) {
      body.certificateId = certificateId;
    }
    super(body, status);
    this.errorCode = errorCode;
    this.certificateId = certificateId;
  }
}
