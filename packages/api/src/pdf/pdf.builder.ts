// Deterministic A4 certificate PDF builder using Latin WinAnsi fonts and QR code.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { HttpStatus, Injectable } from '@nestjs/common';
import { CertificateFields, ErrorCode } from '@cert-verify/shared';
import { PDFDocument, PDFFont, rgb, StandardFonts } from 'pdf-lib';
import * as QRCode from 'qrcode';
import { AppError } from '../common/app-error';

export interface PdfBuildOptions {
  fixedDate: Date;
}

@Injectable()
export class PdfBuilder {
  async build(
    fields: CertificateFields,
    displayCode: string,
    verifyUrl: string,
    opts: PdfBuildOptions,
  ): Promise<Buffer> {
    const doc = await PDFDocument.create();
    doc.setCreationDate(opts.fixedDate);
    doc.setModificationDate(opts.fixedDate);
    doc.setTitle(`Academic Certificate - ${fields.studentId}`);
    doc.setProducer('University of Gondar Certificate Registry');

    const sans = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    const mono = await doc.embedFont(StandardFonts.CourierBold);

    // Pre-check WinAnsi encodability across all printed values before rendering.
    this.assertWinAnsiEncodable(sans, [
      ['studentId', fields.studentId],
      ['graduateName', fields.graduateName],
      ['degreeTitle', fields.degreeTitle],
      ['department', fields.department],
      ['classification', fields.classification],
      ['graduationDate', fields.graduationDate],
    ]);

    const page = doc.addPage([595.28, 841.89]);
    const { width, height } = page.getSize();
    const dark = rgb(0.07, 0.07, 0.07);
    const muted = rgb(0.45, 0.45, 0.45);
    const border = rgb(0.85, 0.85, 0.85);

    page.drawRectangle({
      x: 36,
      y: 36,
      width: width - 72,
      height: height - 72,
      borderColor: border,
      borderWidth: 1.5,
    });

    const header = 'UNIVERSITY OF GONDAR';
    const headerW = bold.widthOfTextAtSize(header, 22);
    page.drawText(header, { x: (width - headerW) / 2, y: height - 100, size: 22, font: bold, color: dark });

    const sub = 'OFFICE OF THE REGISTRAR - ACADEMIC CERTIFICATE';
    const subW = sans.widthOfTextAtSize(sub, 11);
    page.drawText(sub, { x: (width - subW) / 2, y: height - 125, size: 11, font: sans, color: muted });

    page.drawLine({
      start: { x: 72, y: height - 145 },
      end: { x: width - 72, y: height - 145 },
      thickness: 1,
      color: border,
    });

    const intro = 'This is to certify that';
    const introW = sans.widthOfTextAtSize(intro, 12);
    page.drawText(intro, { x: (width - introW) / 2, y: height - 190, size: 12, font: sans, color: muted });

    const nameW = bold.widthOfTextAtSize(fields.graduateName, 24);
    page.drawText(fields.graduateName, {
      x: Math.max(60, (width - nameW) / 2),
      y: height - 230,
      size: 24,
      font: bold,
      color: dark,
    });

    const rows: Array<[string, string]> = [
      ['Student ID', fields.studentId],
      ['Degree Awarded', fields.degreeTitle],
      ['Department', fields.department],
      ['Classification', fields.classification],
      ['Graduation Date', fields.graduationDate],
    ];

    let y = height - 300;
    for (const [label, value] of rows) {
      page.drawText(label.toUpperCase(), { x: 76, y, size: 9, font: bold, color: muted });
      page.drawText(value, { x: 210, y, size: 12, font: sans, color: dark, maxWidth: width - 280 });
      y -= 36;
    }

    // Optional seal or signature assets if present in packages/api/assets/.
    const assetsDir = path.resolve(__dirname, '../../assets');
    const sealPath = path.join(assetsDir, 'seal.png');
    if (fs.existsSync(sealPath)) {
      const sealImg = await doc.embedPng(fs.readFileSync(sealPath));
      page.drawImage(sealImg, { x: 76, y: 200, width: 80, height: 80 });
    }

    const qrPng = await QRCode.toBuffer(verifyUrl, {
      type: 'png',
      width: 180,
      margin: 1,
      errorCorrectionLevel: 'M',
    });
    const qrImg = await doc.embedPng(qrPng);
    page.drawImage(qrImg, { x: width - 190, y: 110, width: 120, height: 120 });

    page.drawRectangle({
      x: 76,
      y: 125,
      width: 260,
      height: 54,
      borderColor: border,
      borderWidth: 1,
      color: rgb(0.97, 0.97, 0.96),
    });
    page.drawText('VERIFICATION CODE', { x: 88, y: 162, size: 8, font: bold, color: muted });
    page.drawText(displayCode, { x: 88, y: 138, size: 16, font: mono, color: dark });

    page.drawText('Scan the QR code or enter the code above to check live authenticity and revocation.', {
      x: 76,
      y: 90,
      size: 8,
      font: sans,
      color: muted,
    });

    page.drawText(`Verify online: ${verifyUrl}`, {
      x: 76,
      y: 74,
      size: 8,
      font: sans,
      color: muted,
    });

    const saved = await doc.save();
    return Buffer.from(saved);
  }

  private assertWinAnsiEncodable(font: PDFFont, entries: Array<[string, string]>): void {
    for (const [field, value] of entries) {
      try {
        font.encodeText(value);
      } catch {
        throw new AppError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.UNSUPPORTED_CHARACTERS,
          `Field ${field} contains characters unsupported by MVP PDF font`,
        );
      }
    }
  }
}
