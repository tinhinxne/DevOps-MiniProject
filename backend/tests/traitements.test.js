const { authHeader, makeClient, repondre, appel, requetes, erreurPg } = require('./helpers');

jest.mock('../src/db', () => ({ query: jest.fn(), connect: jest.fn() }));

const request = require('supertest');
const pool = require('../src/db');
const app = require('../src/app');

// Cette route a sa propre vérification d'accès (requête « SELECT p.id FROM patient p ») :
// on simule donc directement le client SQL, sans mocker lib/acces.
const PATIENT_OK = ['SELECT p.id FROM patient p', { rows: [{ id: 3 }] }];

const rappels = [
  { moment: 'REVEIL', heure: '08:00' },
  { moment: 'DINER', heure: '20:00' },
];
const valide = {
  patientId: 3,
  nom: '  Doliprane ',
  dosage: '500 mg',
  forme: 'comprimé',
  frequence: '3 fois par jour',
  dureeJours: 7,
  quantite: 2,
  dateDebut: '2026-12-20',
  rappels,
};

const actuel = {
  id: 't1',
  patient_id: 3,
  dosage: '500 mg',
  frequence: '3 fois par jour',
  duree_jours: 7,
  date_debut: '2026-12-01',
  instruction: 'avec de l’eau',
  quantite_par_prise: 1,
  stock_restant: 10,
};

const creer = (body) => request(app).post('/traitements').set(authHeader()).send(body);

