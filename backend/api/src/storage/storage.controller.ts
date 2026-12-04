import { Controller, Get, HttpStatus, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { Public } from '../auth/auth.decorators';
import { ApiError } from '../common/api-exception.filter';
import { ZodPipe } from '../common/zod';
import { safeFilename, StorageService } from './storage.service';

const DownloadQuery = z
  .object({
    key: z.string().min(1).max(300),
    filename: z.string().min(1).max(200),
    expires: z.string().regex(/^\d{10,16}$/),
    sig: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .strict();

/**
 * Serves files stored in PostgreSQL through signed, expiring links created by
 * StorageService.downloadUrl. No session is needed: the signature is the
 * permission, so a link only works for the file, name and time it was made for.
 */
@Controller('storage')
export class StorageController {
  constructor(private readonly storage: StorageService) {}

  @Public()
  @Get('download')
  async download(@Query(new ZodPipe(DownloadQuery)) q: z.infer<typeof DownloadQuery>, @Res() res: Response) {
    const file = await this.storage.readSigned(q);
    if (!file) throw new ApiError(HttpStatus.FORBIDDEN, 'FORBIDDEN', 'This download link is invalid or has expired');
    const name = safeFilename(q.filename);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(Buffer.from(file.data));
  }
}
