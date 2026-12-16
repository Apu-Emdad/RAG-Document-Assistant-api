import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { OllamaService } from '@app/infra/ollama/ollama.service.js';
import type { PrismaService } from '@app/infra/prisma/prisma.service.js';
import { IngestService } from './ingest.service.js';

describe('IngestService', () => {
  let dataDir: string;
  let executeRaw: ReturnType<typeof vi.fn>;
  let upsert: ReturnType<typeof vi.fn>;
  let transaction: ReturnType<typeof vi.fn>;
  let embed: ReturnType<typeof vi.fn>;
  let service: IngestService;

  beforeEach(async () => {
    dataDir = await mkdtemp(join(tmpdir(), 'ingest-'));
    executeRaw = vi.fn(
      (strings: TemplateStringsArray, ...values: unknown[]) => ({
        sql: strings.join('?'),
        values,
      }),
    );
    upsert = vi.fn((args) => ({ upsert: args }));
    transaction = vi.fn().mockResolvedValue([]);
    embed = vi.fn().mockResolvedValue([0.1, 0.2]);
    service = new IngestService(
      {
        document: { upsert },
        $executeRaw: executeRaw,
        $transaction: transaction,
      } as unknown as PrismaService,
      { embed } as unknown as OllamaService,
    );
  });

  afterEach(async () => {
    await rm(dataDir, { recursive: true });
  });

  it('deletes old chunks and saved answers, and saves one row per new chunk', async () => {
    await writeFile(join(dataDir, 'a.md'), 'first file');
    await writeFile(join(dataDir, 'b.txt'), 'second file');

    await expect(service.ingest(dataDir)).resolves.toBe(2);

    expect(transaction).toHaveBeenCalledTimes(1);
    const [
      deleteChunks,
      deleteAnswers,
      firstInsert,
      secondInsert,
      firstSave,
      secondSave,
    ] = transaction.mock.calls[0][0];
    expect(deleteChunks.sql).toContain('DELETE FROM chunks');
    expect(deleteAnswers.sql).toContain('DELETE FROM cached_answers');
    expect(firstInsert.sql).toContain("to_tsvector('english'");
    expect(firstInsert.values).toEqual([
      'first file',
      'a.md',
      '[0.1,0.2]',
      'first file',
    ]);
    expect(secondInsert.values).toEqual([
      'second file',
      'b.txt',
      '[0.1,0.2]',
      'second file',
    ]);

    // Each file is saved as ready, with its bytes and one shared upload time.
    expect(firstSave.upsert).toMatchObject({
      where: { name: 'a.md' },
      create: {
        name: 'a.md',
        status: 'READY',
        processingMs: expect.any(Number),
      },
      update: {
        status: 'READY',
        error: null,
        processingMs: expect.any(Number),
      },
    });
    expect(Buffer.from(firstSave.upsert.create.content).toString()).toBe(
      'first file',
    );
    expect(secondSave.upsert.where.name).toBe('b.txt');
    expect(secondSave.upsert.create.createdAt).toBe(
      firstSave.upsert.create.createdAt,
    );
  });

  it('replaces only the chunks of the saved file, and clears saved answers', async () => {
    await expect(
      service.ingestFile('a.md', Buffer.from('new text')),
    ).resolves.toBe(1);

    const [deleteChunks, deleteAnswers, insert] = transaction.mock.calls[0][0];
    expect(deleteChunks.sql).toContain('DELETE FROM chunks WHERE source =');
    expect(deleteChunks.values).toEqual(['a.md']);
    expect(deleteAnswers.sql).toContain('DELETE FROM cached_answers');
    expect(insert.values[1]).toBe('a.md');
  });

  it('does not touch the database when a saved file has no text', async () => {
    await expect(
      service.ingestFile('a.md', Buffer.from('   ')),
    ).rejects.toThrow('File has no text');
    expect(transaction).not.toHaveBeenCalled();
  });

  it('rejects a PDF that cannot be read', async () => {
    await expect(
      service.ingestFile('a.pdf', Buffer.from('not a pdf')),
    ).rejects.toThrow('PDF file could not be read');
  });

  it('ignores other file types', async () => {
    await writeFile(join(dataDir, 'a.md'), 'keep');
    await writeFile(join(dataDir, 'image.png'), 'skip');

    await expect(service.ingest(dataDir)).resolves.toBe(1);
    expect(embed).toHaveBeenCalledWith('keep');
  });

  it('does not delete old chunks when there is no text', async () => {
    await expect(service.ingest(dataDir)).rejects.toThrow('No text found');
    expect(transaction).not.toHaveBeenCalled();
  });

  it('does not delete old chunks when an embedding fails', async () => {
    await writeFile(join(dataDir, 'a.md'), 'text');
    embed.mockRejectedValue(new Error('Ollama is down'));

    await expect(service.ingest(dataDir)).rejects.toThrow('Ollama is down');
    expect(transaction).not.toHaveBeenCalled();
  });
});

