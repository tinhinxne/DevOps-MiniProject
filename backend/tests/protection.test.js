require('./helpers');

jest.mock('../src/db', () => ({ query: jest.fn(), connect: jest.fn() }));

const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../src/app');

describe('Routes protégées : accès sans token', () => {
  it.each([
    '/patients',
    '/ordonnances',
    '/traitements',
    '/profile',
    '/profile/export', 
    '/medical',
    '/medical/rapport',
    '/notes',
    '/rendez-vous',
    '/prises',
    '/prises/historique',
  ])('GET %s renvoie 401', async (chemin) => {
    const res = await request(app).get(chemin);
    expect(res.status).toBe(401);
  });
  
});
describe('Routes protégées : tokens refusés', () => {
  const get = (token) => request(app).get('/patients').set('Authorization', `Bearer ${token}`);

  it('401 avec un token sans rôle (ancien token)', async () => {
    const res = await get(jwt.sign({ sub: 1 }, process.env.JWT_SECRET));
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('TOKEN_INVALIDE');
  });

  it('401 avec un token signé avec un autre secret', async () => {
    const res = await get(jwt.sign({ sub: 1, role: 'PATIENT' }, 'autre-secret'));
    expect(res.status).toBe(401);
  });

  it('401 avec un token expiré', async () => {
    const res = await get(jwt.sign({ sub: 1, role: 'PATIENT' }, process.env.JWT_SECRET, { expiresIn: -10 }));
    expect(res.status).toBe(401);
  });

  it('401 avec un token signé en HS512 (seul HS256 est accepté)', async () => {
    const res = await get(
      jwt.sign({ sub: 1, role: 'PATIENT' }, process.env.JWT_SECRET, { algorithm: 'HS512' })
    );
    expect(res.status).toBe(401);
  });
});
describe('POST /aidants/invitations : authentification', () => {
  const corps = { prenom: 'Karim', contact: 'karim@test.com', canal: 'EMAIL' };

  it('401 sans token', async () => {
    const res = await request(app).post('/aidants/invitations').send(corps);
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('TOKEN_INVALIDE');
  });

  it('401 avec un token sans rôle (ancien format)', async () => {
    const res = await request(app)
      .post('/aidants/invitations')
      .set('Authorization', `Bearer ${jwt.sign({ sub: 1 }, process.env.JWT_SECRET)}`)
      .send(corps);
    expect(res.status).toBe(401);
  });
});