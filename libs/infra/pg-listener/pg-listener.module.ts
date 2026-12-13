import { Global, Module } from '@nestjs/common';
import { PgListenerService } from './pg-listener.service.js';

@Global()
@Module({
  providers: [PgListenerService],
  exports: [PgListenerService],
})
export class PgListenerModule {}
