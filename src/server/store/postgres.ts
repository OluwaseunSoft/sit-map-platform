import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from 'pg';

const MIGRATIONS_DIRECTORY = join(dirname(fileURLToPath(import.meta.url)), '../../../migrations');
const MIGRATION_LOCK_ID = 0x5349544d4150;

export interface PostgresDatabase {
  query<T extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: unknown[],
  ): Promise<QueryResult<T>>;
  transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

function checksum(contents: string): string {
  return createHash('sha256').update(contents).digest('hex');
}

async function applyMigrations(client: PoolClient): Promise<void> {
  await client.query(`
    CREATE TABLE IF NOT EXISTS sitmap_schema_migrations (
      name text PRIMARY KEY,
      checksum char(64) NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_ID]);

  try {
    const files = (await readdir(MIGRATIONS_DIRECTORY))
      .filter((name) => /^\d+_[a-z0-9_-]+\.sql$/.test(name))
      .sort();

    for (const name of files) {
      const contents = await readFile(join(MIGRATIONS_DIRECTORY, name), 'utf8');
      const digest = checksum(contents);
      const existing = await client.query<{ checksum: string }>(
        'SELECT checksum FROM sitmap_schema_migrations WHERE name = $1',
        [name],
      );
      if (existing.rowCount) {
        if (existing.rows[0].checksum.trim() !== digest) {
          throw new Error(`Applied migration ${name} has changed; create a new migration instead.`);
        }
        continue;
      }

      await client.query('BEGIN');
      try {
        await client.query(contents);
        await client.query(
          'INSERT INTO sitmap_schema_migrations (name, checksum) VALUES ($1, $2)',
          [name, digest],
        );
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    }
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_ID]);
  }
}

export async function connectPostgres(connectionString: string): Promise<PostgresDatabase> {
  if (!connectionString.trim()) {
    throw new Error('SITMAP_DATASTORE_URL must be a PostgreSQL connection string.');
  }

  const pool = new Pool({
    connectionString,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    application_name: 'sitmap-api',
  });

  try {
    const client = await pool.connect();
    try {
      await client.query('SELECT 1');
      await applyMigrations(client);
    } finally {
      client.release();
    }
  } catch (error) {
    await pool.end();
    throw new Error(
      `Could not connect to the configured PostgreSQL datastore or apply migrations: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }

  return {
    query: (text, values) => pool.query(text, values),
    async transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await work(client);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

export interface StoredRecord {
  id: string;
}

/** JSONB-backed repository for stores whose domain invariants live in code. */
export class PostgresRecordRepository<T extends StoredRecord> {
  private readonly database: PostgresDatabase;
  private readonly storeName: string;

  constructor(
    database: PostgresDatabase,
    storeName: string,
  ) {
    this.database = database;
    this.storeName = storeName;
  }

  async get(id: string): Promise<T | undefined> {
    const result = await this.database.query<{ payload: T }>(
      'SELECT payload FROM sitmap_records WHERE store_name = $1 AND record_id = $2',
      [this.storeName, id],
    );
    return result.rows[0]?.payload;
  }

  async list(): Promise<T[]> {
    const result = await this.database.query<{ payload: T }>(
      'SELECT payload FROM sitmap_records WHERE store_name = $1 ORDER BY created_at, record_id',
      [this.storeName],
    );
    return result.rows.map((row) => row.payload);
  }

  async put(record: T): Promise<void> {
    await this.database.query(
      `INSERT INTO sitmap_records (store_name, record_id, payload)
       VALUES ($1, $2, $3::jsonb)
       ON CONFLICT (store_name, record_id)
       DO UPDATE SET payload = EXCLUDED.payload, updated_at = now()`,
      [this.storeName, record.id, JSON.stringify(record)],
    );
  }

  async delete(id: string): Promise<void> {
    await this.database.query(
      'DELETE FROM sitmap_records WHERE store_name = $1 AND record_id = $2',
      [this.storeName, id],
    );
  }
}
