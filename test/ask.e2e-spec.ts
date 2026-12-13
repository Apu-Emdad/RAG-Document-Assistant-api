import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../apps/api/src/app.module.js';
import { configureApp } from '../apps/api/src/app.setup.js';
import { OllamaService } from '@app/infra/ollama/ollama.service.js';
import { PgListenerService } from '@app/infra/pg-listener/pg-listener.service.js';
import { PrismaService } from '@app/infra/prisma/prisma.service.js';

describe('Ask (e2e)', () => {
  let app: NestExpressApplication;
  const rows = [
    { content: 'Ingest prepares documents', source: 'glossary.md' },
    { content: 'Chunks are small pieces', source: 'how-it-works.md' },
  ];
  const embed = vi.fn().mockResolvedValue([0.1, 0.2]);
  const generate = vi.fn().mockResolvedValue('Ingest prepares documents.');
  const queryRaw = vi.fn();
  const executeRaw = vi.fn().mockResolvedValue(1);

  // What the database returns: the chunks of the search, and the saved answer of the cache.
  let chunkRows: unknown[];
  let savedRows: unknown[];

  beforeEach(async () => {
    vi.clearAllMocks();
    chunkRows = rows.map((row) => ({ ...row, distance: 0.3 }));
    savedRows = [];
    queryRaw.mockImplementation((strings: TemplateStringsArray) =>
      Promise.resolve(
        strings.join('?').includes('cached_answers') ? savedRows : chunkRows,
      ),
    );

    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PgListenerService)
      .useValue({ listen: vi.fn() })
      .overrideProvider(PrismaService)
      .useValue({ $queryRaw: queryRaw, $executeRaw: executeRaw })
      .overrideProvider(OllamaService)
      .useValue({ embed, generate })
      .compile();

    app = module.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('returns the answer and the source chunks', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/ask')
      .send({ question: '  What is ingest?  ' })
      .expect(200);

    expect(response.body).toEqual({
      status: 200,
      message: 'Answer created',
      data: { answer: 'Ingest prepares documents.', sources: rows },
    });
    expect(embed).toHaveBeenCalledWith('What is ingest?');
    expect(generate).toHaveBeenCalledWith(
      "Answer only from the context. If it's not there, say you don't know.\n\n" +
        'Context:\nIngest prepares documents\n\nChunks are small pieces\n\n' +
        'Question: What is ingest?',
    );
  });

  it('makes the embedding of the question once', async () => {
    await request(app.getHttpServer())
      .post('/api/ask')
      .send({ question: 'What is ingest?' })
      .expect(200);

    expect(embed).toHaveBeenCalledTimes(1);
  });

  it('saves the new answer with the embedding of the question', async () => {
    await request(app.getHttpServer())
      .post('/api/ask')
      .send({ question: 'What is ingest?' })
      .expect(200);

    expect(executeRaw).toHaveBeenCalledTimes(1);
    const [strings, ...values] = executeRaw.mock.calls[0];
    expect(strings.join('?')).toContain('INSERT INTO cached_answers');
    expect(values).toEqual([
      '[0.1,0.2]',
      'Ingest prepares documents.',
      JSON.stringify(rows),
    ]);
  });

  it('returns the saved answer without searching or calling the model', async () => {
    savedRows = [{ answer: 'Saved answer.', sources: rows }];

    const response = await request(app.getHttpServer())
      .post('/api/ask')
      .send({ question: 'Explain ingest' })
      .expect(200);

    expect(response.body).toEqual({
      status: 200,
      message: 'Answer created',
      data: { answer: 'Saved answer.', sources: rows },
    });
    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(generate).not.toHaveBeenCalled();
    expect(executeRaw).not.toHaveBeenCalled();
  });

  it('looks for a saved question closer than the limit', async () => {
    await request(app.getHttpServer())
      .post('/api/ask')
      .send({ question: 'What is ingest?' })
      .expect(200);

    const [strings, ...values] = queryRaw.mock.calls[0];
    expect(strings.join('?')).toContain('FROM cached_answers');
    // vector, limit, vector
    expect(values).toEqual(['[0.1,0.2]', 0.1, '[0.1,0.2]']);
  });

  it.each([
    ['is farther than the limit', 0.8],
    ['is just above the limit', 0.51],
  ])(
    "says I don't know without calling the model when the closest chunk %s",
    async (_name, distance) => {
      chunkRows = rows.map((row) => ({ ...row, distance }));

      const response = await request(app.getHttpServer())
        .post('/api/ask')
        .send({ question: 'What is the capital of Bangladesh?' })
        .expect(200);

      expect(response.body.data).toEqual({
        answer: "I don't know. I could not find this in the documents.",
        sources: [],
      });
      expect(generate).not.toHaveBeenCalled();
      expect(executeRaw).not.toHaveBeenCalled();
    },
  );

  it('still calls the model when the closest chunk is exactly at the limit', async () => {
    chunkRows = rows.map((row) => ({ ...row, distance: 0.5 }));

    await request(app.getHttpServer())
      .post('/api/ask')
      .send({ question: 'What is ingest?' })
      .expect(200);

    expect(generate).toHaveBeenCalledTimes(1);
  });

  it("says I don't know without calling the model when there are no chunks", async () => {
    chunkRows = [];

    const response = await request(app.getHttpServer())
      .post('/api/ask')
      .send({ question: 'What is ingest?' })
      .expect(200);

    expect(response.body.data.sources).toEqual([]);
    expect(generate).not.toHaveBeenCalled();
  });

  it('rejects a blank question', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/ask')
      .send({ question: '   ' })
      .expect(400);

    expect(JSON.stringify(response.body)).toContain('Question is required');
    expect(generate).not.toHaveBeenCalled();
  });
});
