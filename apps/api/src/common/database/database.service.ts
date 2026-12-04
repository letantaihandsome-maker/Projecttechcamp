import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';

export interface DbSessionContext {
  userId?: number | string | null;
  role?: string;
  branchId?: number | string;
}

@Injectable()
export class DatabaseService implements OnModuleInit, OnModuleDestroy {
  private pool: Pool;
  private reportPool: Pool;

  onModuleInit(): void {
    const appUrl =
      process.env.DATABASE_APP_URL ||
      process.env.DATABASE_URL ||
      'postgresql://postgres:postgres_dev_password@localhost:5432/rental_ecommerce';

    const reportUrl = process.env.DATABASE_REPORT_URL || appUrl;

    this.pool = new Pool({
      connectionString: appUrl,
      max: 25,
      idleTimeoutMillis: 30000,
    });
    this.reportPool = new Pool({
      connectionString: reportUrl,
      max: 10,
      idleTimeoutMillis: 30000,
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool?.end();
    await this.reportPool?.end();
  }

  async query<T extends QueryResultRow = any>(
    text: string,
    params: unknown[] = [],
  ): Promise<QueryResult<T>> {
    return this.pool.query<T>(text, params);
  }

  async queryReport<T extends QueryResultRow = any>(
    text: string,
    params: unknown[] = [],
  ): Promise<QueryResult<T>> {
    return this.reportPool.query<T>(text, params);
  }

  /**
   * Executes work inside a PostgreSQL transaction and sets transaction-local
   * RLS variables using set_config(..., true) so pooled connections never leak state.
   */
  async withTransaction<T>(
    ctx: DbSessionContext,
    fn: (client: PoolClient) => Promise<T>,
    isolation: 'READ COMMITTED' | 'SERIALIZABLE' = 'READ COMMITTED',
  ): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query(`BEGIN ISOLATION LEVEL ${isolation}`);
      await client.query(
        `SELECT set_config('app.current_user_id', $1, true),
                set_config('app.current_role', $2, true),
                set_config('app.current_branch_id', $3, true)`,
        [
          ctx.userId != null ? String(ctx.userId) : '',
          ctx.role ?? 'SYSTEM',
          ctx.branchId != null ? String(ctx.branchId) : '1',
        ],
      );
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }
}
