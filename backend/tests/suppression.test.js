const { authHeader, makeClient, repondre, requetes } = require('./helpers');

jest.mock('../src/lib/mailer', () => ({ sendMail: jest.fn() }));
jest.mock('../src/db', () => ({ query: jest.fn(), connect: jest.fn() }));

const request = require('supertest');
const pool = require('../src/db');
const app = require('../src/app');

const ID = '11111111-1111-1111-1111-111111111111';

beforeEach(() => {
  pool.query.mockReset();
  pool.connect.mockReset();
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

describe('DELETE /profile', () => {
  const supprimer = () => request(app).delete('/profile').set(authHeader());

  it('supprime le compte', async () => {
    const client = makeClient();
    repondre(client, [
      ['SELECT p.id FROM patient', { rows: [{ id: ID }] }],
      ['SELECT photo_url', { rows: [{ photo_url: 'absente.jpg' }, { photo_url: null }] }],
    ]);
    pool.connect.mockResolvedValue(client);

    const res = await supprimer();
    expect(res.status).toBe(204);
    expect(requetes(client)).toContain('COMMIT');
  });

  it('annule tout en cas d’erreur', async () => {
    const client = makeClient();
    repondre(client, [['DELETE FROM utilisateur', new Error('db down')]]);
    pool.connect.mockResolvedValue(client);

    const res = await supprimer();
    expect(res.status).toBe(500);
    expect(requetes(client)).toContain('ROLLBACK');
  });
});

describe('aidants', () => {
  const liste = () => request(app).get('/aidants').set(authHeader());
  const seuil = (v) => request(app).put('/aidants/seuil').set(authHeader()).send({ seuil: v });
  const retirer = (id = ID) => request(app).delete(`/aidants/${id}`).set(authHeader());

  it('liste les aidants et le seuil', async () => {
    pool.query
      .mockResolvedValueOnce({ rows: [{ id: ID, prenom: 'Amina' }] })
      .mockResolvedValueOnce({ rows: [{ seuil_oublis: 2 }] });
    const res = await liste();
    expect(res.status).toBe(200);
    expect(res.body.seuil).toBe(2);
  });

  it('seuil par défaut à 3', async () => {
    pool.query.mockResolvedValue({ rows: [] });
    const res = await liste();
    expect(res.body.seuil).toBe(3);
  });

  it('enregistre le seuil', async () => {
    pool.query.mockResolvedValue({ rows: [] });
    expect((await seuil(5)).status).toBe(200);
  });

  it('refuse un seuil invalide', async () => {
    expect((await seuil(0)).status).toBe(400);
  });

  it('retire un aidant', async () => {
    pool.query.mockResolvedValue({ rowCount: 1 });
    expect((await retirer()).status).toBe(204);
  });

  it('404 si aidant introuvable ou id invalide', async () => {
    pool.query.mockResolvedValue({ rowCount: 0 });
    expect((await retirer()).status).toBe(404);
    expect((await retirer('abc')).status).toBe(404);
  });

  it('500 si la base est en panne', async () => {
    pool.query.mockRejectedValue(new Error('db down'));
    expect((await liste()).status).toBe(500);
    expect((await seuil(5)).status).toBe(500);
    expect((await retirer()).status).toBe(500);
  });
});