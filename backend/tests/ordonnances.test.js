const fs = require('fs');
const os = require('os');
const path = require('path');
const { authHeader, makeClient, repondre, appel, requetes, erreurPg } = require('./helpers');

// Dossier d'envoi jetable : à définir AVANT de charger l'application (lu au chargement de la route)
const DOSSIER = fs.mkdtempSync(path.join(os.tmpdir(), 'meditrack-ordo-'));
process.env.UPLOAD_DIR = DOSSIER;

jest.mock('../src/db', () => ({ query: jest.fn(), connect: jest.fn() }));
jest.mock('../src/lib/acces', () => ({
  ...jest.requireActual('../src/lib/acces'),
  patientAutorise: jest.fn(),
  ordonnanceAutorisee: jest.fn(),
}));

const request = require('supertest');
const pool = require('../src/db');
const { patientAutorise, ordonnanceAutorisee } = require('../src/lib/acces');
const app = require('../src/app');

const MEDECIN = '3f2b8c1e-5a4d-4c3b-9e8f-1a2b3c4d5e6f';

// Faux fichiers : seuls l'en-tête (JPEG / PNG) et la taille (≥ 100 octets) sont contrôlés
const image = (entete) => Buffer.concat([Buffer.from(entete), Buffer.alloc(200)]);
const PNG = image([0x89, 0x50, 0x4e, 0x47]);
const JPG = image([0xff, 0xd8, 0xff]);

const ligne = {
  id: 'o1',
  patient_id: 3,
  date_emission: '2026-12-01',
  date_expiration: '2027-01-01',
  photo_url: 'ordo.png',
  titre: 'Bilan annuel',
  note: null,
  medecin_id: MEDECIN,
  medecin_nom: 'Dr Amrani',
};
const sortie = {
  id: 'o1',
  patientId: 3,
  dateEmission: '2026-12-01',
  dateExpiration: '2027-01-01',
  photoUrl: '/ordonnances/o1/photo',
  titre: 'Bilan annuel',
  note: null,
  medecinId: MEDECIN,
  medecinNom: 'Dr Amrani',
};

const valide = { patientId: 3, medecinId: MEDECIN, imageBase64: PNG.toString('base64') };
const creer = (body) => request(app).post('/ordonnances').set(authHeader()).send(body);
const fichiers = () => fs.readdirSync(DOSSIER).sort();

