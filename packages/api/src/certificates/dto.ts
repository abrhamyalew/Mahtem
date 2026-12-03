import { RevokeReasonCode } from '@cert-verify/shared';
import { IsEnum, IsString } from 'class-validator';

export class IssueCertificateDto {
  @IsString()
  studentId!: string;

  @IsString()
  graduateName!: string;

  @IsString()
  degreeTitle!: string;

  @IsString()
  department!: string;

  @IsString()
  classification!: string;

  @IsString()
  graduationDate!: string;
}

export class RevokeCertificateDto {
  @IsEnum(RevokeReasonCode)
  reasonCode!: RevokeReasonCode;
}
