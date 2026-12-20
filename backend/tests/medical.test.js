const { authHeader, makeClient, repondre, appel, requetes, erreurPg } = require('./helpers');

jest.mock('../src/db', () => ({ query: jest.fn(), connect: jest.fn() }));

const request = require('supertest');
const pool = require('../src/db');
const app = require('../src/app');

const fiche = {
  nom: 'Benali',
  prenom: 'Sara',
  maladies_chroniques: 'Diabète',
  allergies: null,
  reveil: '07:00',
  petit_dejeuner: '07:30',
  dejeuner: '12:30',
  diner: '19:30',
  coucher: '22:00',
};

// Faux pool : le middleware withPatient puis la route interrogent pool.query.
// `avant` est testé en premier (il sert à surcharger un cas précis).
const scenario = (avant = []) =>
  repondre(pool, [
    ...avant,
    ['SELECT id FROM patient WHERE utilisateur_id', { rows: [{ id: 3 }] }],
    ['FROM patient p', { rows: [fiche] }],
    ['SELECT id, nom, specialite FROM medecin', { rows: [{ id: 'm1', nom: 'Dr Amrani', specialite: 'Cardiologie' }] }],
  ]);

const get = (url = '/medical') => request(app).get(url).set(authHeader());
const put = (body, url = '/medical') => request(app).put(url).set(authHeader()).send(body);

