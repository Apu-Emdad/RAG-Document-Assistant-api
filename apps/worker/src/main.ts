import { NestFactory } from '@nestjs/core';
import {
  DOCUMENT_STATUS_CHANNEL,
  DOCUMENT_UPLOADED_CHANNEL,
} from '@app/common/constants/documents.js';
import { WorkerModule } from './worker.module.js';

// Starts the worker without an HTTP server.
const app = await NestFactory.createApplicationContext(WorkerModule);
app.enableShutdownHooks();

const divider = '='.repeat(45);
console.log(
  [
    '',
    divider,
    '  Worker is running',
    '',
    `  Publishing to:   ${[DOCUMENT_STATUS_CHANNEL].join(', ')}`,
    `  Subscribing to:  ${[DOCUMENT_UPLOADED_CHANNEL].join(', ')}`,
    divider,
    '',
  ].join('\n'),
);
