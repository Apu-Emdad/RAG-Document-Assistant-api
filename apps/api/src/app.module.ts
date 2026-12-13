import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { ErrorLoggerModule } from '@app/common/error-logger/error-logger.module.js';
import { HttpExceptionFilter } from '@app/common/filters/http-exception.filter.js';
import { ErrorMessageInterceptor } from '@app/common/interceptors/error-message.interceptor.js';
import { validateApiEnv } from './api.env.js';
import { HealthController } from './health/health.controller.js';
import { OllamaModule } from '@app/infra/ollama/ollama.module.js';
import { PgListenerModule } from '@app/infra/pg-listener/pg-listener.module.js';
import { PrismaModule } from '@app/infra/prisma/prisma.module.js';
import { AskModule } from './modules/ask/ask.module.js';
import { DocumentsModule } from './modules/documents/documents.module.js';
import { SearchModule } from './modules/search/search.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      validate: validateApiEnv,
    }),
    PrismaModule,
    PgListenerModule,
    OllamaModule,
    ErrorLoggerModule,
    SearchModule,
    AskModule,
    DocumentsModule,
  ],
  controllers: [HealthController],
  providers: [
    // Passes the route's @ErrorMessage to HttpExceptionFilter.
    { provide: APP_INTERCEPTOR, useClass: ErrorMessageInterceptor },
    // Sends every error that escapes a request in the Result shape.
    { provide: APP_FILTER, useClass: HttpExceptionFilter },
  ],
})
export class AppModule {}
