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
    ['prénom d’une lettre', { prenom: 'S', email: 'sara@mail.dz' }],
    ['prénom avec un chiffre', { prenom: 'Sara2', email: 'sara@mail.dz' }],
    ['prénom avec du HTML', { prenom: '<b>Sara</b>', email: 'sara@mail.dz' }],
    ['prénom trop long', { prenom: 'S'.repeat(51), email: 'sara@mail.dz' }],
  ])('400 PRENOM_INVALIDE (%s)', async (_nom, body) => {
    const res = await modifier(body);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('PRENOM_INVALIDE');
  });

  it('accepte les prénoms composés, accentués ou en lettres arabes', async () => {
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    repondre(client, []);
    lireProfil();
    for (const prenom of ['Jean-Pierre', 'Hélène', 'Marie Anne', 'محمد']) {
      const res = await modifier({ prenom, email: 'sara@mail.dz' });
      expect(res.status).toBe(200);
    }
  });

  it.each([['chiffre', 'B3nali'], ['trop court', 'B'], ['HTML', '<i>x</i>']])(
    '400 NOM_INVALIDE (nom %s)',
    async (_nom, nom) => {
      const res = await modifier({ ...valide, nom });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('NOM_INVALIDE');
    },
  );

  it.each([
    ['trop court', '12345'],
    ['lettres', 'abcdefghij'],
    ['indicatif étranger', '+33612345678'],
    ['mauvais préfixe mobile', '0455123456'],
  ])('400 TELEPHONE_INVALIDE (%s)', async (_nom, telephone) => {
    const res = await modifier({ ...valide, telephone });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('TELEPHONE_INVALIDE');
  });

  it.each([['absent', undefined], ['sans @', 'sara.mail.dz'], ['sans domaine', 'sara@mail']])(
    '400 EMAIL_INVALIDE (email %s)',
    async (_nom, email) => {
      const res = await modifier({ prenom: 'Sara', email });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('EMAIL_INVALIDE');
    },
  );

  it.each([
    ['trop court', 'ab'],
    ['trop long', 'x'.repeat(21)],
    ['sans chiffre', 'sara_b'],
    ['sans symbole', 'sara2024'],
    ['sans lettre', '123_456'],
    ['caractère interdit', 'sara b2!'],
  ])(
    '400 NOM_UTIL_INVALIDE (%s)',
    async (_nom, nom_util) => {
      const res = await modifier({ ...valide, nom_util });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('NOM_UTIL_INVALIDE');
    },
  );

  it.each([
    ['format JJ/MM/AAAA', '17/05/1990'],
    ['date inexistante (31 février)', '1990-02-31'],
    ['avant 1900', '1899-12-31'],
    ['dans le futur', '2999-01-01'],
  ])('400 DATE_INVALIDE (%s)', async (_nom, date_naissance) => {
    const res = await modifier({ ...valide, date_naissance });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('DATE_INVALIDE');
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it('l’ordre des contrôles : le prénom est signalé avant l’email', async () => {
    const res = await modifier({ prenom: '', email: 'pas-un-email' });
    expect(res.body.code).toBe('PRENOM_INVALIDE');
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
      nom_util: '  sara.b2  ',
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
    expect(appel(client, 'UPDATE utilisateur')[1]).toEqual([1, 'sara.b2', 'Sara', 'sara@mail.dz']);
    expect(appel(client, 'UPDATE patient')[1]).toEqual([1, 'Benali', 'Sara', '+213555123456', '1990-05-17']);
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['avec espaces', '05 55 12 34 56', '+213555123456'],
    ['avec indicatif +213', '+213555123456', '+213555123456'],
    ['avec indicatif 00213', '00213555123456', '+213555123456'],
    ['fixe', '023 45 67 89', '+21323456789'],
  ])('enregistre le téléphone au format +213 (%s)', async (_nom, telephone, attendu) => {
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    repondre(client, []);
    lireProfil();

    const res = await modifier({ ...valide, telephone });

    expect(res.status).toBe(200);
    expect(appel(client, 'UPDATE patient')[1][3]).toBe(attendu);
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

  it('400 DATE_INVALIDE si PostgreSQL refuse quand même la date (filet de sécurité)', async () => {
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    repondre(client, [['UPDATE patient', erreurPg('22008')]]);

    const res = await modifier({ ...valide, date_naissance: '1990-05-17' });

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
describe('Photo de profil', () => {
  const photo = 'data:image/jpeg;base64,abcd';
  const envoyer = (body) => request(app).put('/profile/photo').set(authHeader()).send(body);

  it('GET renvoie la photo, ou null', async () => {
    pool.query.mockResolvedValueOnce({ rows: [{ photo_profil: photo }] });
    expect((await request(app).get('/profile/photo').set(authHeader())).body.photo).toBe(photo);
    pool.query.mockResolvedValueOnce({ rows: [] });
    expect((await request(app).get('/profile/photo').set(authHeader())).body.photo).toBeNull();
  });

  it('PUT enregistre puis supprime la photo', async () => {
    pool.query.mockResolvedValue({ rows: [] });
    expect((await envoyer({ photo })).status).toBe(200);
    expect(pool.query.mock.calls[0][1]).toEqual([1, photo]);
    expect((await envoyer({ photo: null })).status).toBe(200);
  });

  it('400 si la photo est invalide', async () => {
    const res = await envoyer({ photo: 'bonjour' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('PHOTO_INVALIDE');
  });

  it('500 si la base échoue', async () => {
    pool.query.mockRejectedValue(new Error('panne'));
    expect((await request(app).get('/profile/photo').set(authHeader())).status).toBe(500);
    expect((await envoyer({ photo })).status).toBe(500);
  });
});
