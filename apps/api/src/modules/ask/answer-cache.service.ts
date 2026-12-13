import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { ApiEnv } from '../../api.env.js';
import { PrismaService } from '@app/infra/prisma/prisma.service.js';

export interface SavedAnswer {
  answer: string;
  sources: { content: string; source: string }[];
}

@Injectable()
export class AnswerCacheService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<ApiEnv, true>,
  ) {}

  /**
   * Finds the saved answer of the closest saved question.
   * Returns null when no saved question is closer than CACHE_MAX_DISTANCE.
   * It also marks the answer as used now, so the cleanup keeps it.
   */
  async find(embedding: number[]): Promise<SavedAnswer | null> {
    const maxDistance = this.config.get('CACHE_MAX_DISTANCE', { infer: true });
    const vector = JSON.stringify(embedding);

    const rows = await this.prisma.$queryRaw<SavedAnswer[]>`
      UPDATE cached_answers
      SET last_used_at = now()
      WHERE id = (
        SELECT id
        FROM cached_answers
        WHERE embedding <=> ${vector}::vector <= ${maxDistance}
        ORDER BY embedding <=> ${vector}::vector
        LIMIT 1
      )
      RETURNING answer, sources
    `;

    return rows[0] ?? null;
  }

  // Saves an answer with the embedding of its question.
  async save(
    embedding: number[],
    { answer, sources }: SavedAnswer,
  ): Promise<void> {
    await this.prisma.$executeRaw`
      INSERT INTO cached_answers (embedding, answer, sources)
      VALUES (${JSON.stringify(embedding)}::vector, ${answer}, ${JSON.stringify(sources)}::jsonb)
    `;
  }
}
