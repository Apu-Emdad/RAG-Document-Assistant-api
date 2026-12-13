import type { PrismaService } from '../../infra/prisma/prisma.service.js';
import type { IngestService } from '../ingest/ingest.service.js';
import { DocumentsService } from './documents.service.js';

describe('DocumentsService', () => {
  let ingestFile: ReturnType<typeof vi.fn>;
  let transaction: ReturnType<typeof vi.fn>;
  let service: DocumentsService;

  const file = (name: string) =>
    ({
      originalname: Buffer.from(name, 'utf8').toString('latin1'),
      buffer: Buffer.from('text'),
    }) as Express.Multer.File;

  beforeEach(() => {
    ingestFile = vi.fn().mockResolvedValue(3);
    transaction = vi.fn();
    service = new DocumentsService(
      {
        $executeRaw: vi.fn(),
        $transaction: transaction,
      } as unknown as PrismaService,
      { ingestFile } as unknown as IngestService,
    );
  });

  it('saves a file and returns its name and chunk count', async () => {
    const result = await service.upload(file('guide.pdf'));

    expect(ingestFile).toHaveBeenCalledWith('guide.pdf', expect.any(Buffer));
    expect(result).toMatchObject({
      status: 201,
      data: { name: 'guide.pdf', chunks: 3 },
    });
  });

  it('keeps letters that are not English in the file name', async () => {
    await service.upload(file('নোট.md'));
    expect(ingestFile).toHaveBeenCalledWith('নোট.md', expect.any(Buffer));
  });

  it('uses only the file name, without a folder path', async () => {
    await service.upload(file('../../secret/a.md'));
    expect(ingestFile).toHaveBeenCalledWith('a.md', expect.any(Buffer));
  });

  it('rejects a missing file and a wrong type', async () => {
    await expect(service.upload(undefined)).rejects.toThrow('File is required');
    await expect(service.upload(file('a.png'))).rejects.toThrow(
      'File type must be',
    );
    expect(ingestFile).not.toHaveBeenCalled();
  });

  it('answers 404 when the document to delete does not exist', async () => {
    transaction.mockResolvedValue([0, 0]);
    await expect(service.remove('none.md')).rejects.toThrow(
      'Document not found',
    );
  });

  it('deletes a document', async () => {
    transaction.mockResolvedValue([4, 1]);
    await expect(service.remove('a.md')).resolves.toMatchObject({
      status: 200,
    });
  });
});
