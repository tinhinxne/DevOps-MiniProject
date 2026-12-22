import { creerBaseTest } from './helpers/testDb';
import type { BaseTest } from './helpers/testDb';
import { MIGRATIONS, SCHEMA, SCHEMA_VERSION } from '@/db/schema';

const colonnes = (db: BaseTest, table: string) =>
  (db.raw.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name).sort();

// Les 5 tables que les migrations 2 et 3 modifient, dans leur état « version 1 »
const V1 = `
  CREATE TABLE medecin (id TEXT PRIMARY KEY, patient_id TEXT, nom TEXT NOT NULL, specialite TEXT, telephone TEXT, adresse TEXT);
  CREATE TABLE ordonnance (id TEXT PRIMARY KEY, patient_id TEXT, date_emission TEXT, photo_url TEXT, date_expiration TEXT);
  CREATE TABLE proche_notifie (id TEXT PRIMARY KEY, patient_id TEXT, prenom TEXT NOT NULL, contact TEXT NOT NULL,
    canal TEXT NOT NULL CHECK (canal IN ('EMAIL','WHATSAPP')), relation TEXT);
  CREATE TABLE rendez_vous (id TEXT PRIMARY KEY, patient_id TEXT, medecin_id TEXT, date_rdv TEXT NOT NULL, lieu TEXT,
    notes TEXT, rappel_actif INTEGER NOT NULL DEFAULT 1);
  CREATE TABLE note (id TEXT PRIMARY KEY, patient_id TEXT, rendez_vous_id TEXT,
    type TEXT NOT NULL, contenu TEXT NOT NULL, date_creation TEXT);
`;
const TABLES_MIGREES = ['medecin', 'ordonnance', 'proche_notifie', 'rendez_vous', 'note'];

describe('schema.ts', () => {
  it('le schéma complet s\'exécute sans erreur', () => {
    const db = creerBaseTest();
    expect(() => db.raw.exec(SCHEMA)).not.toThrow();
  });

  it('il y a une migration pour chaque version de 2 à SCHEMA_VERSION', () => {
    for (let v = 2; v <= SCHEMA_VERSION; v++) expect(MIGRATIONS[v]).toBeTruthy();
  });

  it('migrer une base v1 donne les mêmes colonnes que le schéma neuf (anti-oubli de migration)', () => {
    const neuf = creerBaseTest();
    neuf.raw.exec(SCHEMA);
    const migree = creerBaseTest();
    migree.raw.exec(V1);
    for (let v = 2; v <= SCHEMA_VERSION; v++) migree.raw.exec(MIGRATIONS[v]);
    for (const t of TABLES_MIGREES) expect(colonnes(migree, t)).toEqual(colonnes(neuf, t));
  });

  it('les contraintes CHECK refusent une valeur invalide (prise PRISE sans date)', () => {
    const db = creerBaseTest();
    db.raw.exec(SCHEMA);
    db.raw.exec(`
      INSERT INTO utilisateur (id,nom_util,prenom,email) VALUES ('u','a','a','a@a');
      INSERT INTO patient (id,nom,prenom) VALUES ('p','n','p');
      INSERT INTO medicament (id,nom_commercial) VALUES ('m','Doliprane');
      INSERT INTO traitement (id,patient_id,medicament_id,date_debut) VALUES ('t','p','m','2026-01-01');
    `);
    expect(() =>
      db.raw.exec("INSERT INTO prise (id,traitement_id,date_prevue,statut) VALUES ('x','t','2026-01-01T08:00:00Z','PRIS')"),
    ).toThrow();
  });
});

describe('database.ts (init)', () => {
  let db: BaseTest;
  const charger = () => {
    jest.resetModules(); // dbPromise est un singleton de module
    jest.doMock('expo-sqlite', () => ({ openDatabaseAsync: async () => db }));
    return require('@/db/database') as typeof import('@/db/database');
  };
  const version = () => (db.raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;

  beforeEach(() => {
    db = creerBaseTest();
  });

  it('première installation : crée le schéma complet et fixe user_version', async () => {
    await charger().openDb();
    expect(colonnes(db, 'note')).toContain('fait');
    expect(version()).toBe(SCHEMA_VERSION);
  });

  it('base en version 2 : rejoue seulement la migration 3', async () => {
    db.raw.exec(V1);
    db.raw.exec(MIGRATIONS[2]);
    db.raw.exec('PRAGMA user_version = 2');
    await charger().openDb();
    expect(colonnes(db, 'rendez_vous')).toContain('rappel_le');
    expect(version()).toBe(SCHEMA_VERSION);
  });

  it('base déjà à jour : rien n\'est rejoué', async () => {
    db.raw.exec(SCHEMA);
    db.raw.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    await expect(charger().openDb()).resolves.toBeDefined();
  });

  it('migration manquante : l\'ouverture échoue avec un message clair', async () => {
    db.raw.exec(SCHEMA);
    db.raw.exec('PRAGMA user_version = 3');
    jest.resetModules();
    jest.doMock('expo-sqlite', () => ({ openDatabaseAsync: async () => db }));
    jest.doMock('@/db/schema', () => ({ SCHEMA: '', SCHEMA_VERSION: 4, MIGRATIONS: {} }));
    const { openDb } = require('@/db/database');
    await expect(openDb()).rejects.toThrow('Migration SQLite manquante pour la version 4');
    jest.dontMock('@/db/schema');
  });
});