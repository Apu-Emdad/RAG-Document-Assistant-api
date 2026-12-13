import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { OllamaModule } from '@app/infra/ollama/ollama.module.js';
import { PrismaModule } from '@app/infra/prisma/prisma.module.js';
import { IngestService } from './ingest.service.js';
import { validateWorkerEnv } from './worker.env.js';

/**
 * Everything the ingest needs, with no background loop.
 * The `yarn ingest` script starts only this module. WorkerModule adds the loop.
 */
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      validate: validateWorkerEnv,
    }),
    PrismaModule,
    OllamaModule,
  ],
  providers: [IngestService],
  exports: [IngestService],
})
export class IngestModule {}
