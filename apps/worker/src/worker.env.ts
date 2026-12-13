import { Env } from '@app/common/config/env.js';
import { validateEnvWith } from '@app/common/utils/validate-env.js';

/** The worker needs only the shared variables for now. */
export class WorkerEnv extends Env {}

// Used by ConfigModule: throws on startup when a variable is missing or invalid.
export const validateWorkerEnv = validateEnvWith(WorkerEnv);
