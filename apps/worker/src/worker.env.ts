import { IsUrl } from 'class-validator';
import { Env } from '@app/common/config/env.js';
import { validateEnvWith } from '@app/common/utils/validate-env.js';

export class WorkerEnv extends Env {
  @IsUrl({ require_tld: false })
  OLLAMA_URL: string = 'http://localhost:11434';
}

// Used by ConfigModule: throws on startup when a variable is missing or invalid.
export const validateWorkerEnv = validateEnvWith(WorkerEnv);
