import { firstValueFrom, Subject, take, toArray } from 'rxjs';
import type { DocumentStatusEvent } from '@app/common/constants/documents.js';
import type { PrismaService } from '@app/infra/prisma/prisma.service.js';
import type { DocumentEventsService } from './document-events.service.js';
import { DocumentsService } from './documents.service.js';

describe('DocumentsService', () => {
  let upsert: ReturnType<typeof vi.fn>;
  let findMany: ReturnType<typeof vi.fn>;
  let deleteMany: ReturnType<typeof vi.fn>;
  let queryRaw: ReturnType<typeof vi.fn>;
  let transaction: ReturnType<typeof vi.fn>;
  let stream: Subject<DocumentStatusEvent>;
  let service: DocumentsService;

  const file = (name: string) =>
    ({
      originalname: Buffer.from(name, 'utf8').toString('latin1'),
      buffer: Buffer.from('text'),
    }) as Express.Multer.File;

  beforeEach(() => {
    upsert = vi.fn((args) => ({ upsert: args }));
    findMany = vi.fn().mockResolvedValue([]);
    deleteMany = vi.fn((args) => ({ deleteMany: args }));
    queryRaw = vi.fn((strings: TemplateStringsArray, ...values: unknown[]) =>
      strings.join('?').includes('FROM chunks')
        ? Promise.resolve([])
        : { sql: strings.join('?'), values },
    );
    transaction = vi.fn().mockResolvedValue([]);
    stream = new Subject();
    service = new DocumentsService(
      {
        document: { upsert, findMany, deleteMany },
        $queryRaw: queryRaw,
        $executeRaw: vi.fn(
          (strings: TemplateStringsArray, ...values: unknown[]) => ({
            sql: strings.join('?'),
            values,
          }),
        ),
        $transaction: transaction,
      } as unknown as PrismaService,
      {
        stream: () => stream.asObservable(),
      } as unknown as DocumentEventsService,
    );
  });

  it('saves the files as waiting and wakes the worker, without ingesting', async () => {
    const result = await service.upload([file('guide.pdf'), file('a.md')]);

    const [save, notify, saveSecond, notifySecond] =
      transaction.mock.calls[0][0];
    expect(save.upsert).toMatchObject({
      where: { name: 'guide.pdf' },
      create: { name: 'guide.pdf' },
      update: { status: 'WAITING', error: null },
    });
    expect(notify.sql).toContain('pg_notify');
    expect(notify.values).toEqual(['document_uploaded', 'guide.pdf']);
    expect(saveSecond.upsert.where.name).toBe('a.md');
    expect(notifySecond.values[1]).toBe('a.md');
    expect(result).toMatchObject({
      status: 202,
      data: {
        documents: [
          { name: 'guide.pdf', status: 'WAITING' },
          { name: 'a.md', status: 'WAITING' },
        ],
      },
    });
  });

  it('keeps letters that are not English in the file name', async () => {
    const result = await service.upload([file('নোট.md')]);
    expect(result.data.documents[0].name).toBe('নোট.md');
  });

  it('uses only the file name, without a folder path', async () => {
    const result = await service.upload([file('../../secret/a.md')]);
    expect(result.data.documents[0].name).toBe('a.md');
  });

  it('keeps the last file when the same name comes twice', async () => {
    const result = await service.upload([file('a.md'), file('a.md')]);
    expect(result.data.documents).toHaveLength(1);
    expect(transaction.mock.calls[0][0]).toHaveLength(2);
  });

  it('saves nothing when one file has a wrong type, or no file is sent', async () => {
    await expect(service.upload(undefined)).rejects.toThrow('File is required');
    await expect(service.upload([])).rejects.toThrow('File is required');
    await expect(service.upload([file('a.md'), file('b.png')])).rejects.toThrow(
      'b.png: file type must be',
    );
    expect(transaction).not.toHaveBeenCalled();
  });

  it('lists the saved files, and files that only have chunks as ready', async () => {
    findMany.mockResolvedValue([
      { name: 'b.pdf', status: 'WAITING', error: null },
      { name: 'a.md', status: 'READY', error: null },
    ]);
    queryRaw.mockResolvedValue([
      { name: 'a.md', chunks: 4 },
      { name: 'from-ingest.md', chunks: 2 },
    ]);

    const result = await service.list();

    expect(result.data.documents).toEqual([
      { name: 'a.md', status: 'READY', error: null, chunks: 4 },
      { name: 'b.pdf', status: 'WAITING', error: null, chunks: 0 },
      { name: 'from-ingest.md', status: 'READY', error: null, chunks: 2 },
    ]);
  });

  it('answers 404 when the document to delete does not exist', async () => {
    transaction.mockResolvedValue([{ count: 0 }, 0, 0]);
    await expect(service.remove('none.md')).rejects.toThrow(
      'Document not found',
    );
  });

  it('deletes a document that has a row or only chunks', async () => {
    transaction.mockResolvedValue([{ count: 1 }, 4, 1]);
    await expect(service.remove('a.md')).resolves.toMatchObject({
      status: 200,
    });

    transaction.mockResolvedValue([{ count: 0 }, 4, 1]);
    await expect(service.remove('old.md')).resolves.toMatchObject({
      status: 200,
    });
  });

  it('sends the current statuses first, then each change', async () => {
    findMany.mockResolvedValue([
      { name: 'a.md', status: 'WAITING', error: null },
    ]);
    const received = firstValueFrom(service.events().pipe(take(2), toArray()));
    await new Promise((resolve) => setTimeout(resolve));

    stream.next({ name: 'a.md', status: 'READY' });

    expect((await received).map((event) => event.data)).toEqual([
      { name: 'a.md', status: 'WAITING', error: null },
      { name: 'a.md', status: 'READY' },
    ]);
  });
});
