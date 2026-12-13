import { readdir, readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { Injectable, Logger } from '@nestjs/common';
import { OllamaService } from '../../infra/ollama/ollama.service.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';

const DATA_DIR = join(process.cwd(), 'data');
const SUPPORTED_EXTENSIONS = ['.md', '.txt'];
const CHUNK_SIZE = 500;
const CHUNK_OVERLAP = 50;
const HEADING = /^#{1,6}\s/;
// A place right after a sentence end or a new line. A number before the dot is a list number, not a sentence end.
const SENTENCE_END = /(?<=[^\d][.!?]\s+|\n)(?=\S)/;

interface NewChunk {
  content: string;
  source: string;
  embedding: number[];
}

@Injectable()
export class IngestService {
  private readonly logger = new Logger(IngestService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ollama: OllamaService,
  ) {}

  // Returns how many chunks were saved.
  async ingest(dataDir = DATA_DIR): Promise<number> {
    const files = (await readdir(dataDir))
      .filter((file) =>
        SUPPORTED_EXTENSIONS.includes(extname(file).toLowerCase()),
      )
      .sort();

    const chunks: NewChunk[] = [];
    for (const source of files) {
      const text = await readFile(join(dataDir, source), 'utf8');
      const contents = this.chunkText(text);
      for (const content of contents) {
        const embedding = await this.ollama.embed(content);
        chunks.push({ content, source, embedding });
      }
      this.logger.log(`${source}: ${contents.length} chunks`);
    }

    if (!chunks.length) throw new Error(`No text found in ${dataDir}`);

    // Runs as one transaction, so a failed save keeps the old chunks.
    await this.prisma.$transaction([
      this.prisma.$executeRaw`DELETE FROM chunks`,
      // Saved answers were written from the old chunks.
      this.prisma.$executeRaw`DELETE FROM cached_answers`,
      ...chunks.map(
        ({ content, source, embedding }) =>
          this.prisma.$executeRaw`
            INSERT INTO chunks (content, source, embedding, content_tsv)
            VALUES (
              ${content},
              ${source},
              ${JSON.stringify(embedding)}::vector,
              to_tsvector('english', ${content})
            )
          `,
      ),
    ]);

    return chunks.length;
  }

  /**
   * Splits text into chunks of at most `size` characters.
   * Each section (a heading and the text under it) is one chunk. A section
   * that is too long is split again at sentence ends.
   */
  private chunkText(
    text: string,
    size = CHUNK_SIZE,
    overlap = CHUNK_OVERLAP,
  ): string[] {
    return this.splitSections(text).flatMap((section) =>
      section.length <= size
        ? [section]
        : this.chunkSentences(section, size, overlap),
    );
  }

  /**
   * Cuts text before each markdown heading.
   * A heading with no text under it stays with the next section, and lines
   * inside a code block are never headings.
   */
  private splitSections(text: string): string[] {
    const sections: string[] = [];
    let lines: string[] = [];
    let hasBody = false;
    let inCode = false;

    const flush = () => {
      const section = lines.join('\n').trim();
      if (section) sections.push(section);
      lines = [];
      hasBody = false;
    };

    for (const line of text.split('\n')) {
      const isFence = line.trimStart().startsWith('```');
      if (isFence) inCode = !inCode;
      const isHeading = !inCode && !isFence && HEADING.test(line);

      if (isHeading && hasBody) flush();
      lines.push(line);
      if (!isHeading && line.trim()) hasBody = true;
    }
    flush();

    return sections;
  }

  /**
   * Packs whole sentences into chunks of at most `size` characters.
   * A chunk starts with the last sentences of the one before it, as long as
   * they fit in `overlap` characters.
   */
  private chunkSentences(
    text: string,
    size: number,
    overlap: number,
  ): string[] {
    const chunks: string[] = [];
    let current: string[] = [];
    let length = 0;

    const flush = () => {
      const chunk = current.join('').trim();
      if (chunk) chunks.push(chunk);
    };

    for (const sentence of text.split(SENTENCE_END)) {
      if (sentence.length > size) {
        // No sentence end inside the size, so cut at words instead.
        flush();
        chunks.push(...this.chunkWords(sentence, size, overlap));
        current = [];
        length = 0;
        continue;
      }

      if (length + sentence.length > size && current.length) {
        flush();

        let start = current.length;
        let keptLength = 0;
        while (start > 0 && keptLength + current[start - 1].length <= overlap) {
          start--;
          keptLength += current[start].length;
        }
        current = current.slice(start);
        length = keptLength;

        if (length + sentence.length > size) {
          current = [];
          length = 0;
        }
      }

      current.push(sentence);
      length += sentence.length;
    }
    flush();

    return chunks;
  }

  /**
   * Splits text into pieces of about `size` characters, at words.
   * Each piece repeats the end of the one before it, so an idea cut at the
   * edge of a chunk can still be found in the next one.
   */
  private chunkWords(text: string, size: number, overlap: number): string[] {
    const content = text.trim();
    const chunks: string[] = [];
    let start = 0;

    while (start < content.length) {
      let end = Math.min(start + size, content.length);
      if (end < content.length) {
        // Break at the last space or new line, so words stay whole.
        const lastBreak = content.slice(start, end).search(/\s\S*$/);
        if (lastBreak > overlap) end = start + lastBreak;
      }

      const chunk = content.slice(start, end).trim();
      if (chunk) chunks.push(chunk);
      if (end === content.length) break;

      // Start the next chunk at a whole word inside the overlap.
      start = end - overlap;
      const nextBreak = content.slice(start, end).search(/\s/);
      if (nextBreak !== -1) start += nextBreak;
    }

    return chunks;
  }
}
