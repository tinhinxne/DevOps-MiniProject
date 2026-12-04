require('./helpers');

jest.mock('../src/db', () => ({ query: jest.fn(), connect: jest.fn() }));

const request = require('supertest');
const app = require('../src/app');

describe('Routes protégées : accès sans token', () => {
  it.each([
    '/patients',
    '/ordonnances',
    '/traitements',
    '/profile',
    '/medical',
    '/notes',
    '/rendez-vous',
    '/prises',
    '/prises/historique',
  ])('GET %s renvoie 401', async (chemin) => {
    const res = await request(app).get(chemin);
    expect(res.status).toBe(401);
  });
});