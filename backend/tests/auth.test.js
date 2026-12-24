const { authHeader, makeClient, repondre } = require('./helpers');


jest.mock('../src/lib/mailer', () => ({ sendMail: jest.fn() }));
jest.mock('../src/db', () => ({ query: jest.fn(), connect: jest.fn() }));

const request = require('supertest');
const bcrypt = require('bcryptjs');
const pool = require('../src/db');
const app = require('../src/app');



const { sendMail } = require('../src/lib/mailer');

beforeEach(() => {
  pool.query.mockReset();
  pool.connect.mockReset();
});

describe('POST /auth/login', () => {
  it('400 si le rôle est invalide', async () => {
    const res = await request(app)
      .post('/auth/login')
      .send({ identifiant: 'a@b.com', password: 'x', role: 'ADMIN' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('ROLE_INVALIDE');
  });

  it('400 si identifiant ou mot de passe manquant', async () => {
    const res = await request(app).post('/auth/login').send({ role: 'PATIENT' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('CHAMPS_MANQUANTS');
  });

  it('401 si le compte n’existe pas', async () => {
    pool.query.mockResolvedValueOnce({ rows: [] });
    const res = await request(app)
      .post('/auth/login')
      .send({ identifiant: 'inconnu@test.com', password: 'whatever', role: 'PATIENT' });
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('IDENTIFIANTS_INVALIDES');
  });

  it('401 si le mot de passe est faux', async () => {
    const mdp_hash = bcrypt.hashSync('bonmotdepasse', 4);
    pool.query.mockResolvedValueOnce({ rows: [{ id: 1, mdp_hash }] });
    const res = await request(app)
      .post('/auth/login')
      .send({ identifiant: 'a@test.com', password: 'faux', role: 'PATIENT' });
    expect(res.status).toBe(401);
  });

  it('200 + token avec les bons identifiants', async () => {
    const mdp_hash = bcrypt.hashSync('bonmotdepasse', 4);
    pool.query
      .mockResolvedValueOnce({
        rows: [{ id: 1, nom_util: 'sonia', prenom: 'Sonia', email: 'a@test.com', mdp_hash }],
      })
      .mockResolvedValueOnce({ rows: [{ role: 'PATIENT' }] }) // rôles du compte
      .mockResolvedValueOnce({ rows: [{ id: 7 }] });          // fiche patient
    const res = await request(app)
      .post('/auth/login')
      .send({ identifiant: 'a@test.com', password: 'bonmotdepasse', role: 'PATIENT' });
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('token');
    expect(res.body.role).toBe('PATIENT');
    expect(res.body.patientId).toBe(7);
  });
});

describe('POST /auth/register (validation)', () => {
  it('400 si le rôle est invalide', async () => {
    const res = await request(app)
      .post('/auth/register')
      .send({ role: 'ADMIN', email: 'a@test.com', password: 'motdepasse123' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('ROLE_INVALIDE');
  });

  it('400 si l’email est invalide', async () => {
    const res = await request(app)
      .post('/auth/register')
      .send({ role: 'PATIENT', email: 'pas-un-email', password: 'motdepasse123' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('EMAIL_INVALIDE');
  });
});

describe('Routes protégées', () => {
  it('401 sur GET /auth/me sans token', async () => {
    const res = await request(app).get('/auth/me');
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('TOKEN_INVALIDE');
  });

  it('401 avec un token invalide', async () => {
    const res = await request(app).get('/auth/me').set('Authorization', 'Bearer abc.def.ghi');
    expect(res.status).toBe(401);
  });
});
const utilisateur = { id: 1, nom_util: 'sonia', prenom: 'Sonia', email: 'a@test.com' };
const corps = {
  role: 'PATIENT',
  nom_util: 'sonia_93',


  prenom: 'Sonia',
  email: 'a@test.com',
  password: 'motdepasse123',
};

describe('POST /auth/login (cas supplémentaires)', () => {
  it('normalise l’identifiant (espaces + minuscules)', async () => {
    pool.query.mockResolvedValueOnce({ rows: [] });
    await request(app)
      .post('/auth/login')
      .send({ identifiant: '  A@Test.COM ', password: 'x', role: 'PATIENT' });
    expect(pool.query.mock.calls[0][1]).toEqual(['a@test.com']);
  });

  it('403 si le compte n’a pas l’espace demandé', async () => {
    const mdp_hash = bcrypt.hashSync('bonmotdepasse', 4);
    pool.query
      .mockResolvedValueOnce({ rows: [{ ...utilisateur, mdp_hash }] })
      .mockResolvedValueOnce({ rows: [{ role: 'AIDANT' }] });
    const res = await request(app)
      .post('/auth/login')
      .send({ identifiant: 'a@test.com', password: 'bonmotdepasse', role: 'PATIENT' });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('ROLE_MANQUANT');
    expect(res.body.roles).toEqual(['AIDANT']);
  });

  it('500 si la base plante', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    pool.query.mockRejectedValueOnce(new Error('db down'));
    const res = await request(app)
      .post('/auth/login')
      .send({ identifiant: 'a@test.com', password: 'x', role: 'PATIENT' });
    expect(res.status).toBe(500);
    expect(res.body.code).toBe('ERREUR_SERVEUR');
    spy.mockRestore();
  });
});

describe('POST /auth/register (cas supplémentaires)', () => {
  it('400 si email ou mot de passe manquant', async () => {
    const res = await request(app).post('/auth/register').send({ role: 'PATIENT' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('CHAMPS_MANQUANTS');
  });

  it('400 si nom d’utilisateur / prénom manquants (et annule la transaction)', async () => {
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    repondre(client, [['SELECT * FROM utilisateur WHERE email', { rows: [] }]]);
    const res = await request(app)
      .post('/auth/register')
      .send({ role: 'PATIENT', email: 'a@test.com', password: 'motdepasse123' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('CHAMPS_MANQUANTS');
    expect(client.query).toHaveBeenCalledWith('ROLLBACK');
    expect(client.release).toHaveBeenCalled();
  });

  it('400 si le mot de passe est trop court', async () => {
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    repondre(client, [['SELECT * FROM utilisateur WHERE email', { rows: [] }]]);
    const res = await request(app)
      .post('/auth/register')
      .send({ ...corps, password: 'court' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('MDP_COURT');
  });

  it('400 si le nom d’utilisateur dépasse 50 caractères', async () => {
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    repondre(client, [['SELECT * FROM utilisateur WHERE email', { rows: [] }]]);
    const res = await request(app)
      .post('/auth/register')
      .send({ ...corps, nom_util: 'x'.repeat(51) });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('NOM_UTIL_LONG');
  });

  it('401 si le compte existe avec un autre mot de passe', async () => {
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    const mdp_hash = bcrypt.hashSync('bonmotdepasse', 4);
    repondre(client, [['SELECT * FROM utilisateur WHERE email', { rows: [{ id: 1, mdp_hash }] }]]);
    const res = await request(app).post('/auth/register').send(corps);
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('IDENTIFIANTS_INVALIDES');
  });

  it('409 si l’espace existe déjà pour ce compte', async () => {
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    const mdp_hash = bcrypt.hashSync('motdepasse123', 4);
    repondre(client, [
      ['SELECT * FROM utilisateur WHERE email', { rows: [{ id: 1, mdp_hash }] }],
      ['SELECT 1 FROM utilisateur_role', { rows: [{}], rowCount: 1 }],
    ]);
    const res = await request(app).post('/auth/register').send(corps);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('ROLE_DEJA_EXISTANT');
  });

  it('409 si le nom d’utilisateur ou l’email est déjà pris', async () => {
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    repondre(client, [
      ['SELECT * FROM utilisateur WHERE email', { rows: [] }],
      ['INSERT INTO utilisateur (', Object.assign(new Error('dup'), { code: '23505' })],
    ]);
    const res = await request(app).post('/auth/register').send(corps);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('IDENTIFIANT_PRIS');
  });

  it('201 + token pour une inscription PATIENT valide', async () => {
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    repondre(client, [
      ['SELECT * FROM utilisateur WHERE email', { rows: [] }],
      ['INSERT INTO utilisateur (', { rows: [utilisateur] }],
      ['INSERT INTO patient', { rows: [{ id: 7 }] }],
      ['SELECT id FROM patient', { rows: [{ id: 7 }] }],
    ]);
    const res = await request(app).post('/auth/register').send(corps);
    expect(res.status).toBe(201);
    expect(res.body).toHaveProperty('token');
    expect(res.body.role).toBe('PATIENT');
    expect(res.body.patientId).toBe(7);
    expect(client.query).toHaveBeenCalledWith('COMMIT');
    expect(client.release).toHaveBeenCalled();
  });
});

describe('POST /auth/add-role', () => {
  it('400 si le rôle est invalide', async () => {
    const res = await request(app)
      .post('/auth/add-role')
      .set(authHeader('PATIENT'))
      .send({ role: 'ADMIN' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('ROLE_INVALIDE');
  });

  it('401 sans token', async () => {
    const res = await request(app).post('/auth/add-role').send({ role: 'AIDANT' });
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('TOKEN_INVALIDE');
  });

  it('409 si l’espace existe déjà', async () => {
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    repondre(client, [
      ['SELECT * FROM utilisateur WHERE id', { rows: [utilisateur] }],
      ['SELECT 1 FROM utilisateur_role', { rows: [{}], rowCount: 1 }],
    ]);
    const res = await request(app)
      .post('/auth/add-role')
      .set(authHeader('PATIENT'))
      .send({ role: 'PATIENT' });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('ROLE_DEJA_EXISTANT');
  });

  it('201 quand on ajoute l’espace AIDANT', async () => {
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    repondre(client, [['SELECT * FROM utilisateur WHERE id', { rows: [utilisateur] }]]);
    const res = await request(app)
      .post('/auth/add-role')
      .set(authHeader('PATIENT'))
      .send({ role: 'AIDANT' });
    expect(res.status).toBe(201);
    expect(res.body.role).toBe('AIDANT');
    expect(res.body).toHaveProperty('token');
    expect(client.query).toHaveBeenCalledWith('COMMIT');
  });
});

describe('POST /auth/switch-role', () => {
  it('401 sans token', async () => {
    const res = await request(app).post('/auth/switch-role').send({ role: 'AIDANT' });
    expect(res.status).toBe(401);
  });

  it('400 si le rôle est invalide', async () => {
    const res = await request(app)
      .post('/auth/switch-role')
      .set(authHeader())
      .send({ role: 'ADMIN' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('ROLE_INVALIDE');
  });

  it('403 si le compte n’a pas cet espace', async () => {
    pool.query
      .mockResolvedValueOnce({ rows: [utilisateur] })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 });
    const res = await request(app)
      .post('/auth/switch-role')
      .set(authHeader('PATIENT'))
      .send({ role: 'AIDANT' });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('ROLE_MANQUANT');
  });

  it('200 + nouveau token quand l’espace existe', async () => {
    pool.query
      .mockResolvedValueOnce({ rows: [utilisateur] })
      .mockResolvedValueOnce({ rows: [{}], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [{ id: 7 }] });
    const res = await request(app)
      .post('/auth/switch-role')
      .set(authHeader('AIDANT'))
      .send({ role: 'PATIENT' });
    expect(res.status).toBe(200);
    expect(res.body.role).toBe('PATIENT');
    expect(res.body.patientId).toBe(7);
    expect(res.body).toHaveProperty('token');
  });
});

describe('GET /auth/me', () => {
  it('200 avec l’utilisateur, ses espaces et sa fiche patient', async () => {
    pool.query
      .mockResolvedValueOnce({ rows: [utilisateur] })
      .mockResolvedValueOnce({ rows: [{ role: 'PATIENT' }, { role: 'AIDANT' }] })
      .mockResolvedValueOnce({ rows: [{ id: 7 }] });
    const res = await request(app).get('/auth/me').set(authHeader('PATIENT'));
    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe('a@test.com');
    expect(res.body.roles).toEqual(['PATIENT', 'AIDANT']);
    expect(res.body.patient_id).toBe(7);
  });

  it('401 si l’utilisateur n’existe plus', async () => {
    pool.query.mockResolvedValueOnce({ rows: [] });
    const res = await request(app).get('/auth/me').set(authHeader());
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('TOKEN_INVALIDE');
  });
});



describe('POST /auth/forgot-password', () => {
  beforeEach(() => sendMail.mockClear());

  it('400 si identifiant manquant', async () => {
    const res = await request(app).post('/auth/forgot-password').send({});
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('CHAMPS_MANQUANTS');
  });

  it('200 sans envoyer de mail si le compte n’existe pas', async () => {
    pool.query.mockResolvedValueOnce({ rows: [] });
    const res = await request(app).post('/auth/forgot-password').send({ identifiant: 'inconnu@test.com' });
    expect(res.status).toBe(200);
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('200 et envoie un mail si le compte existe', async () => {
    pool.query
      .mockResolvedValueOnce({ rows: [{ id: 1, prenom: 'Sonia', email: 'a@test.com' }] })
      .mockResolvedValueOnce({ rows: [] }); // enregistrement du code
    const res = await request(app).post('/auth/forgot-password').send({ identifiant: 'a@test.com' });
    expect(res.status).toBe(200);
    expect(sendMail).toHaveBeenCalledTimes(1);
  });
});

describe('POST /auth/reset-password', () => {
  const body = { identifiant: 'a@test.com', code: '123456', password: 'nouveaumdp8' };

  it('400 si champs manquants', async () => {
    const res = await request(app).post('/auth/reset-password').send({ identifiant: 'a@test.com' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('CHAMPS_MANQUANTS');
  });

  it('400 si mot de passe trop court', async () => {
    const res = await request(app).post('/auth/reset-password').send({ ...body, password: 'court' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('MDP_COURT');
  });

  it('400 si aucun code en attente', async () => {
    pool.query.mockResolvedValueOnce({ rows: [] });
    const res = await request(app).post('/auth/reset-password').send(body);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('CODE_INVALIDE');
  });

  it('400 si le code est expiré', async () => {
    const code_hash = bcrypt.hashSync('123456', 4);
    pool.query.mockResolvedValueOnce({ rows: [{ id: 1, code_hash, tentatives: 0, valide: false }] });
    const res = await request(app).post('/auth/reset-password').send(body);
    expect(res.status).toBe(400);
  });

  it('400 si le code est faux', async () => {
    const code_hash = bcrypt.hashSync('654321', 4);
    pool.query
      .mockResolvedValueOnce({ rows: [{ id: 1, code_hash, tentatives: 0, valide: true }] })
      .mockResolvedValueOnce({ rows: [] }); // tentatives + 1
    const res = await request(app).post('/auth/reset-password').send(body);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('CODE_INVALIDE');
  });

  it('200 si le code est bon', async () => {
    const code_hash = bcrypt.hashSync('123456', 4);
    pool.query
      .mockResolvedValueOnce({ rows: [{ id: 1, code_hash, tentatives: 0, valide: true }] })
      .mockResolvedValueOnce({ rows: [] }) // update mot de passe
      .mockResolvedValueOnce({ rows: [] }); // suppression du code
    const res = await request(app).post('/auth/reset-password').send(body);
    expect(res.status).toBe(200);
  });
});