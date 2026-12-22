const { authHeader, makeClient, repondre } = require('./helpers');

jest.mock('../src/db', () => ({ query: jest.fn(), connect: jest.fn() }));
jest.mock('../src/lib/acces', () => ({
  ...jest.requireActual('../src/lib/acces'),
  patientAutorise: jest.fn(),
}));

const request = require('supertest');
const pool = require('../src/db');
const { patientAutorise } = require('../src/lib/acces');
const app = require('../src/app');

const HEURE = 3600 * 1000;
const demain = new Date(Date.now() + 24 * HEURE).toISOString();
const apresDemain = new Date(Date.now() + 48 * HEURE).toISOString();
const base = { dateRdv: demain, medecin: 'Dr Benali' };

const ligne = {
  id: 9,
  patient_id: 3,
  date_rdv: demain,
  medecin_nom: 'Dr Benali',
  specialite: null,
  rappel: null,
  rappel_jour: null,
  rappel_heure: null,
  rappel_le: null,
  lieu: null,
};

const poster = (body) => request(app).post('/rendez-vous').set(authHeader()).send(body);

beforeEach(() => {
  pool.connect.mockReset();
  patientAutorise.mockReset();
});

describe('POST /rendez-vous : validation', () => {
  it('401 sans token', async () => {
    const res = await request(app).get('/rendez-vous');
    expect(res.status).toBe(401);
  });

  it('400 si la date est invalide', async () => {
    const res = await poster({ ...base, dateRdv: 'nimporte quoi' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('DATE_INVALIDE');
  });

  it('400 si la date est dans le passé', async () => {
    const res = await poster({ ...base, dateRdv: '2020-01-01T10:00:00Z' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('DATE_PASSEE');
  });

  it('400 si le médecin est manquant', async () => {
    const res = await poster({ dateRdv: demain });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('MEDECIN_MANQUANT');
  });

  it('400 si le jour du rappel est invalide', async () => {
    const res = await poster({ ...base, rappelJour: 'SEMAINE' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('RAPPEL_INVALIDE');
  });

  it('400 si l’heure du rappel est invalide', async () => {
    const res = await poster({ ...base, rappelJour: '1J', rappelHeure: '25:99' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('RAPPEL_HEURE_INVALIDE');
  });

  it('400 si la date du rappel est invalide', async () => {
    const res = await poster({ ...base, rappelJour: '1J', rappelHeure: '09:00', rappelLe: 'abc' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('RAPPEL_DATE_INVALIDE');
  });

  it('400 si le rappel est dans le passé', async () => {
    const res = await poster({
      ...base,
      rappelJour: '1J',
      rappelHeure: '09:00',
      rappelLe: '2020-01-01T09:00:00Z',
    });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('RAPPEL_PASSE');
  });

  it('400 si le rappel est après le rendez-vous', async () => {
    const res = await poster({
      ...base,
      rappelJour: '1J',
      rappelHeure: '09:00',
      rappelLe: apresDemain,
    });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('RAPPEL_APRES_RDV');
  });
});

describe('POST /rendez-vous : création', () => {
  it('403 si le patient n’est pas autorisé', async () => {
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    patientAutorise.mockResolvedValue(null);
    const res = await poster({ ...base, patientId: 3 });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('PATIENT_NON_AUTORISE');
    expect(client.release).toHaveBeenCalled();
  });

  it('201 et renvoie le rendez-vous créé', async () => {
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    patientAutorise.mockResolvedValue(3);
    repondre(client, [
      ['SELECT id FROM medecin', { rows: [{ id: 5 }] }],
      ['INSERT INTO rendez_vous', { rows: [{ id: 9 }] }],
      ['WHERE r.id', { rows: [ligne] }],
    ]);
    const res = await poster({ ...base, patientId: 3 });
    expect(res.status).toBe(201);
    expect(res.body.rendezVous.id).toBe(9);
    expect(res.body.rendezVous.medecin).toBe('Dr Benali');
    expect(res.body.rendezVous.patientId).toBe(3);
    expect(client.release).toHaveBeenCalled();
  });

  it('construit le texte du rappel (« La veille à 09:00 »)', async () => {
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    patientAutorise.mockResolvedValue(3);
    repondre(client, [
      ['SELECT id FROM medecin', { rows: [{ id: 5 }] }],
      ['INSERT INTO rendez_vous', { rows: [{ id: 9 }] }],
      ['WHERE r.id', { rows: [ligne] }],
    ]);
    const res = await poster({
      ...base,
      patientId: 3,
      rappelJour: '1J',
      rappelHeure: '09:00',
      rappelLe: new Date(Date.now() + 12 * HEURE).toISOString(),
    });
    expect(res.status).toBe(201);
    const insertion = client.query.mock.calls.find(([sql]) =>
      sql.includes('INSERT INTO rendez_vous')
    );
       expect(insertion[1][4]).toBe('La veille à 09:00');
    expect(insertion[1][5]).toBe('1J');
    expect(insertion[1][6]).toBe('09:00');
  });
});

describe('GET /rendez-vous', () => {
  it('403 si le patient n’est pas autorisé', async () => {
    pool.connect.mockResolvedValue(makeClient());
    patientAutorise.mockResolvedValue(null);
    const res = await request(app).get('/rendez-vous?patientId=3').set(authHeader());
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('PATIENT_NON_AUTORISE');
  });

  it('200 avec la liste des rendez-vous du patient', async () => {
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    patientAutorise.mockResolvedValue(3);
    repondre(client, [['WHERE r.patient_id', { rows: [ligne] }]]);
    const res = await request(app).get('/rendez-vous?patientId=3').set(authHeader());
    expect(res.status).toBe(200);
    expect(res.body.rendezVous).toHaveLength(1);
    expect(res.body.rendezVous[0].medecin).toBe('Dr Benali');
  });

  it('404 si l’identifiant du patient est mal formé', async () => {
    pool.connect.mockResolvedValue(makeClient());
    patientAutorise.mockRejectedValue(Object.assign(new Error('bad id'), { code: '22P02' }));
    const res = await request(app).get('/rendez-vous?patientId=abc').set(authHeader());
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('PATIENT_INTROUVABLE');
  });

  it('500 si la base plante', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    pool.connect.mockResolvedValue(makeClient());
    patientAutorise.mockRejectedValue(new Error('boom'));
    const res = await request(app).get('/rendez-vous?patientId=3').set(authHeader());
    expect(res.status).toBe(500);
    expect(res.body.code).toBe('ERREUR_SERVEUR');
    spy.mockRestore();
  });
});

describe('GET /rendez-vous/prochain', () => {
  it('200 avec le prochain rendez-vous', async () => {
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    patientAutorise.mockResolvedValue(3);
    repondre(client, [['LIMIT 1', { rows: [ligne] }]]);
    const res = await request(app).get('/rendez-vous/prochain?patientId=3').set(authHeader());
    expect(res.status).toBe(200);
    expect(res.body.rendezVous.id).toBe(9);
  });

  it('200 avec null s’il n’y a aucun rendez-vous à venir', async () => {
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    patientAutorise.mockResolvedValue(3);
    repondre(client, [['LIMIT 1', { rows: [] }]]);
    const res = await request(app).get('/rendez-vous/prochain?patientId=3').set(authHeader());
    expect(res.status).toBe(200);
    expect(res.body.rendezVous).toBeNull();
  });
});