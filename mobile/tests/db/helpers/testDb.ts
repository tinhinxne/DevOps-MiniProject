import Database from 'better-sqlite3';

// Même API que expo-sqlite (celle utilisée par sync.ts et database.ts), sur SQLite en mémoire
export function creerBaseTest() {
  const raw = new Database(':memory:');
  raw.pragma('foreign_keys = ON');
  return {
    raw,
    execAsync: async (sql: string) => {
      raw.exec(sql);
    },
    runAsync: async (sql: string, params: unknown[] = []) => {
      const r = raw.prepare(sql).run(...params);
      return { changes: r.changes, lastInsertRowId: Number(r.lastInsertRowid) };
    },
    getAllAsync: async (sql: string, params: unknown[] = []) => raw.prepare(sql).all(...params),
    getFirstAsync: async (sql: string, params: unknown[] = []) =>
      raw.prepare(sql).get(...params) ?? null,
    withTransactionAsync: async (fn: () => Promise<void>) => {
      raw.exec('BEGIN');
      try {
        await fn();
        raw.exec('COMMIT');
      } catch (e) {
        raw.exec('ROLLBACK');
        throw e;
      }
    },
  };
}
export type BaseTest = ReturnType<typeof creerBaseTest>;