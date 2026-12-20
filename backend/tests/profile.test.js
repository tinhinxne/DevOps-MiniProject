const { authHeader, makeClient, repondre, appel, requetes, erreurPg } = require('./helpers');

jest.mock('../src/db', () => ({ query: jest.fn(), connect: jest.fn() }));

const request = require('supertest');
const pool = require('../src/db');
const app = require('../src/app');

const utilisateur = {
  id: 1,
  nom_util: 'sara',
  prenom: 'Sara',
  email: 'sara@mail.dz',
  nom: 'Benali',
  telephone: '0555123456',
  date_naissance: '1990-05-17',
};

// readProfile : une requête sur l'utilisateur, une sur ses rôles (toutes deux via pool)
const lireProfil = (rows = [utilisateur], roles = ['PATIENT']) =>
  repondre(pool, [
    ['FROM utilisateur u', { rows }],
    ['FROM utilisateur_role', { rows: roles.map((role) => ({ role })) }],
  ]);

const modifier = (body) => request(app).put('/profile').set(authHeader()).send(body);
const valide = { prenom: 'Sara', email: 'sara@mail.dz' };

let erreurConsole;
beforeAll(() => {
  erreurConsole = jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterAll(() => erreurConsole.mockRestore());

beforeEach(() => {
  pool.query.mockReset();
  pool.connect.mockReset();
});

describe('GET /profile', () => {
  it('401 sans token', async () => {
    const res = await request(app).get('/profile');
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('TOKEN_INVALIDE');
  });

  it('200 renvoie le profil avec ses rôles', async () => {
    lireProfil(undefined, ['PATIENT', 'AIDANT']);
    const res = await request(app).get('/profile').set(authHeader());
    expect(res.status).toBe(200);
    expect(res.body.profile).toEqual({ ...utilisateur, roles: ['PATIENT', 'AIDANT'] });
    expect(pool.query.mock.calls[0][1]).toEqual([1]);
  });

  it('401 si l’utilisateur du token n’existe plus', async () => {
    lireProfil([]);
    const res = await request(app).get('/profile').set(authHeader());
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('TOKEN_INVALIDE');
  });

  it('500 si la base est en panne', async () => {
    pool.query.mockRejectedValue(new Error('base HS'));
    const res = await request(app).get('/profile').set(authHeader());
    expect(res.status).toBe(500);
    expect(res.body.code).toBe('ERREUR_SERVEUR');
  });
});

describe('PUT /profile : validation', () => {
  it('401 sans token', async () => {
    const res = await request(app).put('/profile').send(valide);
    expect(res.status).toBe(401);
  });

  it.each([
    ['sans corps', undefined],
    ['prénom manquant', { email: 'sara@mail.dz' }],
    ['prénom vide', { prenom: '   ', email: 'sara@mail.dz' }],
  ])('400 CHAMPS_MANQUANTS (%s)', async (_nom, body) => {
    const res = await modifier(body);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('CHAMPS_MANQUANTS');
  });

  it.each([['absent', undefined], ['sans @', 'sara.mail.dz'], ['sans domaine', 'sara@mail']])(
    '400 EMAIL_INVALIDE (email %s)',
    async (_nom, email) => {
      const res = await modifier({ prenom: 'Sara', email });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('EMAIL_INVALIDE');
    },
  );

  it.each([['trop court', 'ab'], ['trop long', 'x'.repeat(51)]])(
    '400 NOM_UTIL_INVALIDE (%s)',
    async (_nom, nom_util) => {
      const res = await modifier({ ...valide, nom_util });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('NOM_UTIL_INVALIDE');
    },
  );

  it('400 DATE_INVALIDE si la date de naissance n’est pas AAAA-MM-JJ', async () => {
    const res = await modifier({ ...valide, date_naissance: '17/05/1990' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('DATE_INVALIDE');
  });

  it('ne touche pas à la base quand la validation échoue', async () => {
    await modifier({ prenom: '' });
    expect(pool.connect).not.toHaveBeenCalled();
  });
});

describe('PUT /profile : mise à jour', () => {
  it('200 met à jour dans une transaction et renvoie le profil', async () => {
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    repondre(client, []);
    lireProfil();

    const res = await modifier({
      nom_util: '  sara_b  ',
      prenom: '  Sara ',
      nom: ' Benali ',
      email: '  Sara@Mail.DZ ',
      telephone: ' 0555123456 ',
      date_naissance: '1990-05-17',
    });

    expect(res.status).toBe(200);
    expect(res.body.profile.email).toBe('sara@mail.dz');
    expect(requetes(client)[0]).toBe('BEGIN');
    expect(requetes(client).at(-1)).toBe('COMMIT');
    expect(appel(client, 'UPDATE utilisateur')[1]).toEqual([1, 'sara_b', 'Sara', 'sara@mail.dz']);
    expect(appel(client, 'UPDATE patient')[1]).toEqual([1, 'Benali', 'Sara', '0555123456', '1990-05-17']);
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('champs facultatifs absents : nom_util inchangé, nom = prénom, valeurs nulles', async () => {
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    repondre(client, []);
    lireProfil();

    const res = await modifier(valide);

    expect(res.status).toBe(200);
    expect(appel(client, 'UPDATE utilisateur')[1]).toEqual([1, null, 'Sara', 'sara@mail.dz']);
    expect(appel(client, 'UPDATE patient')[1]).toEqual([1, 'Sara', 'Sara', null, null]);
  });

  it('409 IDENTIFIANT_PRIS si le nom d’utilisateur ou l’email existe déjà', async () => {
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    repondre(client, [['UPDATE utilisateur', erreurPg('23505')]]);

    const res = await modifier(valide);

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('IDENTIFIANT_PRIS');
    expect(requetes(client)).toContain('ROLLBACK');
    expect(requetes(client)).not.toContain('COMMIT');
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('400 DATE_INVALIDE si PostgreSQL refuse la date (ex. 31 février)', async () => {
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    repondre(client, [['UPDATE patient', erreurPg('22008')]]);

    const res = await modifier({ ...valide, date_naissance: '1990-02-31' });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('DATE_INVALIDE');
    expect(requetes(client)).toContain('ROLLBACK');
  });

  it('500 sur une erreur inattendue, avec ROLLBACK et libération du client', async () => {
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    repondre(client, [['UPDATE utilisateur', new Error('boom')]]);

    const res = await modifier(valide);

    expect(res.status).toBe(500);
    expect(res.body.code).toBe('ERREUR_SERVEUR');
    expect(requetes(client)).toContain('ROLLBACK');
    expect(client.release).toHaveBeenCalledTimes(1);
  });
});