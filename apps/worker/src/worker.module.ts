import { Module } from '@nestjs/common';
import { PgListenerModule } from '@app/infra/pg-listener/pg-listener.module.js';
import { IngestModule } from './ingest.module.js';
import { WorkerService } from './worker.service.js';

/** Root module of the worker app: no HTTP, only the database and Ollama. */
@Module({
  imports: [IngestModule, PgListenerModule],
  providers: [WorkerService],
})
export class WorkerModule {}