describe('chunkText', () => {
  const service = new IngestService({} as PrismaService, {} as OllamaService);
  const chunkText = (text: string, size?: number, overlap?: number) =>
    service['chunkText'](text, size, overlap);

  it('returns short text as one chunk', () => {
    expect(chunkText('  short text  ')).toEqual(['short text']);
  });

  it('returns nothing for empty text', () => {
    expect(chunkText('   ')).toEqual([]);
  });

  it('keeps every chunk within the size', () => {
    const chunks = chunkText('word '.repeat(500));
    expect(chunks.length).toBeGreaterThan(1);
    chunks.forEach((chunk) => expect(chunk.length).toBeLessThanOrEqual(500));
  });

  it('does not cut words at the end of a chunk', () => {
    const chunks = chunkText('abcdefghi '.repeat(100), 55, 10);
    chunks
      .slice(0, -1)
      .forEach((chunk) => expect(chunk.endsWith('abcdefghi')).toBe(true));
  });

  it('repeats text between chunks', () => {
    const words = Array.from({ length: 60 }, (_, i) => `w${i}`).join(' ');
    const [first, second] = chunkText(words, 100, 20);
    expect(second.split(' ')).toContain(first.split(' ').at(-1));
  });

  it('starts chunks at a whole word', () => {
    const chunks = chunkText('abcdefghi '.repeat(100), 55, 15);
    chunks.forEach((chunk) => expect(chunk.startsWith('abcdefghi')).toBe(true));
  });

  it('still finishes when the text has no spaces', () => {
    const chunks = chunkText('a'.repeat(1000), 100, 10);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.at(-1)!.endsWith('a')).toBe(true);
  });

  it('cuts at headings', () => {
    const chunks = chunkText('# A\nText a.\n\n## B\nText b.\n\n## C\nText c.');
    expect(chunks).toEqual(['# A\nText a.', '## B\nText b.', '## C\nText c.']);
  });

  it('keeps a heading with no text under it with the next section', () => {
    const chunks = chunkText('# Title\n\n## Question\nAnswer.');
    expect(chunks).toEqual(['# Title\n\n## Question\nAnswer.']);
  });

  it('does not treat a line in a code block as a heading', () => {
    const text = '# A\n```bash\n# a comment\nyarn dev\n```\n\n# B\nText.';
    expect(chunkText(text)).toEqual([
      '# A\n```bash\n# a comment\nyarn dev\n```',
      '# B\nText.',
    ]);
  });

  it('cuts a long section at sentence ends', () => {
    const chunks = chunkText(
      '## Title\n' + 'One two three. '.repeat(10),
      60,
      0,
    );
    expect(chunks.length).toBeGreaterThan(1);
    chunks.forEach((chunk) => {
      expect(chunk.length).toBeLessThanOrEqual(60);
      expect(chunk.endsWith('.')).toBe(true);
    });
    chunks
      .slice(1)
      .forEach((chunk) => expect(chunk.startsWith('One')).toBe(true));
  });

  it('repeats the last sentence when it fits in the overlap', () => {
    expect(chunkText('Aaa. Bbb. Ccc. Ddd.', 10, 5)).toEqual([
      'Aaa. Bbb.',
      'Bbb. Ccc.',
      'Ccc. Ddd.',
    ]);
  });

  it('does not repeat a sentence that is longer than the overlap', () => {
    expect(chunkText('Aaaaaa. Bbbbbb. Cccccc.', 16, 5)).toEqual([
      'Aaaaaa. Bbbbbb.',
      'Cccccc.',
    ]);
  });

  it('does not cut after a list number', () => {
    const chunks = chunkText('1. Install it.\n2. Run it.\n3. Open it.', 20, 0);
    chunks.forEach((chunk) => expect(chunk).toMatch(/^\d\. .+\.$/));
  });
});
