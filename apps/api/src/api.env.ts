import { IsInt, IsNumber, IsPositive, IsUrl, Max, Min } from 'class-validator';
import { Env } from '@app/common/config/env.js';
import { validateEnvWith } from '@app/common/utils/validate-env.js';

export class ApiEnv extends Env {
  @IsInt()
  @IsPositive()
  PORT: number = 5000;

  // Origin of the web app, allowed by CORS
  @IsUrl({ require_tld: false })
  WEB_ORIGIN: string = 'http://localhost:5001';

  @IsUrl({ require_tld: false })
  OLLAMA_URL: string = 'http://localhost:11434';

  // /ask answers "I don't know" when the closest chunk is farther than this (cosine distance, 0 to 2)
  @IsNumber()
  @Min(0)
  @Max(2)
  MAX_DISTANCE: number;

  // /ask returns a saved answer when a saved question is closer than this (cosine distance, 0 to 2)
  @IsNumber()
  @Min(0)
  @Max(2)
  CACHE_MAX_DISTANCE: number;
}

// Used by ConfigModule: throws on startup when a variable is missing or invalid.
export const validateApiEnv = validateEnvWith(ApiEnv);
