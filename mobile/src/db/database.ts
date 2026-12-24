import * as SQLite from 'expo-sqlite';
import { SCHEMA, SCHEMA_VERSION, MIGRATIONS } from './schema';

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

async function init() {
  const db = await SQLite.openDatabaseAsync('medtrack.db');
  await db.execAsync('PRAGMA foreign_keys = ON;'); // à chaque ouverture

  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  const current = row?.user_version ?? 0;

  if (current === 0) {
    // première installation : schéma complet à jour
    await db.withTransactionAsync(async () => {
      await db.execAsync(SCHEMA);
    });
  } else {
    // base existante : on rejoue les migrations manquantes dans l'ordre
    for (let v = current + 1; v <= SCHEMA_VERSION; v++) {
      const sql = MIGRATIONS[v];
      if (!sql) throw new Error(`Migration SQLite manquante pour la version ${v}`);
      await db.withTransactionAsync(async () => {
        await db.execAsync(sql);
      });
    }
  }
  await db.execAsync(`PRAGMA user_version = ${SCHEMA_VERSION};`);
  return db;
}

// Une seule connexion partagée par toute l'appli
export function openDb() {
  if (!dbPromise) dbPromise = init();
  return dbPromise;
}