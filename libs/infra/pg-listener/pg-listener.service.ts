import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Client } from 'pg';
import type { Env } from '@app/common/config/env.js';

const RECONNECT_MS = 2000;
const CHANNEL_NAME = /^[a-z_][a-z0-9_]*$/;

type Handler = (payload: string) => void;

/**
 * Listens to Postgres channels (LISTEN / NOTIFY).
 *
 * Prisma cannot listen, so this keeps one open connection with the `pg` package.
 * A channel only sends messages while the connection is open, so after a
 * lost connection it connects again and listens to all channels again.
 * Messages sent while it was disconnected are lost.
 */
@Injectable()
export class PgListenerService implements OnModuleDestroy {
  private readonly logger = new Logger(PgListenerService.name);
  private readonly handlers = new Map<string, Handler[]>();
  private client?: Client;
  private timer?: NodeJS.Timeout;
  private stopped = false;

  constructor(private readonly config: ConfigService<Env, true>) {}

  /** Calls `handler` with the message of every NOTIFY on `channel`. */
  listen(channel: string, handler: Handler): void {
    if (!CHANNEL_NAME.test(channel)) {
      throw new Error(`Invalid channel name: ${channel}`);
    }
    this.handlers.set(channel, [
      ...(this.handlers.get(channel) ?? []),
      handler,
    ]);
    if (this.client) {
      void this.client
        .query(`LISTEN ${channel}`)
        .catch((error: Error) => this.logger.error(error.message));
    } else if (!this.timer) {
      void this.connect();
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.client?.end().catch(() => undefined);
  }

  private async connect(): Promise<void> {
    this.timer = undefined;
    if (this.stopped) return;

    const client = new Client({
      connectionString: this.config.get('DATABASE_URL', { infer: true }),
    });
    client.on('notification', ({ channel, payload }) => {
      for (const handler of this.handlers.get(channel) ?? []) {
        handler(payload ?? '');
      }
    });
    // An error or a closed connection ends here: connect again.
    client.on('error', (error) => this.logger.error(error.message));
    client.once('end', () => this.reconnect(client));

    try {
      await client.connect();
      for (const channel of this.handlers.keys()) {
        await client.query(`LISTEN ${channel}`);
      }
      this.client = client;
      this.logger.log(`Listening to ${[...this.handlers.keys()].join(', ')}`);
    } catch (error) {
      this.logger.error((error as Error).message);
      client.removeAllListeners('end');
      await client.end().catch(() => undefined);
      this.reconnect(client);
    }
  }

  private reconnect(client: Client): void {
    if (this.client === client) this.client = undefined;
    if (this.stopped || this.timer) return;
    this.timer = setTimeout(() => void this.connect(), RECONNECT_MS);
  }
}
