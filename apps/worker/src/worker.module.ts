import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from '@app/infra/prisma/prisma.module.js';
import { validateWorkerEnv } from './worker.env.js';

/** Root module of the worker app: no HTTP, only the database. Jobs are added here. */
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      validate: validateWorkerEnv,
    }),
    PrismaModule,
  ],
})
export class WorkerModule {}
