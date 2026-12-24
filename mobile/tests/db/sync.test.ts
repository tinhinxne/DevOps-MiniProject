import { creerBaseTest } from './helpers/testDb';
import type { BaseTest } from './helpers/testDb';

let mockDb: BaseTest;

jest.mock('@/db/database', () => ({ openDb: () => Promise.resolve(mockDb) }));
jest.mock('expo-crypto', () => ({ randomUUID: () => require('crypto').randomUUID() }));
jest.mock('@react-native-community/netinfo', () => ({ addEventListener: jest.fn() }));
jest.mock('@/utils/datetime', () => ({ formatShortDate: () => '01/01' }));
jest.mock('@/utils/prises', () => ({ enregistrerPrise: jest.fn(), listerPrises: jest.fn() }));
jest.mock('@/utils/api', () => {
  class ApiError extends Error {
    status: number;
    code?: string;
    constructor(message: string, status: number, code?: string) {
      super(message);
      this.status = status;
      this.code = code;
    }
  }
  return {
    ApiError,
    getSession: jest.fn(),
    getSelectedPatient: jest.fn(),
    creerNote: jest.fn(),
    cocherNote: jest.fn(),
    supprimerNote: jest.fn(),
    // utilisés par sync.ts mais pas par ces tests
    getMyProfile: jest.fn(),
    getPatientsSuivis: jest.fn(),
    listerMedecins: jest.fn(),
    listerNotes: jest.fn(),
    listerRendezVous: jest.fn(),
    listerTraitements: jest.fn(),
    prochainRendezVous: jest.fn(),
    creerRendezVous: jest.fn(),
    modifierTraitement: jest.fn(),
    supprimerTraitement: jest.fn(),
  };
});

import { SCHEMA } from '@/db/schema';
import * as api from '@/utils/api';
import {
  cocherNoteLocale,
  compterNonEnvoyees,
  creerNoteLocale,
  lireNotesLocal,
  pousserEnAttente,
  supprimerNoteLocale,
} from '@/db/sync';

const { ApiError } = api;
const m = api as unknown as Record<string, jest.Mock>;

// laisse finir les « void pousserEnAttente() » lancés en arrière-plan
const flush = () => new Promise((r) => setTimeout(r, 0));
const ops = () => mockDb.raw.prepare('SELECT operation, etat FROM operation_sync ORDER BY rowid').all() as {
  operation: string;
  etat: string;
}[];

beforeEach(async () => {
  mockDb = creerBaseTest();
  mockDb.raw.exec(SCHEMA);
  mockDb.raw.exec(`
    INSERT INTO utilisateur (id, nom_util, prenom, email) VALUES ('u1','sonia','Sonia','s@test.dz');
    INSERT INTO patient (id, utilisateur_id, nom, prenom) VALUES ('p1','u1','B','Sonia');
  `);
  jest.clearAllMocks();
  m.getSession.mockResolvedValue({ userId: 'u1', role: 'PATIENT' });
  m.getSelectedPatient.mockResolvedValue({ id: 'p1', nom: 'B', prenom: 'Sonia' });
  // par défaut : réseau coupé, donc les opérations restent dans la file
  const coupe = new ApiError('réseau', 0, 'RESEAU');
  m.creerNote.mockRejectedValue(coupe);
  m.cocherNote.mockRejectedValue(coupe);
  m.supprimerNote.mockRejectedValue(coupe);
});

describe('empiler (via les fonctions locales)', () => {
  it('une création hors ligne ajoute une opération CREATE en attente', async () => {
    await creerNoteLocale({ type: 'MEMO', contenu: 'x' });
    await flush();
    expect(ops()).toEqual([{ operation: 'CREATE', etat: 'EN_ATTENTE' }]);
  });

  it('plusieurs cochages de suite ne laissent qu\'une opération', async () => {
    const n = await creerNoteLocale({ type: 'MEMO', contenu: 'x' });
    await flush();
    await cocherNoteLocale(n.id, true);
    await cocherNoteLocale(n.id, false);
    await flush();
    expect(ops().map((o) => o.operation)).toEqual(['CREATE']); // UPDATE fusionné dans le CREATE
  });

  it('créer puis supprimer hors ligne : rien ne part au serveur', async () => {
    const n = await creerNoteLocale({ type: 'MEMO', contenu: 'x' });
    await flush();
    await supprimerNoteLocale(n.id);
    await flush();
    expect(ops()).toEqual([]);
  });

  it('supprimer une note déjà connue du serveur ajoute un DELETE', async () => {
    mockDb.raw.exec(
      "INSERT INTO note (id, patient_id, type, contenu) VALUES ('n1','p1','MEMO','déjà là')",
    );
    await supprimerNoteLocale('n1');
    await flush();
    expect(ops()).toEqual([{ operation: 'DELETE', etat: 'EN_ATTENTE' }]);
  });
});

