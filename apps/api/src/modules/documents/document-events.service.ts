import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Observable, Subject } from 'rxjs';
import {
  DOCUMENT_STATUS_CHANNEL,
  type DocumentStatusEvent,
} from '@app/common/constants/documents.js';
import { PgListenerService } from '@app/infra/pg-listener/pg-listener.service.js';

/** Receives the status changes the worker sends with NOTIFY, and passes them on. */
@Injectable()
export class DocumentEventsService implements OnModuleInit {
  private readonly logger = new Logger(DocumentEventsService.name);
  private readonly events = new Subject<DocumentStatusEvent>();

  constructor(private readonly listener: PgListenerService) {}

  onModuleInit(): void {
    this.listener.listen(DOCUMENT_STATUS_CHANNEL, (payload) => {
      try {
        this.events.next(JSON.parse(payload) as DocumentStatusEvent);
      } catch {
        this.logger.warn(`Ignored a message that is not JSON: ${payload}`);
      }
    });
  }

  stream(): Observable<DocumentStatusEvent> {
    return this.events.asObservable();
  }
}