let client;
let erreurConsole;
beforeAll(() => {
  erreurConsole = jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterAll(() => erreurConsole.mockRestore());

beforeEach(() => {
  pool.query.mockReset();
  pool.connect.mockReset();
  client = makeClient();
  pool.connect.mockResolvedValue(client);
  repondre(client, []);
});

describe('401 sans token', () => {
  it.each([
    ['post', '/traitements'],
    ['get', '/traitements'],
    ['get', '/traitements/rappels'],
    ['delete', '/traitements/t1'],
    ['patch', '/traitements/t1'],
  ])('%s %s', async (methode, url) => {
    const res = await request(app)[methode](url);
    expect(res.status).toBe(401);
  });
});

describe('POST /traitements : validation', () => {
  it('400 NOM_MANQUANT', async () => {
    const res = await creer({ ...valide, nom: '   ' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('NOM_MANQUANT');
  });

  it('400 NOM_MANQUANT sans corps', async () => {
    const res = await request(app).post('/traitements').set(authHeader());
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('NOM_MANQUANT');
  });

  it.each([
    ['absents', undefined],
    ['liste vide', []],
    ['moment inconnu', [{ moment: 'MINUIT', heure: '08:00' }]],
    ['heure invalide', [{ moment: 'REVEIL', heure: '8h' }]],
    ['une heure invalide parmi d’autres', [...rappels, { moment: 'COUCHER', heure: '25:00' }]],
  ])('400 RAPPELS_INVALIDES (%s)', async (_nom, valeur) => {
    const res = await creer({ ...valide, rappels: valeur });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('RAPPELS_INVALIDES');
  });

  it.each([['zéro', 0], ['trop long', 366], ['décimal', 1.5], ['texte', 'abc'], ['absent', undefined]])(
    '400 DUREE_INVALIDE (%s)',
    async (_nom, dureeJours) => {
      const res = await creer({ ...valide, dureeJours });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('DUREE_INVALIDE');
    },
  );

  it.each([['zéro', 0], ['trop grande', 11], ['décimale', 1.5]])('400 QUANTITE_INVALIDE (%s)', async (_nom, quantite) => {
    const res = await creer({ ...valide, quantite });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('QUANTITE_INVALIDE');
  });

  it.each([['texte', 'pas une date'], ['absente', undefined]])('400 DATE_INVALIDE (%s)', async (_nom, dateDebut) => {
    const res = await creer({ ...valide, dateDebut });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('DATE_INVALIDE');
  });

  it('n’ouvre aucune connexion quand la validation échoue', async () => {
    await creer({ ...valide, nom: '' });
    expect(pool.connect).not.toHaveBeenCalled();
  });
});

describe('POST /traitements : création', () => {
  const insertion = { rows: [{ id: 't1', patient_id: 3 }] };

  it('403 si le patient n’est pas autorisé, sans ouvrir de transaction', async () => {
    const res = await creer(valide);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('PATIENT_NON_AUTORISE');
    expect(requetes(client)).not.toContain('BEGIN');
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('201 réutilise le médicament existant et crée un rappel par heure', async () => {
    repondre(client, [
      PATIENT_OK,
      ['SELECT id FROM medicament', { rows: [{ id: 7 }] }],
      ['INSERT INTO traitement', insertion],
    ]);

    const res = await creer(valide);

    expect(res.status).toBe(201);
    expect(res.body.traitement).toEqual({ id: 't1', patient_id: 3 });
    expect(appel(client, 'SELECT id FROM medicament')[1]).toEqual(['Doliprane', '500 mg', 'comprimé']);
    expect(appel(client, 'INSERT INTO medicament')).toBeUndefined();
    expect(appel(null,client, 'INSERT INTO traitement')[1]).toEqual([
      null, 3, null, 7, 'MANUEL', '500 mg', '3 fois par jour', 7, '2026-12-20', null, 2, null,
    ]);
    const insertionsRappels = client.query.mock.calls.filter(([sql]) => sql.includes('INSERT INTO rappel'));
    expect(insertionsRappels.map(([, params]) => params)).toEqual([
      ['t1', 'REVEIL', '08:00'],
      ['t1', 'DINER', '20:00'],
    ]);
    expect(requetes(client)[0]).toContain('SELECT p.id FROM patient p');
    expect(requetes(client)).toContain('BEGIN');
    expect(requetes(client).at(-1)).toBe('COMMIT');
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('201 crée le médicament s’il n’existe pas (saisie manuelle, ordonnance, stock)', async () => {
    repondre(client, [
      PATIENT_OK,
      ['INSERT INTO medicament', { rows: [{ id: 8 }] }],
      ['INSERT INTO traitement', insertion],
    ]);

    const res = await creer({
      ...valide,
      dci: 'paracétamol',
      saisieManuelle: true,
      source: 'ORDONNANCE',
      ordonnanceId: 'o1',
      instructions: ' après le repas ',
      stockRestant: 30,
    });

    expect(res.status).toBe(201);
    expect(appel(client, 'INSERT INTO medicament')[1]).toEqual([
      'Doliprane', 'paracétamol', '500 mg', 'comprimé', true,
    ]);
    expect(appel(null,client, 'INSERT INTO traitement')[1]).toEqual([
      null, 3, 'o1', 8, 'ORDONNANCE', '500 mg', '3 fois par jour', 7, '2026-12-20', 'après le repas', 2, 30,
    ]);
  });

  it.each([['zéro', 0], ['texte', 'abc'], ['démesuré', 100001], ['absent', undefined]])(
    'stock ignoré (nul) si la valeur est invalide : %s',
    async (_nom, stockRestant) => {
      repondre(client, [PATIENT_OK, ['SELECT id FROM medicament', { rows: [{ id: 7 }] }], ['INSERT INTO traitement', insertion]]);
      await creer({ ...valide, stockRestant });
      expect(appel(client, 'INSERT INTO traitement')[1][11]).toBeNull();
    },
  );

  it('quantité par défaut : 1 prise', async () => {
    repondre(client, [PATIENT_OK, ['SELECT id FROM medicament', { rows: [{ id: 7 }] }], ['INSERT INTO traitement', insertion]]);
    await creer({ ...valide, quantite: undefined });
    expect(appel(client, 'INSERT INTO traitement')[1][10]).toBe(1);
  });

  it('404 PATIENT_INTROUVABLE si l’identifiant du patient est invalide', async () => {
    repondre(client, [['SELECT p.id FROM patient p', erreurPg('22P02')]]);
    const res = await creer(valide);
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('PATIENT_INTROUVABLE');
  });

  it('500 avec ROLLBACK si l’écriture échoue', async () => {
    repondre(client, [
      PATIENT_OK,
      ['SELECT id FROM medicament', { rows: [{ id: 7 }] }],
      ['INSERT INTO traitement', new Error('boom')],
    ]);

    const res = await creer(valide);

    expect(res.status).toBe(500);
    expect(res.body.code).toBe('ERREUR_SERVEUR');
    expect(requetes(client)).toContain('ROLLBACK');
    expect(requetes(client)).not.toContain('COMMIT');
    expect(client.release).toHaveBeenCalledTimes(1);
  });
});

describe('GET /traitements', () => {
  const lister = (role) => request(app).get('/traitements?patientId=3').set(authHeader(role));

  it('403 si le patient n’est pas autorisé', async () => {
    const res = await lister();
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('PATIENT_NON_AUTORISE');
  });

  it('200 liste les traitements au format de l’API', async () => {
    repondre(client, [
      PATIENT_OK,
      [
        'FROM traitement t',
        {
          rows: [
            {
              id: 't1',
              ordonnance_id: 'o1',
              nom: 'Doliprane',
              dosage: '500 mg',
              frequence: '3 fois par jour',
              duree_jours: 7,
              date_debut: '2026-12-20',
              instruction: 'avec de l’eau',
              quantite_par_prise: 2,
              stock_restant: 20,
              seuil_stock_faible: 5,
              rappels: [{ moment: 'REVEIL', heure: '08:00' }],
            },
          ],
        },
      ],
    ]);

    const res = await lister();

    expect(res.status).toBe(200);
    expect(res.body.traitements).toEqual([
      {
        id: 't1',
        ordonnanceId: 'o1',
        nom: 'Doliprane',
        dosage: '500 mg',
        frequence: '3 fois par jour',
        dureeJours: 7,
        dateDebut: '2026-12-20',
        instructions: 'avec de l’eau',
        quantite: 2,
        stockRestant: 20,
        seuilStockFaible: 5,
        rappels: [{ moment: 'REVEIL', heure: '08:00' }],
      },
    ]);
    expect(appel(client, 'FROM traitement t')[1]).toEqual([3]);
  });

  it('espace PATIENT : seul son propre patient est autorisé', async () => {
    await lister('PATIENT');
    const [sql, params] = appel(client, 'SELECT p.id FROM patient p');
    expect(sql).toContain('p.utilisateur_id = $1');
    expect(sql).not.toContain('accompagnement');
    expect(params).toEqual([1, '3']);
  });

  it('espace AIDANT : seuls les patients suivis sont autorisés', async () => {
    await lister('AIDANT');
    const [sql] = appel(client, 'SELECT p.id FROM patient p');
    expect(sql).toContain('accompagnement');
    expect(sql).not.toContain('p.utilisateur_id = $1');
  });

  it('404 PATIENT_INTROUVABLE si l’identifiant est invalide', async () => {
    repondre(client, [['SELECT p.id FROM patient p', erreurPg('22P02')]]);
    const res = await lister();
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('PATIENT_INTROUVABLE');
  });

  it('500 sur une erreur inattendue', async () => {
    repondre(client, [['SELECT p.id FROM patient p', new Error('boom')]]);
    const res = await lister();
    expect(res.status).toBe(500);
    expect(res.body.code).toBe('ERREUR_SERVEUR');
    expect(client.release).toHaveBeenCalledTimes(1);
  });
});

describe('GET /traitements/rappels', () => {
  const lire = () => request(app).get('/traitements/rappels').set(authHeader());

  it('200 renvoie les traitements de ma fiche et de mes patients suivis', async () => {
    pool.query.mockResolvedValue({
      rows: [
        {
          id: 't1',
          patient_id: 3,
          patient_prenom: 'Sara',
          patient_nom: 'Benali',
          est_moi: true,
          nom: 'Doliprane',
          dosage: '500 mg',
          duree_jours: 7,
          date_debut: '2026-12-20',
          quantite_par_prise: 2,
          rappels: [{ moment: 'REVEIL', heure: '08:00' }],
        },
      ],
    });

    const res = await lire();

    expect(res.status).toBe(200);
    expect(res.body.traitements).toEqual([
      {
        id: 't1',
        patientId: 3,
        patientPrenom: 'Sara',
        patientNom: 'Benali',
        estMoi: true,
        nom: 'Doliprane',
        dosage: '500 mg',
        dureeJours: 7,
        dateDebut: '2026-12-20',
        quantite: 2,
        rappels: [{ moment: 'REVEIL', heure: '08:00' }],
      },
    ]);
    expect(pool.query.mock.calls[0][1]).toEqual([1]);
  });

  it('500 sur une erreur de base de données', async () => {
    pool.query.mockRejectedValue(new Error('boom'));
    const res = await lire();
    expect(res.status).toBe(500);
    expect(res.body.code).toBe('ERREUR_SERVEUR');
  });
});

describe('DELETE /traitements/:id', () => {
  const supprimer = () => request(app).delete('/traitements/t1').set(authHeader());
  const TRAITEMENT = ['SELECT * FROM traitement WHERE id', { rows: [actuel] }];

  it('404 TRAITEMENT_INTROUVABLE si le traitement n’existe pas', async () => {
    const res = await supprimer();
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('TRAITEMENT_INTROUVABLE');
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('403 PATIENT_NON_AUTORISE si le traitement appartient à un autre patient', async () => {
    repondre(client, [TRAITEMENT]);
    const res = await supprimer();
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('PATIENT_NON_AUTORISE');
    expect(requetes(client)).not.toContain('BEGIN');
    expect(appel(client, 'DELETE FROM traitement')).toBeUndefined();
  });

  it('200 supprime les rappels puis le traitement dans une transaction', async () => {
    repondre(client, [TRAITEMENT, PATIENT_OK]);

    const res = await supprimer();

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    const ordre = requetes(client).filter((sql) => /^(BEGIN|COMMIT)|DELETE/.test(sql.trim()));
    expect(ordre.map((sql) => sql.trim().split('\n')[0].slice(0, 22))).toEqual([
      'BEGIN',
      'DELETE FROM rappel WHE',
      'DELETE FROM traitement',
      'COMMIT',
    ]);
    expect(appel(client, 'DELETE FROM rappel')[1]).toEqual(['t1']);
  });

  it('404 si l’identifiant n’est pas un UUID', async () => {
    repondre(client, [['SELECT * FROM traitement WHERE id', erreurPg('22P02')]]);
    const res = await supprimer();
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('TRAITEMENT_INTROUVABLE');
  });

  it('409 TRAITEMENT_UTILISE si d’autres données (prises) y sont liées', async () => {
    repondre(client, [TRAITEMENT, PATIENT_OK, ['DELETE FROM traitement', erreurPg('23503')]]);

    const res = await supprimer();

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('TRAITEMENT_UTILISE');
    expect(requetes(client)).toContain('ROLLBACK');
    expect(requetes(client)).not.toContain('COMMIT');
  });

  it('500 sur une erreur inattendue', async () => {
    repondre(client, [TRAITEMENT, PATIENT_OK, ['DELETE FROM rappel', new Error('boom')]]);
    const res = await supprimer();
    expect(res.status).toBe(500);
    expect(res.body.code).toBe('ERREUR_SERVEUR');
    expect(requetes(client)).toContain('ROLLBACK');
  });
});

describe('PATCH /traitements/:id', () => {
  const modifier = (body) => request(app).patch('/traitements/t1').set(authHeader()).send(body);
  const TRAITEMENT = ['SELECT * FROM traitement WHERE id', { rows: [actuel] }];
  const MAJ = ['UPDATE traitement', { rows: [{ ...actuel, duree_jours: 10 }] }];

  beforeEach(() => repondre(client, [TRAITEMENT, PATIENT_OK, MAJ]));

  it('404 TRAITEMENT_INTROUVABLE', async () => {
    repondre(client, []);
    const res = await modifier({ dureeJours: 10 });
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('TRAITEMENT_INTROUVABLE');
  });

  it('403 PATIENT_NON_AUTORISE', async () => {
    repondre(client, [TRAITEMENT]);
    const res = await modifier({ dureeJours: 10 });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('PATIENT_NON_AUTORISE');
  });

  it.each([
    ['DUREE_INVALIDE', { dureeJours: 0 }],
    ['DUREE_INVALIDE', { dureeJours: 400 }],
    ['QUANTITE_INVALIDE', { quantite: 11 }],
    ['DATE_INVALIDE', { dateDebut: 'pas une date' }],
    ['STOCK_INVALIDE', { stockRestant: -1 }],
    ['STOCK_INVALIDE', { stockRestant: 'abc' }],
    ['STOCK_INVALIDE', { stockRestant: 1.5 }],
    ['STOCK_INVALIDE', { stockRestant: 100001 }],
    ['RAPPELS_INVALIDES', { rappels: [] }],
    ['RAPPELS_INVALIDES', { rappels: [{ moment: 'REVEIL', heure: '99:99' }] }],
    ['RAPPELS_INVALIDES', { rappels: 'tous les matins' }],
  ])('400 %s', async (code, body) => {
    const res = await modifier(body);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe(code);
    expect(requetes(client)).not.toContain('BEGIN');
  });

  it('200 corps vide : conserve toutes les valeurs actuelles', async () => {
    const res = await modifier({});

    expect(res.status).toBe(200);
    expect(res.body.traitement.duree_jours).toBe(10);
    expect(appel(client, 'UPDATE traitement')[1]).toEqual([
      '500 mg', '3 fois par jour', 7, '2026-12-01', 'avec de l’eau', 1, 10, 't1',
    ]);
    expect(appel(client, 'DELETE FROM rappel')).toBeUndefined();
    expect(requetes(client).at(-1)).toBe('COMMIT');
  });

  it('200 modifie seulement les champs envoyés', async () => {
    const res = await modifier({
      dosage: ' 1 g ',
      dureeJours: 10,
      quantite: 2,
      dateDebut: '2027-01-05',
      instructions: '   ',
      stockRestant: 0,
    });

    expect(res.status).toBe(200);
    expect(appel(client, 'UPDATE traitement')[1]).toEqual([
      '1 g', '3 fois par jour', 10, '2027-01-05', null, 2, 0, 't1',
    ]);
  });

  it.each([['null', null], ['chaîne vide', '']])('stockRestant %s vide le stock', async (_nom, stockRestant) => {
    await modifier({ stockRestant });
    expect(appel(client, 'UPDATE traitement')[1][6]).toBeNull();
  });

  it('200 remplace tous les rappels quand ils sont envoyés', async () => {
    const res = await modifier({ rappels });

    expect(res.status).toBe(200);
    expect(appel(client, 'DELETE FROM rappel')[1]).toEqual(['t1']);
    const ajouts = client.query.mock.calls.filter(([sql]) => sql.includes('INSERT INTO rappel'));
    expect(ajouts.map(([, params]) => params)).toEqual([
      ['t1', 'REVEIL', '08:00'],
      ['t1', 'DINER', '20:00'],
    ]);
  });

  it('404 si l’identifiant n’est pas un UUID', async () => {
    repondre(client, [['SELECT * FROM traitement WHERE id', erreurPg('22P02')]]);
    const res = await modifier({ dureeJours: 10 });
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('TRAITEMENT_INTROUVABLE');
  });

  it('500 avec ROLLBACK si la mise à jour échoue', async () => {
    repondre(client, [TRAITEMENT, PATIENT_OK, ['UPDATE traitement', new Error('boom')]]);

    const res = await modifier({ dureeJours: 10 });

    expect(res.status).toBe(500);
    expect(res.body.code).toBe('ERREUR_SERVEUR');
    expect(requetes(client)).toContain('ROLLBACK');
    expect(requetes(client)).not.toContain('COMMIT');
    expect(client.release).toHaveBeenCalledTimes(1);
  });
});