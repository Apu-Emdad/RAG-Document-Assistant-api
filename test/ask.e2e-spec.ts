import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/app.setup.js';
import { OllamaService } from '../src/infra/ollama/ollama.service.js';
import { PrismaService } from '../src/infra/prisma/prisma.service.js';

describe('Ask (e2e)', () => {
  let app: NestExpressApplication;
  const rows = [
    { content: 'Ingest prepares documents', source: 'glossary.md' },
    { content: 'Chunks are small pieces', source: 'how-it-works.md' },
  ];
  const embed = vi.fn().mockResolvedValue([0.1, 0.2]);
  const generate = vi.fn().mockResolvedValue('Ingest prepares documents.');
  const queryRaw = vi.fn();

  beforeEach(async () => {
    vi.clearAllMocks();
    queryRaw.mockResolvedValue(rows.map((row) => ({ ...row, distance: 0.3 })));
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue({ $queryRaw: queryRaw })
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

  it.each([
    ['is farther than the limit', 0.8],
    ['is just above the limit', 0.51],
  ])(
    "says I don't know without calling the model when the closest chunk %s",
    async (_name, distance) => {
      queryRaw.mockResolvedValue(rows.map((row) => ({ ...row, distance })));

      const response = await request(app.getHttpServer())
        .post('/api/ask')
        .send({ question: 'What is the capital of Bangladesh?' })
        .expect(200);

      expect(response.body.data).toEqual({
        answer: "I don't know. I could not find this in the documents.",
        sources: [],
      });
      expect(generate).not.toHaveBeenCalled();
    },
  );

  it('still calls the model when the closest chunk is exactly at the limit', async () => {
    queryRaw.mockResolvedValue(rows.map((row) => ({ ...row, distance: 0.5 })));

    await request(app.getHttpServer())
      .post('/api/ask')
      .send({ question: 'What is ingest?' })
      .expect(200);

    expect(generate).toHaveBeenCalledTimes(1);
  });

  it("says I don't know without calling the model when there are no chunks", async () => {
    queryRaw.mockResolvedValue([]);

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
