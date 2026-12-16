import { extname } from 'node:path';
import {
  BadRequestException,
  HttpStatus,
  Injectable,
  MessageEvent,
  NotFoundException,
} from '@nestjs/common';
import { from, map, merge, mergeMap, Observable } from 'rxjs';
import {
  DOCUMENT_UPLOADED_CHANNEL,
  SUPPORTED_EXTENSIONS,
  type DocumentStatusEvent,
} from '@app/common/constants/documents.js';
import type { Result } from '@app/common/interfaces/result.interface.js';
import { PrismaService } from '@app/infra/prisma/prisma.service.js';
import { DocumentEventsService } from './document-events.service.js';
import { ListDocumentsDto } from './documents.dto.js';

interface DocumentItem {
  name: string;
  status: DocumentStatusEvent['status'];
  error: string | null;
  chunks: number;
}

@Injectable()
export class DocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly documentEvents: DocumentEventsService,
  ) {}

  /** Saves the file and wakes the worker. The worker ingests it, not this request. */
  async upload(files: Express.Multer.File[] | undefined): Promise<Result> {
    if (!files?.length) throw new BadRequestException('File is required');

    // All files are checked first, so one wrong file saves nothing.
    // The same name twice in one upload keeps the last file.
    const documents = new Map<string, Uint8Array<ArrayBuffer>>();
    for (const file of files) {
      // Multer reads the file name as latin1, so a name with other letters needs this fix.
      const name = Buffer.from(file.originalname, 'latin1')
        .toString('utf8')
        .replace(/^.*[\\/]/, '');
      if (!SUPPORTED_EXTENSIONS.includes(extname(name).toLowerCase())) {
        throw new BadRequestException(
          `${name}: file type must be .md, .txt or .pdf`,
        );
      }
      // A copy, because Prisma wants a plain Uint8Array for bytes.
      documents.set(name, new Uint8Array(file.buffer));
    }

    // One time for the whole upload. The list shows the newest upload first, and a file that
    // replaces an old one gets this time too, so it moves to the top.
    const uploadedAt = new Date();

    // One transaction, so the worker is told only after the files are saved.
    await this.prisma.$transaction(
      [...documents].flatMap(([name, content]) => [
        this.prisma.document.upsert({
          where: { name },
          create: { name, content, createdAt: uploadedAt },
          update: {
            content,
            status: 'WAITING',
            error: null,
            createdAt: uploadedAt,
          },
        }),
        this.prisma
          .$queryRaw`SELECT pg_notify(${DOCUMENT_UPLOADED_CHANNEL}, ${name})::text AS sent`,
      ]),
    );

    return {
      status: HttpStatus.ACCEPTED,
      message: 'Documents are waiting to be processed',
      data: {
        documents: [...documents.keys()].map((name) => ({
          name,
          status: 'WAITING',
        })),
      },
    };
  }

  /**
   * One page of files, the newest upload first, with the total so the page knows when to stop loading.
   * Files that only have chunks (from `yarn ingest`) have no upload time, so they come last, by name.
   */
  async list({ page = 1, pageSize = 20 }: ListDocumentsDto): Promise<Result> {
    const offset = (page - 1) * pageSize;

    // Files in the table, and files that only have chunks (from `yarn ingest`), which are ready.
    const [documents, [{ total }]] = await Promise.all([
      this.prisma.$queryRaw<
        (DocumentItem & { size: number | null; uploadedAt: Date | null })[]
      >`
        WITH names AS (
          SELECT name FROM documents
          UNION
          SELECT source FROM chunks
        ),
        counts AS (
          SELECT source, COUNT(*)::int AS chunks FROM chunks GROUP BY source
        )
        SELECT n.name,
               COALESCE(d.status::text, 'READY') AS status,
               d.error,
               COALESCE(c.chunks, 0) AS chunks,
               octet_length(d.content) AS size,
               d.created_at AS "uploadedAt"
        FROM names n
        LEFT JOIN documents d ON d.name = n.name
        LEFT JOIN counts c ON c.source = n.name
        ORDER BY d.created_at DESC NULLS LAST, n.name
        LIMIT ${pageSize} OFFSET ${offset}
      `,
      this.prisma.$queryRaw<{ total: number }[]>`
        SELECT COUNT(*)::int AS total
        FROM (SELECT name FROM documents UNION SELECT source FROM chunks) names
      `,
    ]);

    return {
      status: HttpStatus.OK,
      message: 'Documents found',
      data: { documents, total, page, pageSize },
    };
  }

  async remove(name: string): Promise<Result> {
    const [documents, chunks] = await this.prisma.$transaction([
      this.prisma.document.deleteMany({ where: { name } }),
      this.prisma.$executeRaw`DELETE FROM chunks WHERE source = ${name}`,
      // Saved answers may use the deleted file.
      this.prisma.$executeRaw`DELETE FROM cached_answers`,
    ]);
    if (!documents.count && !chunks) {
      throw new NotFoundException('Document not found');
    }

    return { status: HttpStatus.OK, message: 'Document deleted' };
  }

  /**
   * The events of the SSE route: the current status of every file first, then
   * each change. It listens before it reads, so no change is lost in between.
   */
  events(): Observable<MessageEvent> {
    const current = from(this.findAll()).pipe(
      mergeMap((documents) => documents),
      map(({ name, status, error }) => ({ name, status, error })),
    );
    return merge(this.documentEvents.stream(), current).pipe(
      map((event) => ({ data: event })),
    );
  }

  /** The files in the table, and the files that only have chunks (from `yarn ingest`), which are ready. */
  private async findAll(): Promise<DocumentItem[]> {
    const [documents, counts] = await Promise.all([
      this.prisma.document.findMany({
        select: { name: true, status: true, error: true },
      }),
      this.prisma.$queryRaw<{ name: string; chunks: number }[]>`
        SELECT source AS name, COUNT(*)::int AS chunks
        FROM chunks
        GROUP BY source
      `,
    ]);

    const chunkCounts = new Map(counts.map((c) => [c.name, c.chunks]));
    const items: DocumentItem[] = documents.map((document) => ({
      ...document,
      chunks: chunkCounts.get(document.name) ?? 0,
    }));
    const known = new Set(documents.map((document) => document.name));
    for (const [name, chunks] of chunkCounts) {
      if (!known.has(name)) {
        items.push({ name, status: 'READY', error: null, chunks });
      }
    }
    return items.sort((a, b) => a.name.localeCompare(b.name));
  }
}
