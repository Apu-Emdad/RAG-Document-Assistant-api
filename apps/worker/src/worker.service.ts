import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import {
  DOCUMENT_STATUS_CHANNEL,
  DOCUMENT_UPLOADED_CHANNEL,
} from '@app/common/constants/documents.js';
import { formatDuration } from '@app/common/utils/format-duration.util.js';
import { PgListenerService } from '@app/infra/pg-listener/pg-listener.service.js';
import { PrismaService } from '@app/infra/prisma/prisma.service.js';
import { IngestService } from './ingest.service.js';

/** How often the table is checked, in case a NOTIFY was lost. */
const SCAN_MS = 30_000;
/** A file that stays PROCESSING longer than this was left by a worker that stopped. */
const STUCK_MINUTES = 10;
const MAX_ERROR_LENGTH = 500;

interface ClaimedDocument {
  id: number;
  name: string;
  content: Uint8Array;
}

/**
 * Ingests the uploaded files in the `documents` table.
 *
 * It wakes up when the API sends NOTIFY document_uploaded, and also checks the
 * table at start and every SCAN_MS, because a NOTIFY is lost when the worker is down.
 */
@Injectable()
export class WorkerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WorkerService.name);
  private timer?: NodeJS.Timeout;
  private running = false;
  private wakeAgain = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly ingest: IngestService,
    private readonly listener: PgListenerService,
  ) {}

  onModuleInit(): void {
    this.listener.listen(DOCUMENT_UPLOADED_CHANNEL, () => this.wake());
    this.timer = setInterval(() => this.wake(), SCAN_MS);
    this.wake();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  /** Starts a run. A wake-up during a run makes it check the table once more. */
  wake(): void {
    void this.run();
  }

  private async run(): Promise<void> {
    if (this.running) {
      this.wakeAgain = true;
      return;
    }
    this.running = true;
    try {
      do {
        this.wakeAgain = false;
        await this.recoverStuck();
        while (await this.processNext()) {
          // Takes the next waiting file until there is none.
        }
      } while (this.wakeAgain);
    } catch (error) {
      this.logger.error((error as Error).message);
    } finally {
      this.running = false;
    }
  }

  private async recoverStuck(): Promise<void> {
    await this.prisma.$executeRaw`
      UPDATE documents
      SET status = 'WAITING', updated_at = now()
      WHERE status = 'PROCESSING'
        AND updated_at < now() - make_interval(mins => ${STUCK_MINUTES}::int)
    `;
  }

  /** Ingests the oldest waiting file. Returns false when no file is waiting. */
  private async processNext(): Promise<boolean> {
    // SKIP LOCKED: a second worker would skip this row and take the next one.
    const [row] = await this.prisma.$queryRaw<ClaimedDocument[]>`
      WITH claimed AS (
        UPDATE documents
        SET status = 'PROCESSING', error = NULL, updated_at = now()
        WHERE id = (
          SELECT id FROM documents
          WHERE status = 'WAITING'
          ORDER BY created_at
          LIMIT 1
          FOR UPDATE SKIP LOCKED
        )
        RETURNING id, name, content
      )
      SELECT id, name, content,
        pg_notify(
          ${DOCUMENT_STATUS_CHANNEL},
          json_build_object('name', name, 'status', 'PROCESSING')::text
        )::text AS sent
      FROM claimed
    `;
    if (!row) return false;

    this.logger.log(`${row.name}: processing`);
    const startedAt = Date.now();
    try {
      const chunks = await this.ingest.ingestFile(
        row.name,
        Buffer.from(row.content),
        // The time is taken here, after the chunks are made, and before the save.
        [this.setStatus(row.id, 'READY', null, Date.now() - startedAt)],
      );
      this.logger.log(
        `${row.name}: ${chunks} chunks in ${formatDuration(Date.now() - startedAt)}`,
      );
    } catch (error) {
      const message = (error as Error).message.slice(0, MAX_ERROR_LENGTH);
      this.logger.warn(`${row.name}: ${message}`);
      await this.setStatus(row.id, 'FAILED', message);
    }
    return true;
  }

  /**
   * Sets the status and sends it on DOCUMENT_STATUS_CHANNEL, in one statement.
   * Does nothing when the file was uploaded again meanwhile (it is WAITING again).
   */
  private setStatus(
    id: number,
    status: 'READY' | 'FAILED',
    error: string | null,
    processingMs: number | null = null,
  ) {
    return this.prisma.$queryRaw`
      WITH updated AS (
        UPDATE documents
        SET status = ${status}::"DocumentStatus", error = ${error}, processing_ms = ${processingMs}::int, updated_at = now()
        WHERE id = ${id} AND status = 'PROCESSING'
        RETURNING name, status, error
      )
      SELECT pg_notify(
        ${DOCUMENT_STATUS_CHANNEL},
        json_build_object('name', name, 'status', status, 'error', error)::text
      )::text AS sent
      FROM updated
    `;
  }
}
