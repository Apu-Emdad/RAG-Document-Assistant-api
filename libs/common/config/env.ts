import 'reflect-metadata';
import { IsIn, IsUrl } from 'class-validator';

/**
 * Variables used by both apps (API and worker).
 * Each app adds its own in its own env class.
 */
export class Env {
  @IsIn(['development', 'test', 'production'])
  NODE_ENV: 'development' | 'test' | 'production' = 'development';

  @IsUrl({ protocols: ['postgres', 'postgresql'], require_tld: false })
  DATABASE_URL: string;
}
