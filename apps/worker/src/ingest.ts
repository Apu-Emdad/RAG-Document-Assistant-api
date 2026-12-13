import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { IngestModule } from './ingest.module.js';
import { IngestService } from './ingest.service.js';

// Run with `yarn ingest`. Reads the files in /data and replaces all saved chunks.
const app = await NestFactory.createApplicationContext(IngestModule);
const total = await app.get(IngestService).ingest();
new Logger('Ingest').log(`Saved ${total} chunks`);
await app.close();
