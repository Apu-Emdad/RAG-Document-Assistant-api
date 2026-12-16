import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  DOCUMENT_SORT_COLUMNS,
  DOCUMENT_TYPES,
} from '@app/common/constants/documents.js';
import { DocumentStatus } from '@app/infra/generated/prisma/enums.js';

/** An empty value (an "All" option, an empty search box) means the filter is not set. */
const emptyToUndefined = ({ value }: { value: unknown }) =>
  value === '' ? undefined : value;

const trimAndEmptyToUndefined = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || undefined : value;

export class ListDocumentsDto {
  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Page must be a whole number' })
  @Min(1, { message: 'Page must be at least 1' })
  page?: number;

  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Page size must be a whole number' })
  @Min(1, { message: 'Page size must be at least 1' })
  @Max(100, { message: 'Page size must be at most 100' })
  pageSize?: number;

  @ApiPropertyOptional({
    description: 'Part of the file name',
    example: 'ingest',
  })
  @IsOptional()
  @Transform(trimAndEmptyToUndefined)
  @IsString({ message: 'Search must be text' })
  @MaxLength(200, { message: 'Search must be at most 200 characters' })
  search?: string;

  @ApiPropertyOptional({ enum: DOCUMENT_TYPES })
  @IsOptional()
  @Transform(emptyToUndefined)
  @IsIn(DOCUMENT_TYPES, {
    message: `Type must be one of: ${DOCUMENT_TYPES.join(', ')}`,
  })
  type?: string;

  @ApiPropertyOptional({ enum: DocumentStatus })
  @IsOptional()
  @Transform(emptyToUndefined)
  @IsIn(Object.values(DocumentStatus), {
    message: `Status must be one of: ${Object.values(DocumentStatus).join(', ')}`,
  })
  status?: DocumentStatus;

  @ApiPropertyOptional({
    enum: DOCUMENT_SORT_COLUMNS,
    description:
      'Without it: last ingested first, then last uploaded first, then name',
  })
  @IsOptional()
  @Transform(emptyToUndefined)
  @IsIn(DOCUMENT_SORT_COLUMNS, {
    message: `Sort column must be one of: ${DOCUMENT_SORT_COLUMNS.join(', ')}`,
  })
  sortBy?: (typeof DOCUMENT_SORT_COLUMNS)[number];

  @ApiPropertyOptional({
    enum: ['asc', 'desc'],
    default: 'desc',
    description: 'Used with sortBy',
  })
  @IsOptional()
  @Transform(emptyToUndefined)
  @IsIn(['asc', 'desc'], { message: 'Order must be asc or desc' })
  order?: 'asc' | 'desc';
}
