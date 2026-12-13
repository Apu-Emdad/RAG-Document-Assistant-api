import {
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { DocumentsService } from './documents.service.js';

const MAX_FILE_SIZE = 5 * 1024 * 1024;

@ApiTags('Documents')
@Controller('documents')
export class DocumentsController {
  constructor(private readonly documentsService: DocumentsService) {}

  @Post()
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_FILE_SIZE } }),
  )
  async upload(
    @UploadedFile() file: Express.Multer.File | undefined,
    @Res() res: Response,
  ) {
    const result = await this.documentsService.upload(file);
    res.status(result.status).json(result);
  }

  @Get()
  async list(@Res() res: Response) {
    const result = await this.documentsService.list();
    res.status(result.status).json(result);
  }

  @Delete(':name')
  async remove(@Param('name') name: string, @Res() res: Response) {
    const result = await this.documentsService.remove(name);
    res.status(result.status).json(result);
  }
}
