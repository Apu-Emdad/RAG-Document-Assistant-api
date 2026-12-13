import { Module } from '@nestjs/common';
import { DocumentEventsService } from './document-events.service.js';
import { DocumentsController } from './documents.controller.js';
import { DocumentsService } from './documents.service.js';

@Module({
  controllers: [DocumentsController],
  providers: [DocumentsService, DocumentEventsService],
})
export class DocumentsModule {}
