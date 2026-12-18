import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';

export async function openStore({ file, databaseUrl }) {
  let query;
  let close;
  if (databaseUrl) {
    const { Pool } = await import('pg');
    const pool = new Pool({ connectionString: databaseUrl });
    query = (sql, ...params) => {
      let index = 0;
      return pool.query(sql.replaceAll('?', () => '$' + ++index), params).then(result => result.rows);
    };
    close = () => pool.end();
  } else {
    const { DatabaseSync } = await import('node:sqlite');
    if (file !== ':memory:') await mkdir(dirname(file), { recursive: true });
    const db = new DatabaseSync(file);
    db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');
    query = async (sql, ...params) => db.prepare(sql).all(...params);
    close = () => db.close();
  }

  for (const statement of [
    `CREATE TABLE IF NOT EXISTS help_requests (
      id TEXT PRIMARY KEY, senior TEXT NOT NULL, kind TEXT NOT NULL, source TEXT NOT NULL,
      message TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('pending','accepted','completed')),
      created_at TEXT NOT NULL, accepted_at TEXT, completed_at TEXT, note TEXT,
      latitude REAL, longitude REAL, accuracy REAL, sample INT NOT NULL DEFAULT 0
    )`,
    `CREATE UNIQUE INDEX IF NOT EXISTS one_open_sos_per_senior ON help_requests(senior)
      WHERE kind = 'help' AND status <> 'completed' AND sample = 0`,
    `CREATE TABLE IF NOT EXISTS request_followups (
      request_id TEXT PRIMARY KEY REFERENCES help_requests(id), created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS records (
      id TEXT PRIMARY KEY, senior TEXT NOT NULL, kind TEXT NOT NULL, created_at TEXT NOT NULL,
      payload TEXT NOT NULL
    )`,
    'CREATE INDEX IF NOT EXISTS records_by_kind ON records(kind, senior, created_at)',
  ]) await query(statement);
  return { query, close };
}
