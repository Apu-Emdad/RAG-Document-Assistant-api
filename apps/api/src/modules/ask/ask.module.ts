import { Module } from '@nestjs/common';
import { SearchModule } from '../search/search.module.js';
import { AnswerCacheService } from './answer-cache.service.js';
import { AskController } from './ask.controller.js';
import { AskService } from './ask.service.js';

@Module({
  imports: [SearchModule],
  controllers: [AskController],
  providers: [AskService, AnswerCacheService],
})
export class AskModule {}