let client;
let erreurConsole;
beforeAll(() => {
  erreurConsole = jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterAll(() => {
  erreurConsole.mockRestore();
  fs.rmSync(DOSSIER, { recursive: true, force: true });
});

beforeEach(() => {
  pool.connect.mockReset();
  patientAutorise.mockReset();
  ordonnanceAutorisee.mockReset();
  client = makeClient();
  pool.connect.mockResolvedValue(client);
  repondre(client, []);
});

describe('401 sans token', () => {
  it.each([
    ['post', '/ordonnances'],
    ['get', '/ordonnances'],
    ['get', '/ordonnances/o1'],
    ['get', '/ordonnances/o1/photo'],
    ['delete', '/ordonnances/o1'],
  ])('%s %s', async (methode, url) => {
    const res = await request(app)[methode](url);
    expect(res.status).toBe(401);
  });
});

describe('POST /ordonnances : validation', () => {
  it.each([
    ['image absente', { ...valide, imageBase64: undefined }],
    ['image trop petite', { ...valide, imageBase64: Buffer.alloc(50, 0xff).toString('base64') }],
    ['format non reconnu (ni JPEG ni PNG)', { ...valide, imageBase64: Buffer.alloc(200, 1).toString('base64') }],
  ])('400 IMAGE_INVALIDE (%s)', async (_nom, body) => {
    const res = await creer(body);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('IMAGE_INVALIDE');
  });

  it.each([
    ['émission', { dateEmission: '01/12/2026' }],
    ['expiration', { dateExpiration: 'demain' }],
  ])('400 DATE_INVALIDE (date d’%s)', async (_nom, dates) => {
    const res = await creer({ ...valide, ...dates });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('DATE_INVALIDE');
  });

  it('400 DATES_INCOHERENTES si l’expiration précède l’émission', async () => {
    const res = await creer({ ...valide, dateEmission: '2026-12-10', dateExpiration: '2026-12-01' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('DATES_INCOHERENTES');
  });

  it.each([['absent', undefined], ['pas un UUID', '12']])('400 MEDECIN_REQUIS (médecin %s)', async (_nom, medecinId) => {
    const res = await creer({ ...valide, medecinId });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('MEDECIN_REQUIS');
  });

  it('n’ouvre aucune connexion et n’écrit aucun fichier quand la validation échoue', async () => {
    const avant = fichiers();
    await creer({ ...valide, medecinId: undefined });
    expect(pool.connect).not.toHaveBeenCalled();
    expect(fichiers()).toEqual(avant);
  });
});

describe('POST /ordonnances : création', () => {
  it('403 si le patient n’est pas autorisé', async () => {
    patientAutorise.mockResolvedValue(null);
    const avant = fichiers();

    const res = await creer(valide);

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('PATIENT_NON_AUTORISE');
    expect(fichiers()).toEqual(avant);
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('400 MEDECIN_INVALIDE si le médecin n’appartient pas à ce patient', async () => {
    patientAutorise.mockResolvedValue(3);
    const avant = fichiers();

    const res = await creer(valide);

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('MEDECIN_INVALIDE');
    expect(appel(client, 'FROM medecin')[1]).toEqual([MEDECIN, 3]);
    expect(fichiers()).toEqual(avant);
  });

  it('201 enregistre la photo PNG sur le disque et l’ordonnance en base', async () => {
    patientAutorise.mockResolvedValue(3);
    repondre(client, [
      ['FROM medecin', { rowCount: 1, rows: [{}] }],
      ['INSERT INTO ordonnance', { rows: [ligne] }],
    ]);
    const avant = fichiers();

    const res = await creer({
      ...valide,
      dateEmission: '2026-12-01',
      dateExpiration: '2027-01-01',
      titre: '  Bilan annuel ',
      note: ' à renouveler ',
    });

    expect(res.status).toBe(201);
    expect(res.body.ordonnance).toEqual(sortie);

    const [, params] = appel(client, 'INSERT INTO ordonnance');

    const [, patientId, emission, expiration, fichier, titre, note, medecinId] = params;
    expect([patientId, emission, expiration, titre, note, medecinId]).toEqual([
      3, '2026-12-01', '2027-01-01', 'Bilan annuel', 'à renouveler', MEDECIN,
    ]);
    expect(fichier).toMatch(/^[0-9a-f-]{36}\.png$/);
    expect(fichiers()).toHaveLength(avant.length + 1);
    expect(fs.readFileSync(path.join(DOSSIER, fichier))).toEqual(PNG);
  });

  it('201 accepte une image JPEG envoyée en data URI', async () => {
    patientAutorise.mockResolvedValue(3);
    repondre(client, [
      ['FROM medecin', { rowCount: 1, rows: [{}] }],
      ['INSERT INTO ordonnance', { rows: [ligne] }],
    ]);

    const res = await creer({ ...valide, imageBase64: `data:image/jpeg;base64,${JPG.toString('base64')}` });

    expect(res.status).toBe(201);
    const fichier = appel(client, 'INSERT INTO ordonnance')[1][4];
    expect(fichier).toMatch(/\.jpg$/);
    expect(fs.readFileSync(path.join(DOSSIER, fichier))).toEqual(JPG);
  });

  it('dates, titre et note facultatifs : valeurs nulles ; titre et note tronqués', async () => {
    patientAutorise.mockResolvedValue(3);
    repondre(client, [
      ['FROM medecin', { rowCount: 1, rows: [{}] }],
      ['INSERT INTO ordonnance', { rows: [ligne] }],
    ]);

    await creer(valide);
    let [, params] = appel(client, 'INSERT INTO ordonnance');
    expect([params[2], params[3], params[5], params[6]]).toEqual([null, null, null, null]);

    client.query.mockClear();
    await creer({ ...valide, titre: 't'.repeat(150), note: 'n'.repeat(600) });
    [, params] = appel(client, 'INSERT INTO ordonnance');
    expect(params[5]).toHaveLength(100);
    expect(params[6]).toHaveLength(500);
  });

  it('404 PATIENT_INTROUVABLE si l’identifiant du patient est invalide', async () => {
    patientAutorise.mockRejectedValue(erreurPg('22P02'));
    const res = await creer(valide);
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('PATIENT_INTROUVABLE');
  });

  it('500 et supprime la photo déjà écrite si l’insertion échoue', async () => {
    patientAutorise.mockResolvedValue(3);
    repondre(client, [
      ['FROM medecin', { rowCount: 1, rows: [{}] }],
      ['INSERT INTO ordonnance', new Error('boom')],
    ]);
    const avant = fichiers();

    const res = await creer(valide);

    expect(res.status).toBe(500);
    expect(res.body.code).toBe('ERREUR_SERVEUR');
    expect(fichiers()).toEqual(avant);
    expect(client.release).toHaveBeenCalledTimes(1);
  });
});

describe('GET /ordonnances', () => {
  const lister = () => request(app).get('/ordonnances?patientId=3').set(authHeader('AIDANT'));

  it('403 si le patient n’est pas autorisé', async () => {
    patientAutorise.mockResolvedValue(null);
    const res = await lister();
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('PATIENT_NON_AUTORISE');
  });

  it('200 liste les ordonnances avec le nombre de médicaments', async () => {
    patientAutorise.mockResolvedValue(3);
    repondre(client, [['FROM ordonnance o', { rows: [{ ...ligne, nb_medicaments: 2 }] }]]);

    const res = await lister();

    expect(res.status).toBe(200);
    expect(res.body.ordonnances).toEqual([{ ...sortie, nbMedicaments: 2 }]);
    expect(patientAutorise).toHaveBeenCalledWith(client, 1, '3', 'AIDANT');
    expect(appel(client, 'FROM ordonnance o')[1]).toEqual([3]);
  });

  it('404 PATIENT_INTROUVABLE si l’identifiant est invalide', async () => {
    patientAutorise.mockRejectedValue(erreurPg('22P02'));
    const res = await lister();
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('PATIENT_INTROUVABLE');
  });

  it('500 sur une erreur inattendue', async () => {
    patientAutorise.mockRejectedValue(new Error('boom'));
    const res = await lister();
    expect(res.status).toBe(500);
    expect(res.body.code).toBe('ERREUR_SERVEUR');
    expect(client.release).toHaveBeenCalledTimes(1);
  });
});

describe('GET /ordonnances/:id/photo', () => {
  const voir = () => request(app).get('/ordonnances/o1/photo').set(authHeader());

  it('404 ORDONNANCE_INTROUVABLE si l’ordonnance n’est pas accessible', async () => {
    ordonnanceAutorisee.mockResolvedValue(null);
    const res = await voir();
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('ORDONNANCE_INTROUVABLE');
  });

  it('200 renvoie l’image', async () => {
    fs.writeFileSync(path.join(DOSSIER, 'ordo.png'), PNG);
    ordonnanceAutorisee.mockResolvedValue(ligne);

    const res = await voir();

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/image\/png/);
    expect(Buffer.isBuffer(res.body)).toBe(true);
    expect(res.body.equals(PNG)).toBe(true);
    expect(ordonnanceAutorisee).toHaveBeenCalledWith(client, 1, 'o1', 'PATIENT');
  });

  it('404 si le fichier a disparu du disque', async () => {
    ordonnanceAutorisee.mockResolvedValue({ ...ligne, photo_url: 'fichier-absent.png' });
    const res = await voir();
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('ORDONNANCE_INTROUVABLE');
  });

  it('404 si l’identifiant n’est pas un UUID', async () => {
    ordonnanceAutorisee.mockRejectedValue(erreurPg('22P02'));
    const res = await voir();
    expect(res.status).toBe(404);
  });

  it('500 sur une erreur inattendue', async () => {
    ordonnanceAutorisee.mockRejectedValue(new Error('boom'));
    const res = await voir();
    expect(res.status).toBe(500);
    expect(res.body.code).toBe('ERREUR_SERVEUR');
  });
});

describe('GET /ordonnances/:id', () => {
  const detail = () => request(app).get('/ordonnances/o1').set(authHeader());

  it('404 ORDONNANCE_INTROUVABLE', async () => {
    ordonnanceAutorisee.mockResolvedValue(null);
    const res = await detail();
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('ORDONNANCE_INTROUVABLE');
  });

  it('200 renvoie l’ordonnance et ses traitements', async () => {
    ordonnanceAutorisee.mockResolvedValue(ligne);
    const traitement = { id: 't1', dosage: '500 mg', frequence: '3/jour', duree_jours: 7, date_debut: '2026-12-01', nom_commercial: 'Doliprane' };
    repondre(client, [['FROM traitement t JOIN medicament', { rows: [traitement] }]]);

    const res = await detail();

    expect(res.status).toBe(200);
    expect(res.body.ordonnance).toEqual(sortie);
    expect(res.body.traitements).toEqual([traitement]);
    expect(appel(client, 'FROM traitement t JOIN medicament')[1]).toEqual(['o1']);
  });

  it('404 si l’identifiant n’est pas un UUID', async () => {
    ordonnanceAutorisee.mockRejectedValue(erreurPg('22P02'));
    const res = await detail();
    expect(res.status).toBe(404);
  });

  it('500 sur une erreur inattendue', async () => {
    ordonnanceAutorisee.mockRejectedValue(new Error('boom'));
    const res = await detail();
    expect(res.status).toBe(500);
    expect(res.body.code).toBe('ERREUR_SERVEUR');
  });
});

describe('DELETE /ordonnances/:id', () => {
  const supprimer = () => request(app).delete('/ordonnances/o1').set(authHeader());

  it('404 ORDONNANCE_INTROUVABLE', async () => {
    ordonnanceAutorisee.mockResolvedValue(null);
    const res = await supprimer();
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('ORDONNANCE_INTROUVABLE');
    expect(requetes(client)).toEqual([]);
  });

  it('204 supprime l’ordonnance en base et sa photo sur le disque', async () => {
    fs.writeFileSync(path.join(DOSSIER, 'a-supprimer.png'), PNG);
    ordonnanceAutorisee.mockResolvedValue({ ...ligne, photo_url: 'a-supprimer.png' });

    const res = await supprimer();

    expect(res.status).toBe(204);
    expect(appel(client, 'DELETE FROM ordonnance')[1]).toEqual(['o1']);
    expect(fichiers()).not.toContain('a-supprimer.png');
  });

  it('204 même si la photo n’existe déjà plus', async () => {
    ordonnanceAutorisee.mockResolvedValue({ ...ligne, photo_url: 'deja-partie.png' });
    const res = await supprimer();
    expect(res.status).toBe(204);
  });

  it('404 si l’identifiant n’est pas un UUID', async () => {
    ordonnanceAutorisee.mockRejectedValue(erreurPg('22P02'));
    const res = await supprimer();
    expect(res.status).toBe(404);
  });

  it('500 si la suppression échoue', async () => {
    ordonnanceAutorisee.mockResolvedValue(ligne);
    repondre(client, [['DELETE FROM ordonnance', new Error('boom')]]);
    const res = await supprimer();
    expect(res.status).toBe(500);
    expect(res.body.code).toBe('ERREUR_SERVEUR');
    expect(client.release).toHaveBeenCalledTimes(1);
  });
});