import { extname } from 'node:path';
import {
  BadRequestException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import type { Result } from '../../common/interfaces/result.interface.js';
import {
  IngestService,
  SUPPORTED_EXTENSIONS,
} from '../ingest/ingest.service.js';

@Injectable()
export class DocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ingest: IngestService,
  ) {}

  async upload(file: Express.Multer.File | undefined): Promise<Result> {
    if (!file) throw new BadRequestException('File is required');

    // Multer reads the file name as latin1, so a name with other letters needs this fix.
    const name = Buffer.from(file.originalname, 'latin1')
      .toString('utf8')
      .replace(/^.*[\\/]/, '');
    if (!SUPPORTED_EXTENSIONS.includes(extname(name).toLowerCase())) {
      throw new BadRequestException('File type must be .md, .txt or .pdf');
    }

    const chunks = await this.ingest.ingestFile(name, file.buffer);
    return {
      status: HttpStatus.CREATED,
      message: 'Document saved',
      data: { name, chunks },
    };
  }

  async list(): Promise<Result> {
    const documents = await this.prisma.$queryRaw<
      { name: string; chunks: number }[]
    >`
      SELECT source AS name, COUNT(*)::int AS chunks
      FROM chunks
      GROUP BY source
      ORDER BY source
    `;
    return {
      status: HttpStatus.OK,
      message: 'Documents found',
      data: { documents },
    };
  }

  async remove(name: string): Promise<Result> {
    const [deleted] = await this.prisma.$transaction([
      this.prisma.$executeRaw`DELETE FROM chunks WHERE source = ${name}`,
      // Saved answers may use the deleted file.
      this.prisma.$executeRaw`DELETE FROM cached_answers`,
    ]);
    if (!deleted) throw new NotFoundException('Document not found');

    return { status: HttpStatus.OK, message: 'Document deleted' };
  }
}
