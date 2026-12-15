import {
  Controller,
  Delete,
  Get,
  MessageEvent,
  Param,
  Post,
  Query,
  Res,
  Sse,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import type { Observable } from 'rxjs';
import { MAX_FILE_SIZE, MAX_FILES } from '@app/common/constants/documents.js';
import { ListDocumentsDto } from './documents.dto.js';
import { DocumentsService } from './documents.service.js';

@ApiTags('Documents')
@Controller('documents')
export class DocumentsController {
  constructor(private readonly documentsService: DocumentsService) {}

  @Post()
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        files: {
          type: 'array',
          items: { type: 'string', format: 'binary' },
        },
      },
    },
  })
  @UseInterceptors(
    FilesInterceptor('files', MAX_FILES, {
      limits: { fileSize: MAX_FILE_SIZE },
    }),
  )
  async upload(
    @UploadedFiles() files: Express.Multer.File[] | undefined,
    @Res() res: Response,
  ) {
    const result = await this.documentsService.upload(files);
    res.status(result.status).json(result);
  }

  @Get()
  async list(@Query() query: ListDocumentsDto, @Res() res: Response) {
    const result = await this.documentsService.list(query);
    res.status(result.status).json(result);
  }

  /** Server-sent events, so this route sends events and not the Result shape. */
  @Sse('events')
  events(): Observable<MessageEvent> {
    return this.documentsService.events();
  }

  @Delete(':name')
  async remove(@Param('name') name: string, @Res() res: Response) {
    const result = await this.documentsService.remove(name);
    res.status(result.status).json(result);
  }
}
