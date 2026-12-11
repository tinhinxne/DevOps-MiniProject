const { authHeader } = require('./helpers');

jest.mock('../src/lib/mailer', () => ({ sendMail: jest.fn() }));
jest.mock('../src/db', () => ({ query: jest.fn(), connect: jest.fn() }));

const request = require('supertest');
const bcrypt = require('bcryptjs');
const pool = require('../src/db');
const app = require('../src/app');

beforeEach(() => {
  pool.query.mockReset();
  pool.connect.mockReset();
});

const MDP_ACTUEL = 'ancienmotdepasse';
const corps = (extra = {}) => ({ currentPassword: MDP_ACTUEL, newPassword: 'nouveaumotdepasse', ...extra });

describe('POST /auth/change-password', () => {
  it('401 sans token', async () => {
    const res = await request(app).post('/auth/change-password').send(corps());
    expect(res.status).toBe(401);
    expect(pool.query).not.toHaveBeenCalled();
  });

  it.each([
    ['currentPassword manquant', { currentPassword: undefined }, 'CHAMPS_MANQUANTS'],
    ['newPassword manquant', { newPassword: undefined }, 'CHAMPS_MANQUANTS'],
    ['newPassword qui n’est pas une chaîne', { newPassword: 12345678 }, 'CHAMPS_MANQUANTS'],
    ['newPassword trop court', { newPassword: 'court' }, 'MDP_COURT'],
    ['newPassword de plus de 72 octets', { newPassword: 'a'.repeat(73) }, 'MDP_LONG'],
    ['newPassword identique à l’actuel', { newPassword: MDP_ACTUEL }, 'MDP_IDENTIQUE'],
  ])('400 : %s', async (_nom, extra, code) => {
    const res = await request(app)
      .post('/auth/change-password')
      .set(authHeader('PATIENT'))
      .send(corps(extra));
    expect(res.status).toBe(400);
    expect(res.body.code).toBe(code);
    expect(pool.query).not.toHaveBeenCalled();
  });

  it('400 MDP_ACTUEL_INCORRECT si le mot de passe actuel est faux (pas de modification)', async () => {
    pool.query.mockResolvedValueOnce({ rows: [{ mdp_hash: bcrypt.hashSync('autre-mot-de-passe', 4) }] });
    const res = await request(app)
      .post('/auth/change-password')
      .set(authHeader('PATIENT'))
      .send(corps());
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('MDP_ACTUEL_INCORRECT');
    expect(pool.query).toHaveBeenCalledTimes(1); // seulement le SELECT
  });

  it('401 TOKEN_INVALIDE si le compte n’existe plus', async () => {
    pool.query.mockResolvedValueOnce({ rows: [] });
    const res = await request(app)
      .post('/auth/change-password')
      .set(authHeader('AIDANT'))
      .send(corps());
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('TOKEN_INVALIDE');
  });

  it.each(['PATIENT', 'AIDANT'])('200 dans l’espace %s : nouveau hash enregistré, code de reset supprimé', async (role) => {
    pool.query
      .mockResolvedValueOnce({ rows: [{ mdp_hash: bcrypt.hashSync(MDP_ACTUEL, 4) }] }) // SELECT
      .mockResolvedValueOnce({ rowCount: 1 }) // UPDATE
      .mockResolvedValueOnce({ rowCount: 0 }); // DELETE reset_mdp
    const res = await request(app)
      .post('/auth/change-password')
      .set(authHeader(role))
      .send(corps());
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });

    const [sqlUpdate, paramsUpdate] = pool.query.mock.calls[1];
    expect(sqlUpdate).toContain('UPDATE utilisateur SET mdp_hash');
    expect(paramsUpdate[1]).toBe(1); // id du token
    expect(paramsUpdate[0]).not.toBe('nouveaumotdepasse'); // jamais en clair
    expect(bcrypt.compareSync('nouveaumotdepasse', paramsUpdate[0])).toBe(true);
    expect(pool.query.mock.calls[2][0]).toContain('DELETE FROM reset_mdp');
  });

  it('500 si la base échoue', async () => {
    pool.query.mockRejectedValueOnce(new Error('db down'));
    const res = await request(app)
      .post('/auth/change-password')
      .set(authHeader('PATIENT'))
      .send(corps());
    expect(res.status).toBe(500);
    expect(res.body.code).toBe('ERREUR_SERVEUR');
  });
});