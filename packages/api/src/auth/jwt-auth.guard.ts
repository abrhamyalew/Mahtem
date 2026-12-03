import { CanActivate, ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { ErrorCode } from '@cert-verify/shared';
import { Request } from 'express';
import { AppError } from '../common/app-error';
import { AuthService, AuthTokenPayload } from './auth.service';

export interface AuthenticatedRequest extends Request {
  user?: AuthTokenPayload;
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(private readonly authService: AuthService) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      throw new AppError(HttpStatus.UNAUTHORIZED, ErrorCode.UNAUTHENTICATED, 'Missing Bearer token');
    }
    const token = header.slice('Bearer '.length).trim();
    const user = this.authService.verifyToken(token);
    if (user.role !== 'REGISTRAR') {
      throw new AppError(HttpStatus.FORBIDDEN, ErrorCode.FORBIDDEN, 'Registrar role required');
    }
    req.user = user;
    return true;
  }
}
