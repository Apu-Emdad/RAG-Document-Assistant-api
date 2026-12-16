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
  type DOCUMENT_SORT_COLUMNS,
  type DocumentStatusEvent,
} from '@app/common/constants/documents.js';
import type { Result } from '@app/common/interfaces/result.interface.js';
import { Prisma } from '@app/infra/generated/prisma/client.js';
import { PrismaService } from '@app/infra/prisma/prisma.service.js';
import { DocumentEventsService } from './document-events.service.js';
import { ListDocumentsDto } from './documents.dto.js';

interface DocumentItem {
  name: string;
  status: DocumentStatusEvent['status'];
  error: string | null;
  chunks: number;
}

/** A row of the list query. `total` is the number of files that match, on every row. */
interface DocumentRow extends DocumentItem {
  type: string;
  size: number | null;
  uploadedAt: Date | null;
  ingestedAt: Date | null;
  processingMs: number | null;
  total: number;
}

/** The SQL of each sort column. Only these fixed pieces are ever put in the ORDER BY, never the request text. */
const SORT_SQL: Record<(typeof DOCUMENT_SORT_COLUMNS)[number], Prisma.Sql> = {
  name: Prisma.sql`lower(name)`,
  type: Prisma.sql`type`,
  size: Prisma.sql`size`,
  uploadedAt: Prisma.sql`"uploadedAt"`,
  ingestedAt: Prisma.sql`"ingestedAt"`,
  status: Prisma.sql`status`,
  chunks: Prisma.sql`chunks`,
};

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
            processingMs: null,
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
   * One page of files, with the total so the page knows when to stop loading.
   * It can be filtered (name, type, status) and sorted by a column. The default (no `sortBy`) is the last ingested first, then the last uploaded, then the name.
   * With a `sortBy` the files are sorted by that column only, and the name breaks a tie.
   * An empty value counts as the biggest, so a file that is not ready yet (no ingest time) comes first when the newest is first.
   */
  async list({
    page = 1,
    pageSize = 20,
    search,
    type,
    status,
    sortBy,
    order = 'desc',
  }: ListDocumentsDto): Promise<Result> {
    const offset = (page - 1) * pageSize;

    // "!" is the escape character, so a search for "50%" or "a_b" matches those characters only.
    const filters = [
      search
        ? Prisma.sql`name ILIKE ${`%${search.replace(/[!%_]/g, '!$&')}%`} ESCAPE '!'`
        : undefined,
      type ? Prisma.sql`type = ${type}` : undefined,
      status ? Prisma.sql`status = ${status}` : undefined,
    ].filter((filter) => filter !== undefined);
    const where = filters.length
      ? Prisma.sql`WHERE ${Prisma.join(filters, ' AND ')}`
      : Prisma.empty;
    // Without a column, the files come last ingested first, then last uploaded first, then by name.
    // With a column, they are sorted by that column only. The name makes the order the same on every page.
    const direction = order === 'asc' ? Prisma.sql`ASC` : Prisma.sql`DESC`;
    const orderBy = sortBy
      ? Prisma.sql`${SORT_SQL[sortBy]} ${direction}, name`
      : Prisma.sql`"ingestedAt" DESC, "uploadedAt" DESC, name`;

    // Files in the table, and files that only have chunks (from `yarn ingest`), which are ready.
    // The ingest time is the last update of a ready file, because the worker updates it when the file becomes ready.
    const rows = await this.prisma.$queryRaw<DocumentRow[]>`
      WITH names AS (
        SELECT name FROM documents
        UNION
        SELECT source FROM chunks
      ),
      counts AS (
        SELECT source, COUNT(*)::int AS chunks FROM chunks GROUP BY source
      ),
      items AS (
        SELECT n.name,
               CASE
                 WHEN lower(n.name) LIKE '%.md' THEN 'md'
                 WHEN lower(n.name) LIKE '%.txt' THEN 'txt'
                 WHEN lower(n.name) LIKE '%.pdf' THEN 'pdf'
                 ELSE ''
               END AS type,
               COALESCE(d.status::text, 'READY') AS status,
               d.error,
               COALESCE(c.chunks, 0) AS chunks,
               octet_length(d.content) AS size,
               d.created_at AS "uploadedAt",
               CASE WHEN COALESCE(d.status::text, 'READY') = 'READY' THEN d.updated_at END AS "ingestedAt",
               d.processing_ms AS "processingMs"
        FROM names n
        LEFT JOIN documents d ON d.name = n.name
        LEFT JOIN counts c ON c.source = n.name
      )
      SELECT *, COUNT(*) OVER()::int AS total
      FROM items
      ${where}
      ORDER BY ${orderBy}
      LIMIT ${pageSize} OFFSET ${offset}
    `;

    const total = rows[0]?.total ?? 0;
    const documents = rows.map(({ total: _total, ...document }) => document);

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
