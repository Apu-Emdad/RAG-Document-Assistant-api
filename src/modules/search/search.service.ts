import { HttpStatus, Injectable } from '@nestjs/common';
import type { Result } from '../../common/interfaces/result.interface.js';
import { OllamaService } from '../../infra/ollama/ollama.service.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { SearchDto } from './search.dto.js';

const TOP_K = 4;
// How many chunks each search (by meaning, by words) passes to the mix.
const CANDIDATES = 20;
// A chunk's score is 1 / (RRF_K + its place in a list). A bigger number makes the top places count less.
const RRF_K = 60;

@Injectable()
export class SearchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ollama: OllamaService,
  ) {}

  async search({ question }: SearchDto): Promise<Result> {
    const embedding = await this.ollama.embed(question);
    return this.searchByEmbedding(question, embedding);
  }

  // Takes the embedding of the question, so a caller that already has it does not make it again.
  async searchByEmbedding(
    question: string,
    embedding: number[],
  ): Promise<Result> {
    /**
     * Mixes two searches into one top list (RRF, reciprocal rank fusion).
     * - meaning: <=> measures how far apart two embeddings are. Smaller means closer.
     * - words: the chunks that contain the words of the question, best match first.
     * A chunk found by both searches gets both scores, so it moves up.
     */
    const rows = await this.prisma.$queryRaw<
      { content: string; source: string; distance: number }[]
    >`
      WITH meaning AS (
        SELECT id, distance, ROW_NUMBER() OVER (ORDER BY distance) AS place
        FROM (
          SELECT id, embedding <=> ${JSON.stringify(embedding)}::vector AS distance
          FROM chunks
          ORDER BY distance
          LIMIT ${CANDIDATES}
        ) closest
      ),
      words AS (
        SELECT id, ROW_NUMBER() OVER (ORDER BY score DESC) AS place
        FROM (
          SELECT id, ts_rank_cd(content_tsv, query) AS score
          FROM chunks, websearch_to_tsquery('english', ${this.toWordQuery(question)}) AS query
          WHERE content_tsv @@ query
          ORDER BY score DESC
          LIMIT ${CANDIDATES}
        ) matching
      )
      SELECT c.content, c.source, (SELECT MIN(distance) FROM meaning) AS distance
      FROM chunks c
      LEFT JOIN meaning m ON m.id = c.id
      LEFT JOIN words w ON w.id = c.id
      WHERE m.id IS NOT NULL OR w.id IS NOT NULL
      ORDER BY
        COALESCE(1.0 / (${RRF_K}::int + m.place), 0) +
        COALESCE(1.0 / (${RRF_K}::int + w.place), 0) DESC
      LIMIT ${TOP_K}
    `;

    // Every row has the same distance: the closest chunk by meaning. It is null when there are no chunks.
    const distance = rows[0]?.distance ?? null;
    const chunks = rows.map(({ content, source }) => ({ content, source }));

    return {
      status: HttpStatus.OK,
      message: 'Chunks found',
      data: { chunks, distance },
    };
  }

  /**
   * Turns a question into a words query where any word can match.
   * "or" between the words keeps one missing word from hiding a chunk.
   * A leading "-" and quotes have a special meaning in the query, so they are removed.
   */
  private toWordQuery(question: string): string {
    return question
      .split(/\s+/)
      .map((word) => word.replace(/^-+|"/g, ''))
      .filter(Boolean)
      .join(' or ');
  }
}
