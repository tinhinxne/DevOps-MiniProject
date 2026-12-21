const { authHeader, makeClient, repondre, appel, requetes, erreurPg } = require('./helpers');

jest.mock('../src/db', () => ({ query: jest.fn(), connect: jest.fn() }));
jest.mock('../src/lib/acces', () => ({
  ...jest.requireActual('../src/lib/acces'),
  patientAutorise: jest.fn(),
  noteAutorisee: jest.fn(),
}));

const request = require('supertest');
const pool = require('../src/db');
const { patientAutorise, noteAutorisee } = require('../src/lib/acces');
const app = require('../src/app');

const ligne = {
  id: 'n1',
  patient_id: 3,
  rendez_vous_id: 'r1',
  type: 'QUESTION',
  contenu: 'Quel dosage ?',
  fait: false,
  date_creation: '2026-12-01T10:00:00.000Z',
};
const attendu = {
  id: 'n1',
  patientId: 3,
  rendezVousId: 'r1',
  type: 'QUESTION',
  contenu: 'Quel dosage ?',
  fait: false,
  dateCreation: '2026-12-01T10:00:00.000Z',
};

const creer = (body) => request(app).post('/notes').set(authHeader()).send(body);

let client;
let erreurConsole;
beforeAll(() => {
  erreurConsole = jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterAll(() => erreurConsole.mockRestore());

beforeEach(() => {
  pool.connect.mockReset();
  patientAutorise.mockReset();
  noteAutorisee.mockReset();
  client = makeClient();
  pool.connect.mockResolvedValue(client);
  repondre(client, []);
});

describe('401 sans token', () => {
  it.each([
    ['get', '/notes'],
    ['post', '/notes'],
    ['patch', '/notes/n1'],
    ['delete', '/notes/n1'],
  ])('%s %s', async (methode, url) => {
    const res = await request(app)[methode](url);
    expect(res.status).toBe(401);
  });
});

describe('GET /notes', () => {
  it('403 si le patient n’est pas autorisé', async () => {
    patientAutorise.mockResolvedValue(null);
    const res = await request(app).get('/notes?patientId=3').set(authHeader());
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('PATIENT_NON_AUTORISE');
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('200 liste les notes du patient, au format de l’API', async () => {
    patientAutorise.mockResolvedValue(3);
    repondre(client, [['FROM note WHERE patient_id', { rows: [ligne] }]]);

    const res = await request(app).get('/notes?patientId=3').set(authHeader('AIDANT'));

    expect(res.status).toBe(200);
    expect(res.body.notes).toEqual([attendu]);
    expect(patientAutorise).toHaveBeenCalledWith(client, 1, '3', 'AIDANT');
    expect(appel(client, 'FROM note')[1]).toEqual([3]);
  });

  it('404 ID_INVALIDE si l’identifiant n’est pas un UUID', async () => {
    patientAutorise.mockRejectedValue(erreurPg('22P02'));
    const res = await request(app).get('/notes?patientId=abc').set(authHeader());
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('ID_INVALIDE');
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('500 sur une erreur inattendue', async () => {
    patientAutorise.mockRejectedValue(new Error('boom'));
    const res = await request(app).get('/notes?patientId=3').set(authHeader());
    expect(res.status).toBe(500);
    expect(res.body.code).toBe('ERREUR_SERVEUR');
  });
});

describe('POST /notes : validation', () => {
  it('400 TYPE_INVALIDE', async () => {
    const res = await creer({ patientId: 3, type: 'AUTRE', contenu: 'x' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('TYPE_INVALIDE');
  });

  it('400 TYPE_INVALIDE sans corps', async () => {
    const res = await request(app).post('/notes').set(authHeader());
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('TYPE_INVALIDE');
  });

  it.each([['vide', ''], ['que des espaces', '   '], ['absent', undefined]])(
    '400 CONTENU_MANQUANT (contenu %s)',
    async (_nom, contenu) => {
      const res = await creer({ patientId: 3, type: 'MEMO', contenu });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('CONTENU_MANQUANT');
    },
  );

  it('n’ouvre aucune connexion quand la validation échoue', async () => {
    await creer({ patientId: 3, type: 'AUTRE', contenu: 'x' });
    expect(pool.connect).not.toHaveBeenCalled();
  });
});

describe('POST /notes : création', () => {
  it('403 si le patient n’est pas autorisé', async () => {
    patientAutorise.mockResolvedValue(null);
    const res = await creer({ patientId: 3, type: 'MEMO', contenu: 'x' });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('PATIENT_NON_AUTORISE');
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('201 MEMO : pas de rattachement à un rendez-vous', async () => {
    patientAutorise.mockResolvedValue(3);
    repondre(client, [['INSERT INTO note', { rows: [{ ...ligne, type: 'MEMO', rendez_vous_id: null }] }]]);

    const res = await creer({ patientId: 3, type: 'MEMO', contenu: '  Penser à l’ordonnance ' });

    expect(res.status).toBe(201);
    expect(res.body.note.type).toBe('MEMO');
    expect(client.query).toHaveBeenCalledTimes(1);
    expect(appel(client, 'INSERT INTO note')[1]).toEqual([null, 3, null, 'MEMO', 'Penser à l’ordonnance']); // ✅
  });

  it('201 QUESTION : rattachée au rendez-vous demandé', async () => {
    patientAutorise.mockResolvedValue(3);
    repondre(client, [
      ['id = $1 AND patient_id = $2', { rows: [{ id: 'r7' }] }],
      ['INSERT INTO note', { rows: [ligne] }],
    ]);

    const res = await creer({ patientId: 3, type: 'QUESTION', contenu: 'Quel dosage ?', rendezVousId: 'r7' });

    expect(res.status).toBe(201);
    expect(res.body.note).toEqual(attendu);
    expect(appel(client, 'id = $1 AND patient_id = $2')[1]).toEqual(['r7', 3]);
    expect(appel(client, 'INSERT INTO note')[1]).toEqual([null, 3, 'r7', 'QUESTION', 'Quel dosage ?']); // ✅
  });

  it('201 QUESTION sans rendez-vous demandé : prend le prochain rendez-vous', async () => {
    patientAutorise.mockResolvedValue(3);
    repondre(client, [
      ['date_rdv > now()', { rows: [{ id: 'r2' }] }],
      ['INSERT INTO note', { rows: [ligne] }],
    ]);

    const res = await creer({ patientId: 3, type: 'QUESTION', contenu: 'Quel dosage ?' });

    expect(res.status).toBe(201);
    expect(appel(client, 'INSERT INTO note')[1][2]).toBe('r2'); // ✅
  });

  it('201 QUESTION sans aucun rendez-vous à venir : rendez_vous_id nul', async () => {
    patientAutorise.mockResolvedValue(3);
    repondre(client, [['INSERT INTO note', { rows: [{ ...ligne, rendez_vous_id: null }] }]]);

    const res = await creer({ patientId: 3, type: 'QUESTION', contenu: 'Quel dosage ?' });

    expect(res.status).toBe(201);
    expect(appel(client, 'INSERT INTO note')[1][2]).toBeNull(); // ✅
    expect(res.body.note.rendezVousId).toBeNull();
  });

  it('tronque le contenu à 1000 caractères', async () => {
    patientAutorise.mockResolvedValue(3);
    repondre(client, [['INSERT INTO note', { rows: [ligne] }]]);

    await creer({ patientId: 3, type: 'MEMO', contenu: 'a'.repeat(1500) });

    expect(appel(client, 'INSERT INTO note')[1][4]).toHaveLength(1000); // ✅
  });

  it('500 si l’insertion échoue', async () => {
    patientAutorise.mockResolvedValue(3);
    repondre(client, [['INSERT INTO note', new Error('boom')]]);

    const res = await creer({ patientId: 3, type: 'MEMO', contenu: 'x' });

    expect(res.status).toBe(500);
    expect(res.body.code).toBe('ERREUR_SERVEUR');
    expect(client.release).toHaveBeenCalledTimes(1);
  });
});

describe('PATCH /notes/:id', () => {
  const cocher = (body) => request(app).patch('/notes/n1').set(authHeader()).send(body);

  it.each([['absent', {}], ['texte', { fait: 'true' }], ['nombre', { fait: 1 }]])(
    '400 FAIT_INVALIDE (fait %s)',
    async (_nom, body) => {
      const res = await cocher(body);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('FAIT_INVALIDE');
    },
  );

  it('404 NOTE_INTROUVABLE si la note n’existe pas ou n’est pas accessible', async () => {
    noteAutorisee.mockResolvedValue(null);
    const res = await cocher({ fait: true });
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('NOTE_INTROUVABLE');
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('200 coche la question', async () => {
    noteAutorisee.mockResolvedValue(ligne);
    repondre(client, [['UPDATE note', { rows: [{ ...ligne, fait: true }] }]]);

    const res = await cocher({ fait: true });

    expect(res.status).toBe(200);
    expect(res.body.note.fait).toBe(true);
    expect(noteAutorisee).toHaveBeenCalledWith(client, 1, 'n1', 'PATIENT');
    expect(appel(client, 'UPDATE note')[1]).toEqual([true, 'n1']);
  });

  it('200 décoche la question', async () => {
    noteAutorisee.mockResolvedValue({ ...ligne, fait: true });
    repondre(client, [['UPDATE note', { rows: [ligne] }]]);

    const res = await cocher({ fait: false });

    expect(res.status).toBe(200);
    expect(appel(client, 'UPDATE note')[1]).toEqual([false, 'n1']);
  });

  it('404 ID_INVALIDE si l’identifiant n’est pas un UUID', async () => {
    noteAutorisee.mockRejectedValue(erreurPg('22P02'));
    const res = await cocher({ fait: true });
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('ID_INVALIDE');
  });

  it('500 sur une erreur inattendue', async () => {
    noteAutorisee.mockRejectedValue(new Error('boom'));
    const res = await cocher({ fait: true });
    expect(res.status).toBe(500);
    expect(res.body.code).toBe('ERREUR_SERVEUR');
  });
});

describe('DELETE /notes/:id', () => {
  const supprimer = () => request(app).delete('/notes/n1').set(authHeader());

  it('404 NOTE_INTROUVABLE', async () => {
    noteAutorisee.mockResolvedValue(null);
    const res = await supprimer();
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('NOTE_INTROUVABLE');
    expect(requetes(client)).toEqual([]);
  });

  it('204 supprime la note', async () => {
    noteAutorisee.mockResolvedValue(ligne);
    const res = await supprimer();
    expect(res.status).toBe(204);
    expect(appel(client, 'DELETE FROM note')[1]).toEqual(['n1']);
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('500 si la suppression échoue', async () => {
    noteAutorisee.mockResolvedValue(ligne);
    repondre(client, [['DELETE FROM note', new Error('boom')]]);
    const res = await supprimer();
    expect(res.status).toBe(500);
    expect(res.body.code).toBe('ERREUR_SERVEUR');
  });
});