let erreurConsole;
beforeAll(() => {
  erreurConsole = jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterAll(() => erreurConsole.mockRestore());

beforeEach(() => {
  pool.query.mockReset();
  pool.connect.mockReset();
});

describe('accès : middleware withPatient', () => {
  it.each([
    ['get', '/medical'],
    ['put', '/medical'],
    ['post', '/medical/medecins'],
    ['delete', '/medical/medecins/m1'],
  ])('401 sans token : %s %s', async (methode, url) => {
    const res = await request(app)[methode](url);
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('TOKEN_INVALIDE');
    expect(pool.query).not.toHaveBeenCalled();
  });

  it('401 avec un token illisible', async () => {
    const res = await request(app).get('/medical').set('Authorization', 'Bearer pas-un-jwt');
    expect(res.status).toBe(401);
  });

  it('404 PATIENT_INTROUVABLE si l’utilisateur n’a pas de fiche patient', async () => {
    repondre(pool, []);
    const res = await get();
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('PATIENT_INTROUVABLE');
  });

  it('403 ACCES_REFUSE si la personne n’est pas accompagnée par l’utilisateur', async () => {
    repondre(pool, []);
    const res = await get('/medical?personId=7');
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('ACCES_REFUSE');
    expect(pool.query.mock.calls[0][1]).toEqual([1, '7']);
  });

  it('400 ID_INVALIDE si personId n’est pas un UUID', async () => {
    repondre(pool, [['FROM accompagnement', erreurPg('22P02')]]);
    const res = await get('/medical?personId=abc');
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('ID_INVALIDE');
  });

  it('500 si la vérification d’accès échoue', async () => {
    pool.query.mockRejectedValue(new Error('base HS'));
    const res = await get();
    expect(res.status).toBe(500);
    expect(res.body.code).toBe('ERREUR_SERVEUR');
  });
});

describe('GET /medical', () => {
  it('200 renvoie la fiche médicale de l’utilisateur', async () => {
    scenario();
    const res = await get();

    expect(res.status).toBe(200);
    expect(res.body.profile).toEqual({
      person: { prenom: 'Sara', nom: 'Benali' },
      maladies_chroniques: 'Diabète',
      allergies: null,
      habitudes: {
        reveil: '07:00',
        petit_dejeuner: '07:30',
        dejeuner: '12:30',
        diner: '19:30',
        coucher: '22:00',
      },
      medecins: [{ id: 'm1', nom: 'Dr Amrani', specialite: 'Cardiologie' }],
    });
  });

  it('200 avec personId : lit la fiche de la personne accompagnée', async () => {
    scenario([['FROM accompagnement', { rows: [{ '?column?': 1 }] }]]);
    const res = await get('/medical?personId=7');

    expect(res.status).toBe(200);
    const lecture = pool.query.mock.calls.find(([sql]) => sql.includes('FROM patient p'));
    expect(lecture[1]).toEqual(['7']);
  });

  it('500 si la lecture de la fiche échoue', async () => {
    scenario([['FROM patient p', new Error('boom')]]);
    const res = await get();
    expect(res.status).toBe(500);
    expect(res.body.code).toBe('ERREUR_SERVEUR');
  });
});

describe('PUT /medical', () => {
  let client;
  beforeEach(() => {
    scenario();
    client = makeClient();
    pool.connect.mockResolvedValue(client);
    repondre(client, []);
  });

  it.each([
    ['format 7h', '7h'],
    ['heure 24:00', '24:00'],
    ['minutes 60', '12:60'],
    ['nombre', 730],
  ])('400 HEURE_INVALIDE (%s)', async (_nom, valeur) => {
    const res = await put({ habitudes: { reveil: valeur } });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('HEURE_INVALIDE');
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it('200 enregistre les textes nettoyés et les horaires dans une transaction', async () => {
    const res = await put({
      maladies_chroniques: '  Diabète  ',
      allergies: '   ',
      habitudes: { reveil: '07:00', dejeuner: '', coucher: null, diner: '19:30' },
    });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    expect(requetes(client)[0]).toBe('BEGIN');
    expect(requetes(client).at(-1)).toBe('COMMIT');
    expect(appel(client, 'UPDATE patient')[1]).toEqual(['Diabète', null, 3]);
    expect(appel(client, 'INSERT INTO habitudes_repas')[1]).toEqual([3, '07:00', null, null, '19:30', null]);
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('200 sans corps : tout est remis à vide', async () => {
    const res = await request(app).put('/medical').set(authHeader());

    expect(res.status).toBe(200);
    expect(appel(client, 'UPDATE patient')[1]).toEqual([null, null, 3]);
    expect(appel(client, 'INSERT INTO habitudes_repas')[1]).toEqual([3, null, null, null, null, null]);
  });

  it('tronque les maladies chroniques et allergies à 1000 caractères', async () => {
    await put({ maladies_chroniques: 'a'.repeat(1500), allergies: 'b'.repeat(1200) });
    const [, params] = appel(client, 'UPDATE patient');
    expect(params[0]).toHaveLength(1000);
    expect(params[1]).toHaveLength(1000);
  });

  it('500 avec ROLLBACK si l’écriture échoue', async () => {
    repondre(client, [['INSERT INTO habitudes_repas', new Error('boom')]]);

    const res = await put({ allergies: 'pénicilline' });

    expect(res.status).toBe(500);
    expect(res.body.code).toBe('ERREUR_SERVEUR');
    expect(requetes(client)).toContain('ROLLBACK');
    expect(requetes(client)).not.toContain('COMMIT');
    expect(client.release).toHaveBeenCalledTimes(1);
  });
});

describe('POST /medical/medecins', () => {
  const ajouter = (body) => request(app).post('/medical/medecins').set(authHeader()).send(body);

  it.each([['absent', {}], ['vide', { nom: '   ' }]])('400 NOM_REQUIS (nom %s)', async (_nom, body) => {
    scenario();
    const res = await ajouter(body);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('NOM_REQUIS');
  });

  it('201 crée le médecin pour le patient de l’utilisateur', async () => {
    scenario([['INSERT INTO medecin', { rows: [{ id: 'm2', nom: 'Dr Kaci', specialite: 'ORL' }] }]]);

    const res = await ajouter({ nom: '  Dr Kaci ', specialite: ' ORL ' });

    expect(res.status).toBe(201);
    expect(res.body.medecin).toEqual({ id: 'm2', nom: 'Dr Kaci', specialite: 'ORL' });
    const insertion = pool.query.mock.calls.find(([sql]) => sql.includes('INSERT INTO medecin'));
    expect(insertion[1]).toEqual([3, 'Dr Kaci', 'ORL']);
  });

  it('201 sans spécialité, et tronque le nom à 100 caractères', async () => {
    scenario([['INSERT INTO medecin', { rows: [{ id: 'm3', nom: 'x', specialite: null }] }]]);

    await ajouter({ nom: 'n'.repeat(150) });

    const insertion = pool.query.mock.calls.find(([sql]) => sql.includes('INSERT INTO medecin'));
    expect(insertion[1][1]).toHaveLength(100);
    expect(insertion[1][2]).toBeNull();
  });

  it('500 si l’insertion échoue', async () => {
    scenario([['INSERT INTO medecin', new Error('boom')]]);
    const res = await ajouter({ nom: 'Dr Kaci' });
    expect(res.status).toBe(500);
    expect(res.body.code).toBe('ERREUR_SERVEUR');
  });
});

describe('DELETE /medical/medecins/:id', () => {
  const supprimer = (id = 'm1') => request(app).delete(`/medical/medecins/${id}`).set(authHeader());

  it('200 supprime le médecin du patient', async () => {
    scenario([['DELETE FROM medecin', { rowCount: 1, rows: [] }]]);

    const res = await supprimer();

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    const suppression = pool.query.mock.calls.find(([sql]) => sql.includes('DELETE FROM medecin'));
    expect(suppression[1]).toEqual(['m1', 3]);
  });

  it('404 MEDECIN_INTROUVABLE si rien n’est supprimé', async () => {
    scenario();
    const res = await supprimer();
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('MEDECIN_INTROUVABLE');
  });

  it('400 ID_INVALIDE si l’identifiant n’est pas un UUID', async () => {
    scenario([['DELETE FROM medecin', erreurPg('22P02')]]);
    const res = await supprimer('abc');
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('ID_INVALIDE');
  });

  it('500 sur une erreur inattendue', async () => {
    scenario([['DELETE FROM medecin', new Error('boom')]]);
    const res = await supprimer();
    expect(res.status).toBe(500);
    expect(res.body.code).toBe('ERREUR_SERVEUR');
  });
});