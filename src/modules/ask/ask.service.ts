import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Result } from '../../common/interfaces/result.interface.js';
import type { Env } from '../../config/env.js';
import { OllamaService } from '../../infra/ollama/ollama.service.js';
import { SearchService } from '../search/search.service.js';
import { AskDto } from './ask.dto.js';

const INSTRUCTION =
  "Answer only from the context. If it's not there, say you don't know.";
const DONT_KNOW = "I don't know. I could not find this in the documents.";

@Injectable()
export class AskService {
  constructor(
    private readonly searchService: SearchService,
    private readonly ollama: OllamaService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async ask({ question }: AskDto): Promise<Result> {
    const { data } = await this.searchService.search({ question });
    const sources: { content: string; source: string }[] = data.chunks;

    // No chunk is close to the question, so llama3.2 would only guess. Skip it.
    const maxDistance = this.config.get('MAX_DISTANCE', { infer: true });
    if (data.distance === null || data.distance > maxDistance) {
      return {
        status: HttpStatus.OK,
        message: 'Answer created',
        data: { answer: DONT_KNOW, sources: [] },
      };
    }

    const context = sources.map((chunk) => chunk.content).join('\n\n');

    const answer = await this.ollama.generate(
      `${INSTRUCTION}\n\nContext:\n${context}\n\nQuestion: ${question}`,
    );

    return {
      status: HttpStatus.OK,
      message: 'Answer created',
      data: { answer, sources },
    };
  }
}
