// Atomic filesystem storage and byte-exact reading of generated certificate PDFs.
import * as fs from 'node:fs';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import { Injectable } from '@nestjs/common';
import { computePdfHash } from '@cert-verify/core';
import { AppConfig } from '../config/config';

export interface StoredPdf {
  pdfPath: string;
  pdfHash: string;
  bytes: Buffer;
}

@Injectable()
export class PdfStorage {
  constructor(private readonly config: AppConfig) {}

  async writeAtomicAndHash(certificateId: string, bytes: Buffer): Promise<StoredPdf> {
    await fsp.mkdir(this.config.pdfDir, { recursive: true });
    const finalPath = path.join(this.config.pdfDir, `${certificateId}.pdf`);
    const tempPath = path.join(this.config.pdfDir, `${certificateId}.${Date.now()}.tmp`);

    const fh = await fsp.open(tempPath, 'w');
    try {
      await fh.writeFile(bytes);
      await fh.sync();
    } catch (err) {
      await fh.close().catch(() => undefined);
      await fsp.unlink(tempPath).catch(() => undefined);
      throw err;
    }
    await fh.close();

    await fsp.rename(tempPath, finalPath);
    const readBack = await fsp.readFile(finalPath);
    const pdfHash = computePdfHash(readBack);
    return { pdfPath: finalPath, pdfHash, bytes: readBack };
  }

  async deleteIfExists(pdfPath: string): Promise<void> {
    await fsp.unlink(pdfPath).catch(() => undefined);
  }

  async readBytes(pdfPath: string): Promise<Buffer> {
    return fsp.readFile(pdfPath);
  }

  createReadStream(pdfPath: string): fs.ReadStream {
    return fs.createReadStream(pdfPath);
  }
}
