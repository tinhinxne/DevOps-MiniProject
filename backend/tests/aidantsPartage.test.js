jest.mock('../src/db', () => ({ query: jest.fn(), connect: jest.fn() }));
jest.mock('../src/lib/mailer', () => ({ sendMail: jest.fn() }));
process.env.JWT_SECRET = 'secret-test';

const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../src/app');
const pool = require('../src/db');
const { sendMail } = require('../src/lib/mailer');

const auth = `Bearer ${jwt.sign({ sub: 'u1', role: 'PATIENT' }, process.env.JWT_SECRET)}`;
const ID = '11111111-1111-4111-8111-111111111111';
const moi = { patient_id: 'p1', prenom: 'Ali', email: 'ali@t.dz', partage_proches: true };
const client = { query: jest.fn(), release: jest.fn() };

beforeEach(() => {
  jest.resetAllMocks();
  pool.connect.mockResolvedValue(client);
});

// Ordre des requêtes : BEGIN, fiche, aidants, insertion, COMMIT/ROLLBACK
const preparer = ({ fiche = moi, aidants = [{ contact: 's@t.dz' }], insere = 1 } = {}) =>
  client.query
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ rows: fiche ? [fiche] : [] })
    .mockResolvedValueOnce({ rows: aidants, rowCount: aidants.length })
    .mockResolvedValueOnce({ rowCount: insere })
    .mockResolvedValue({});

const envoyer = (body = { id: ID, contenu: 'salut' }) =>
  request(app).post('/aidants/messages').set('Authorization', auth).send(body);

test('GET /aidants/partage : faux par défaut', async () => {
  pool.query.mockResolvedValue({ rows: [] });
  const res = await request(app).get('/aidants/partage').set('Authorization', auth);
  expect(res.body).toEqual({ partage: false });
});

test('PUT /aidants/partage : coupe l’alerte', async () => {
  pool.query.mockResolvedValue({ rows: [] });
  const res = await request(app).put('/aidants/partage').set('Authorization', auth).send({ partage: false });
  expect(res.status).toBe(200);
  expect(pool.query.mock.calls[0][1]).toEqual(['u1', false]);
});

test('PUT /aidants/partage : valeur invalide', async () => {
  const res = await request(app).put('/aidants/partage').set('Authorization', auth).send({ partage: 'non' });
  expect(res.status).toBe(400);
});

test('message envoyé aux aidants acceptés', async () => {
  preparer();
  const res = await envoyer();
  expect(res.status).toBe(201);
  expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({ bcc: ['s@t.dz'] }));
});

test('même id : pas de second e-mail', async () => {
  preparer({ insere: 0 });
  const res = await envoyer();
  expect(res.status).toBe(200);
  expect(sendMail).not.toHaveBeenCalled();
});

test.each([
  ['fiche absente', { fiche: null }, 404],
  ['partage coupé', { fiche: { ...moi, partage_proches: false } }, 409],
  ['aucun aidant', { aidants: [] }, 409],
])('message refusé : %s', async (_, cas, statut) => {
  preparer(cas);
  expect((await envoyer()).status).toBe(statut);
  expect(sendMail).not.toHaveBeenCalled();
});

test('message vide : 400', async () => {
  expect((await envoyer({ id: ID, contenu: ' ' })).status).toBe(400);
});

test('échec SMTP : 502 et ROLLBACK', async () => {
  preparer();
  sendMail.mockRejectedValue(new Error('smtp'));
  expect((await envoyer()).status).toBe(502);
  expect(client.query).toHaveBeenCalledWith('ROLLBACK');
});