describe('pousserEnAttente', () => {
  const mettreEnFile = async () => {
    await creerNoteLocale({ type: 'MEMO', contenu: 'x' });
    await flush();
    m.creerNote.mockClear(); // on ignore l'envoi automatique en arrière-plan
  };

  it('succès : l\'opération est envoyée puis retirée de la file', async () => {
    await mettreEnFile();
    m.creerNote.mockResolvedValue({});
    await pousserEnAttente();
    expect(m.creerNote).toHaveBeenCalledTimes(1);
    expect(ops()).toEqual([]);
  });

  it('réseau coupé (0) : l\'opération reste EN_ATTENTE', async () => {
    await mettreEnFile();
    await pousserEnAttente();
    expect(ops()).toEqual([{ operation: 'CREATE', etat: 'EN_ATTENTE' }]);
  });

  it.each([401, 408, 429, 500, 503])('erreur %i : on réessaiera plus tard', async (code) => {
    await mettreEnFile();
    m.creerNote.mockRejectedValue(new ApiError('x', code));
    await pousserEnAttente();
    expect(ops()).toEqual([{ operation: 'CREATE', etat: 'EN_ATTENTE' }]);
  });

  it.each([400, 403, 409])('refus %i : l\'opération passe en ERREUR et est conservée', async (code) => {
    await mettreEnFile();
    m.creerNote.mockRejectedValue(new ApiError('refus', code));
    await pousserEnAttente();
    expect(ops()).toEqual([{ operation: 'CREATE', etat: 'ERREUR' }]);
  });

  it('un refus n\'empêche pas d\'envoyer l\'opération suivante', async () => {
    await mettreEnFile(); // CREATE note 1
    await creerNoteLocale({ type: 'QUESTION', contenu: 'y' }); // CREATE note 2
    await flush();
    m.creerNote.mockClear();
    m.creerNote
      .mockRejectedValueOnce(new ApiError('refus', 400))
      .mockResolvedValueOnce({});
    await pousserEnAttente();
    expect(ops()).toEqual([{ operation: 'CREATE', etat: 'ERREUR' }]);
    expect(m.creerNote).toHaveBeenCalledTimes(2);
  });

  it('une coupure réseau arrête l\'envoi : l\'opération suivante n\'est pas tentée', async () => {
    await mettreEnFile();
    await creerNoteLocale({ type: 'QUESTION', contenu: 'y' });
    await flush();
    m.creerNote.mockClear();
    await pousserEnAttente(); // creerNote rejette avec status 0
    expect(m.creerNote).toHaveBeenCalledTimes(1);
    expect(ops()).toHaveLength(2);
  });

  it('supprimer une note déjà supprimée côté serveur (404) compte comme un succès', async () => {
    mockDb.raw.exec(
      "INSERT INTO note (id, patient_id, type, contenu) VALUES ('n1','p1','MEMO','x')",
    );
    await supprimerNoteLocale('n1');
    await flush();
    m.supprimerNote.mockRejectedValue(new ApiError('absent', 404));
    await pousserEnAttente();
    expect(ops()).toEqual([]);
  });
});

describe('lecture hors ligne', () => {
  it('une note créée hors ligne est lisible en local', async () => {
    await creerNoteLocale({ type: 'MEMO', contenu: 'hors ligne' });
    await flush();

    const notes = await lireNotesLocal('p1');
    expect(notes).toHaveLength(1);
  });

  it('compte les actions non envoyées', async () => {
    await creerNoteLocale({ type: 'MEMO', contenu: 'x' });
    await flush();

    expect(await compterNonEnvoyees()).toBeGreaterThan(0);
  });
});