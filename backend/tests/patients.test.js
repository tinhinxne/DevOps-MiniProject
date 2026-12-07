const { authHeader, makeClient, repondre } = require('./helpers');

jest.mock('../src/db', () => ({ query: jest.fn(), connect: jest.fn() }));

const request = require('supertest');
const pool = require('../src/db');
const app = require('../src/app');

beforeEach(() => {
  pool.query.mockReset();
  pool.connect.mockReset();
});

describe('/patients : réservé à l’espace AIDANT', () => {
  it.each([
    ['get', '/patients/suivis'],
    ['get', '/patients/suivis/1'],
    ['post', '/patients/suivis'],
  ])('403 ROLE_MANQUANT pour un token PATIENT sur %s %s', async (methode, chemin) => {
    const res = await request(app)[methode](chemin).set(authHeader('PATIENT'));
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('ROLE_MANQUANT');
    expect(pool.query).not.toHaveBeenCalled();
    expect(pool.connect).not.toHaveBeenCalled();
  });
});

describe('GET /patients/suivis', () => {
  it('200 : liste filtrée sur l’aidant du token', async () => {
    pool.query.mockResolvedValueOnce({
      rows: [{ id: 'p1', nom: 'Dupont', prenom: 'Léa', lien: 'ENFANT' }],
    });
    const res = await request(app).get('/patients/suivis').set(authHeader('AIDANT'));
    expect(res.status).toBe(200);
    expect(res.body.patients).toHaveLength(1);
    expect(pool.query.mock.calls[0][1]).toEqual([1]);
  });
});

describe('GET /patients/suivis/:id', () => {
  it('200 pour un patient suivi par cet aidant', async () => {
    pool.query.mockResolvedValueOnce({
      rows: [{ id: 'p1', nom: 'Dupont', prenom: 'Léa', lien: 'ENFANT' }],
    });
    const res = await request(app).get('/patients/suivis/p1').set(authHeader('AIDANT'));
    expect(res.status).toBe(200);
    expect(res.body.patient.id).toBe('p1');
  });

  it('404 pour le patient d’un autre aidant (isolation)', async () => {
    pool.query.mockResolvedValueOnce({ rows: [] });
    const res = await request(app).get('/patients/suivis/p-autre').set(authHeader('AIDANT'));
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('PATIENT_INTROUVABLE');
    expect(pool.query.mock.calls[0][0]).toContain('a.utilisateur_id = $1');
    expect(pool.query.mock.calls[0][1]).toEqual([1, 'p-autre']);
  });

  it('404 si l’identifiant est mal formé', async () => {
    pool.query.mockRejectedValueOnce(Object.assign(new Error('uuid'), { code: '22P02' }));
    const res = await request(app).get('/patients/suivis/pas-un-uuid').set(authHeader('AIDANT'));
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('PATIENT_INTROUVABLE');
  });

  it('500 si la base plante', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    pool.query.mockRejectedValueOnce(new Error('db down'));
    const res = await request(app).get('/patients/suivis/p1').set(authHeader('AIDANT'));
    expect(res.status).toBe(500);
    expect(res.body.code).toBe('ERREUR_SERVEUR');
    spy.mockRestore();
  });
});

describe('POST /patients/suivis', () => {
  const corps = { patients: [{ nom: 'Dupont', prenom: 'Léa', lien: 'ENFANT' }] };

  it('400 si la liste de patients est vide', async () => {
    const res = await request(app)
      .post('/patients/suivis')
      .set(authHeader('AIDANT'))
      .send({ patients: [] });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('PATIENTS_INVALIDES');
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it('400 si le lien est invalide', async () => {
    const res = await request(app)
      .post('/patients/suivis')
      .set(authHeader('AIDANT'))
      .send({ patients: [{ nom: 'Dupont', prenom: 'Léa', lien: 'COUSIN' }] });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('PATIENTS_INVALIDES');
  });

  it('403 si le compte n’a plus l’espace AIDANT en base (et annule la transaction)', async () => {
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    repondre(client, [['SELECT 1 FROM utilisateur_role', { rows: [], rowCount: 0 }]]);
    const res = await request(app).post('/patients/suivis').set(authHeader('AIDANT')).send(corps);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('ROLE_MANQUANT');
    expect(client.query).toHaveBeenCalledWith('ROLLBACK');
    expect(client.release).toHaveBeenCalled();
  });

  it('201 + patients créés', async () => {
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    repondre(client, [
      ['SELECT 1 FROM utilisateur_role', { rows: [{}], rowCount: 1 }],
      ['INSERT INTO patient', { rows: [{ id: 'p9', nom: 'Dupont', prenom: 'Léa' }] }],
    ]);
    const res = await request(app).post('/patients/suivis').set(authHeader('AIDANT')).send(corps);
    expect(res.status).toBe(201);
    expect(res.body.patients[0]).toEqual({ id: 'p9', nom: 'Dupont', prenom: 'Léa', lien: 'ENFANT' });
    expect(client.query).toHaveBeenCalledWith('COMMIT');
    expect(client.release).toHaveBeenCalled();
  });

  it('500 et annulation si une requête échoue', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    repondre(client, [
      ['SELECT 1 FROM utilisateur_role', { rows: [{}], rowCount: 1 }],
      ['INSERT INTO patient', new Error('boom')],
    ]);
    const res = await request(app).post('/patients/suivis').set(authHeader('AIDANT')).send(corps);
    expect(res.status).toBe(500);
    expect(client.query).toHaveBeenCalledWith('ROLLBACK');
    expect(client.release).toHaveBeenCalled();
    spy.mockRestore();
  });
});