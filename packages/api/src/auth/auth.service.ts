import { HttpStatus, Injectable } from '@nestjs/common';
import { ErrorCode } from '@cert-verify/shared';
import * as bcrypt from 'bcryptjs';
import * as jwt from 'jsonwebtoken';
import { AppError } from '../common/app-error';
import { AppConfig } from '../config/config';
import { PrismaService } from '../prisma/prisma.service';

export interface AuthTokenPayload {
  sub: string;
  email: string;
  role: string;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfig,
  ) {}

  async login(email: string, password: string): Promise<{ token: string }> {
    const normalizedEmail = (email || '').trim().toLowerCase();
    const user = await this.prisma.user.findUnique({ where: { email: normalizedEmail } });
    if (!user || !user.isActive) {
      throw new AppError(HttpStatus.UNAUTHORIZED, ErrorCode.UNAUTHENTICATED, 'Invalid credentials');
    }
    const valid = await bcrypt.compare(password || '', user.passwordHash);
    if (!valid) {
      throw new AppError(HttpStatus.UNAUTHORIZED, ErrorCode.UNAUTHENTICATED, 'Invalid credentials');
    }
    const payload: AuthTokenPayload = {
      sub: user.id,
      email: user.email,
      role: user.role,
    };
    const token = jwt.sign(payload, this.config.jwtSecret, { expiresIn: '12h' });
    return { token };
  }

  verifyToken(token: string): AuthTokenPayload {
    try {
      return jwt.verify(token, this.config.jwtSecret) as AuthTokenPayload;
    } catch {
      throw new AppError(HttpStatus.UNAUTHORIZED, ErrorCode.UNAUTHENTICATED, 'Invalid or expired token');
    }
  }
}
