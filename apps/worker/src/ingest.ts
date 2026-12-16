import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { formatDuration } from '@app/common/utils/format-duration.util.js';
import { IngestModule } from './ingest.module.js';
import { IngestService } from './ingest.service.js';

// Run with `yarn ingest`. Reads the files in /data and replaces all saved chunks.
const startedAt = Date.now();
const app = await NestFactory.createApplicationContext(IngestModule);
const total = await app.get(IngestService).ingest();
new Logger('Ingest').log(
  `Saved ${total} chunks in ${formatDuration(Date.now() - startedAt)}`,
);
await app.close();
