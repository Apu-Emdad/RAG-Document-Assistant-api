import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../apps/api/src/app.module.js';
import { configureApp } from '../apps/api/src/app.setup.js';
import { OllamaService } from '@app/infra/ollama/ollama.service.js';
import { PgListenerService } from '@app/infra/pg-listener/pg-listener.service.js';
import { PrismaService } from '@app/infra/prisma/prisma.service.js';

describe('Search (e2e)', () => {
  let app: NestExpressApplication;
  const chunks = [
    { content: 'Ingest prepares documents', source: 'glossary.md' },
  ];
  const embed = vi.fn().mockResolvedValue([0.1, 0.2]);
  const queryRaw = vi.fn();

  beforeEach(() => {
    queryRaw.mockResolvedValue(
      chunks.map((chunk) => ({ ...chunk, distance: 0.3 })),
    );
  });

  beforeEach(async () => {
    vi.clearAllMocks();
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PgListenerService)
      .useValue({ listen: vi.fn() })
      .overrideProvider(PrismaService)
      .useValue({ $queryRaw: queryRaw })
      .overrideProvider(OllamaService)
      .useValue({ embed })
      .compile();

    app = module.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('returns the closest chunks and the distance of the closest one', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/search')
      .send({ question: '  What is ingest?  ' })
      .expect(200);

    expect(response.body).toEqual({
      status: 200,
      message: 'Chunks found',
      data: { chunks, distance: 0.3 },
    });
    expect(embed).toHaveBeenCalledWith('What is ingest?');

    const [strings, ...values] = queryRaw.mock.calls[0];
    const sql = strings.join('?');
    expect(sql).toContain('embedding <=>');
    expect(sql).toContain('content_tsv @@ query');
    // vector, 20 candidates, words query, 20 candidates, RRF_K, RRF_K, top 4
    expect(values).toEqual([
      '[0.1,0.2]',
      20,
      'What or is or ingest?',
      20,
      60,
      60,
      4,
    ]);
  });

  it('returns no distance when there are no chunks', async () => {
    queryRaw.mockResolvedValue([]);

    const response = await request(app.getHttpServer())
      .post('/api/search')
      .send({ question: 'What is ingest?' })
      .expect(200);

    expect(response.body.data).toEqual({ chunks: [], distance: null });
  });

  it('drops a leading dash and quotes from the words query', async () => {
    await request(app.getHttpServer())
      .post('/api/search')
      .send({ question: '-yarn "ingest" how-it-works.md' })
      .expect(200);

    const values = queryRaw.mock.calls[0].slice(1);
    expect(values[2]).toBe('yarn or ingest or how-it-works.md');
  });

  it.each([
    ['blank', { question: '   ' }, 'Question is required'],
    ['not text', { question: 5 }, 'Question must be text'],
  ])('rejects a question that is %s', async (_name, body, message) => {
    const response = await request(app.getHttpServer())
      .post('/api/search')
      .send(body)
      .expect(400);

    expect(JSON.stringify(response.body)).toContain(message);
    expect(embed).not.toHaveBeenCalled();
  });
});
