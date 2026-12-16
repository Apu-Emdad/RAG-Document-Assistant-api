import type { PgListenerService } from '@app/infra/pg-listener/pg-listener.service.js';
import type { PrismaService } from '@app/infra/prisma/prisma.service.js';
import type { IngestService } from './ingest.service.js';
import { WorkerService } from './worker.service.js';

describe('WorkerService', () => {
  let queryRaw: ReturnType<typeof vi.fn>;
  let executeRaw: ReturnType<typeof vi.fn>;
  let ingestFile: ReturnType<typeof vi.fn>;
  let listen: ReturnType<typeof vi.fn>;
  let waiting: { id: number; name: string; content: Uint8Array }[];
  let service: WorkerService;

  // The statements that set a status: they are the ones with `updated` in the SQL.
  const statusStatements = () =>
    queryRaw.mock.results
      .map((result) => result.value)
      .filter((value) => value?.sql?.includes('WITH updated'));

  beforeEach(() => {
    waiting = [{ id: 1, name: 'a.md', content: Buffer.from('text') }];
    executeRaw = vi.fn().mockResolvedValue(0);
    queryRaw = vi.fn((strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = strings.join('?');
      // The claim returns the waiting files one by one, the status statements are only recorded.
      if (sql.includes('WITH claimed')) {
        return Promise.resolve(waiting.splice(0, 1));
      }
      return { sql, values };
    });
    ingestFile = vi.fn().mockResolvedValue(2);
    listen = vi.fn();
    service = new WorkerService(
      {
        $queryRaw: queryRaw,
        $executeRaw: executeRaw,
      } as unknown as PrismaService,
      { ingestFile } as unknown as IngestService,
      { listen } as unknown as PgListenerService,
    );
  });

  const run = () => (service as unknown as { run(): Promise<void> }).run();

  it('listens for uploads when it starts', () => {
    vi.spyOn(service, 'wake').mockImplementation(() => undefined);
    service.onModuleInit();
    service.onModuleDestroy();
    expect(listen).toHaveBeenCalledWith(
      'document_uploaded',
      expect.any(Function),
    );
  });

  it('ingests every waiting file, and marks each one ready in the same transaction', async () => {
    waiting.push({ id: 2, name: 'b.pdf', content: Buffer.from('pdf') });

    await run();

    expect(ingestFile).toHaveBeenCalledTimes(2);
    const [name, content, after] = ingestFile.mock.calls[0];
    expect(name).toBe('a.md');
    expect(content.toString()).toBe('text');
    expect(after).toHaveLength(1);
    // The values: status, error, how long it took in ms, the id and the channel.
    expect(after[0].values).toEqual([
      'READY',
      null,
      expect.any(Number),
      1,
      'document_status',
    ]);
  });

  it('puts back a file that was left processing by a worker that stopped', async () => {
    await run();
    expect(executeRaw.mock.calls[0][0].join('?')).toContain(
      "SET status = 'WAITING'",
    );
  });

  it('marks a file that cannot be ingested as failed, and goes on with the next one', async () => {
    waiting.push({ id: 2, name: 'b.md', content: Buffer.from('ok') });
    ingestFile.mockRejectedValueOnce(new Error('PDF file could not be read'));

    await run();

    expect(ingestFile).toHaveBeenCalledTimes(2);
    const failed = statusStatements().find(
      (statement) => statement.values[0] === 'FAILED',
    );
    expect(failed.values).toEqual([
      'FAILED',
      'PDF file could not be read',
      null,
      1,
      'document_status',
    ]);
  });

  it('checks the table once more when it is woken during a run', async () => {
    const first = run();
    service.wake();
    await first;

    // The file, then nothing left, then the second check that finds nothing.
    const claims = queryRaw.mock.calls.filter(([strings]) =>
      strings.join('?').includes('WITH claimed'),
    );
    expect(claims.length).toBe(3);
  });
});
