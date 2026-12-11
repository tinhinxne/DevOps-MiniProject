const { authHeader, makeClient, repondre } = require('./helpers');

jest.mock('../src/db', () => ({ query: jest.fn(), connect: jest.fn() }));
jest.mock('../src/lib/acces', () => ({
  ...jest.requireActual('../src/lib/acces'),
  patientAutorise: jest.fn(),
  traitementAutorise: jest.fn(),
}));

const request = require('supertest');
const pool = require('../src/db');
const { patientAutorise, traitementAutorise } = require('../src/lib/acces');
const app = require('../src/app');

const MINUTE = 60 * 1000;
const JOUR = 24 * 60 * MINUTE;

const prevue = '2026-12-02T08:00:00Z';
const base = { traitementId: 't1', datePrevue: prevue, statut: 'PRIS' };

const ligneBase = {
  id: 'p1',
  traitement_id: 't1',
  date_prevue: prevue,
  date_confirmation: null,
  reporte_jusqua: null,
  statut: 'EN_ATTENTE',
};

const mettre = (body, role = 'PATIENT') =>
  request(app).put('/prises').set(authHeader(role)).send(body);

const lister = (query, role = 'PATIENT') =>
  request(app).get(`/prises${query}`).set(authHeader(role));

beforeEach(() => {
  pool.connect.mockReset();
  patientAutorise.mockReset();
  traitementAutorise.mockReset();
});

describe('PUT /prises : validation', () => {
  it('401 sans token', async () => {
    const res = await request(app).put('/prises').send(base);
    expect(res.status).toBe(401);
  });

  it('400 si traitementId est manquant', async () => {
    const res = await mettre({ ...base, traitementId: '  ' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('TRAITEMENT_MANQUANT');
  });

  it('400 si datePrevue n’a pas de fuseau horaire', async () => {
    const res = await mettre({ ...base, datePrevue: '2026-12-02T08:00:00' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('DATE_PREVUE_INVALIDE');
  });

  it('400 si datePrevue est une simple date', async () => {
    const res = await mettre({ ...base, datePrevue: '2026-12-02' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('DATE_PREVUE_INVALIDE');
  });

  it('400 si le statut est inconnu', async () => {
    const res = await mettre({ ...base, statut: 'AVALE' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('STATUT_INVALIDE');
  });

  it('400 si confirmeLe est invalide', async () => {
    const res = await mettre({ ...base, confirmeLe: 'hier' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('CONFIRMATION_INVALIDE');
  });

  it('400 si confirmeLe est dans le futur', async () => {
    const futur = new Date(Date.now() + JOUR).toISOString();
    const res = await mettre({ ...base, confirmeLe: futur });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('CONFIRMATION_FUTURE');
  });

  it('400 si un report n’a pas de reporteJusqua', async () => {
    const res = await mettre({ ...base, statut: 'REPORTE' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('REPORT_INVALIDE');
  });
});

describe('PUT /prises : enregistrement', () => {
  it('404 si le traitement n’existe pas ou n’est pas autorisé', async () => {
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    traitementAutorise.mockResolvedValue(null);
    const res = await mettre(base);
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('TRAITEMENT_INTROUVABLE');
    expect(client.query).not.toHaveBeenCalled();
    expect(client.release).toHaveBeenCalled();
  });

  it('404 si l’identifiant du traitement est mal formé', async () => {
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    traitementAutorise.mockRejectedValue(Object.assign(new Error('bad id'), { code: '22P02' }));
    const res = await mettre(base);
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('TRAITEMENT_INTROUVABLE');
  });

  it('200 : le patient confirme une prise (date de confirmation renseignée)', async () => {
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    traitementAutorise.mockResolvedValue({ id: 't1', patient_id: 'pa1' });
    const confirmee = new Date().toISOString();
    repondre(client, [
      ['INSERT INTO prise', { rows: [{ ...ligneBase, statut: 'PRIS', date_confirmation: confirmee }] }],
    ]);

    const res = await mettre(base, 'PATIENT');

    expect(res.status).toBe(200);
    expect(res.body.prise.statut).toBe('PRIS');
    expect(res.body.prise.traitementId).toBe('t1');
    expect(res.body.prise.confirmeLe).toBe(confirmee);

    expect(traitementAutorise).toHaveBeenCalledWith(client, 1, 't1', 'PATIENT');
    const [sql, params] = client.query.mock.calls[0];
    expect(sql).toContain('ON CONFLICT (traitement_id, date_prevue) DO UPDATE');
    expect(params[0]).toBe('t1');
    expect(params[1]).toBe('2026-12-02T08:00:00.000Z');
    expect(params[2]).toBe('PRIS');
    expect(params[3]).not.toBeNull(); // CHECK : PRIS exige date_confirmation
    expect(params[4]).toBeNull();
    expect(client.release).toHaveBeenCalled();
  });

  it('200 : l’aidant confirme la prise d’un patient suivi (droits vérifiés avec le rôle AIDANT)', async () => {
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    traitementAutorise.mockResolvedValue({ id: 't1', patient_id: 'pa1' });
    repondre(client, [['INSERT INTO prise', { rows: [{ ...ligneBase, statut: 'PRIS' }] }]]);

    const res = await mettre(base, 'AIDANT');

    expect(res.status).toBe(200);
    expect(traitementAutorise).toHaveBeenCalledWith(client, 1, 't1', 'AIDANT');
  });

  it('garde la date de confirmation envoyée par le téléphone (synchro hors ligne)', async () => {
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    traitementAutorise.mockResolvedValue({ id: 't1', patient_id: 'pa1' });
    repondre(client, [['INSERT INTO prise', { rows: [{ ...ligneBase, statut: 'PRIS' }] }]]);

    const res = await mettre({ ...base, confirmeLe: '2026-12-02T08:04:00+01:00' });

    expect(res.status).toBe(200);
    expect(client.query.mock.calls[0][1][3]).toBe('2026-12-02T07:04:00.000Z');
  });

  it('200 : un report enregistre reporteJusqua et pas de confirmation', async () => {
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    traitementAutorise.mockResolvedValue({ id: 't1', patient_id: 'pa1' });
    repondre(client, [
      ['INSERT INTO prise', { rows: [{ ...ligneBase, statut: 'REPORTE', reporte_jusqua: '2026-12-02T08:30:00.000Z' }] }],
    ]);

    const res = await mettre({ ...base, statut: 'REPORTE', reporteJusqua: '2026-12-02T08:30:00Z' });

    expect(res.status).toBe(200);
    expect(res.body.prise.reporteJusqua).toBe('2026-12-02T08:30:00.000Z');
    const params = client.query.mock.calls[0][1];
    expect(params[3]).toBeNull();
    expect(params[4]).toBe('2026-12-02T08:30:00.000Z');
  });

  it('200 : un oubli n’a ni confirmation ni report', async () => {
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    traitementAutorise.mockResolvedValue({ id: 't1', patient_id: 'pa1' });
    repondre(client, [['INSERT INTO prise', { rows: [{ ...ligneBase, statut: 'OUBLIE' }] }]]);

    const res = await mettre({ ...base, statut: 'OUBLIE' });

    expect(res.status).toBe(200);
    const params = client.query.mock.calls[0][1];
    expect(params[2]).toBe('OUBLIE');
    expect(params[3]).toBeNull();
    expect(params[4]).toBeNull();
  });

  it('500 si la base plante', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    traitementAutorise.mockResolvedValue({ id: 't1', patient_id: 'pa1' });
    client.query.mockRejectedValue(new Error('boom'));
    const res = await mettre(base);
    expect(res.status).toBe(500);
    expect(res.body.code).toBe('ERREUR_SERVEUR');
    expect(client.release).toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe('GET /prises', () => {
  const periode = '&from=2026-12-02T00:00:00Z&to=2026-12-03T00:00:00Z';

  it('401 sans token', async () => {
    const res = await request(app).get('/prises?patientId=pa1');
    expect(res.status).toBe(401);
  });

  it('400 si la période est absente', async () => {
    const res = await lister('?patientId=pa1');
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('PERIODE_INVALIDE');
  });

  it('400 si la période n’a pas de fuseau', async () => {
    const res = await lister('?patientId=pa1&from=2026-12-02&to=2026-12-03');
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('PERIODE_INVALIDE');
  });

  it('400 si to n’est pas après from', async () => {
    const res = await lister('?patientId=pa1&from=2026-12-03T00:00:00Z&to=2026-12-02T00:00:00Z');
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('PERIODE_INCOHERENTE');
  });

  it('400 si la période dépasse 31 jours', async () => {
    const res = await lister('?patientId=pa1&from=2026-10-01T00:00:00Z&to=2026-12-01T00:00:00Z');
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('PERIODE_TROP_LONGUE');
  });

  it('403 si le patient n’est pas autorisé', async () => {
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    patientAutorise.mockResolvedValue(null);
    const res = await lister(`?patientId=pa1${periode}`);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('PATIENT_NON_AUTORISE');
    expect(client.release).toHaveBeenCalled();
  });

  it('200 : prises du jour + dernière confirmation (vue patient)', async () => {
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    patientAutorise.mockResolvedValue('pa1');
    repondre(client, [
      ['AS derniere', { rows: [{ derniere: '2026-12-02T08:04:00.000Z' }] }],
      [
        'ORDER BY p.date_prevue',
        {
          rows: [
            {
              ...ligneBase,
              statut: 'PRIS',
              date_confirmation: '2026-12-02T08:04:00.000Z',
              nom: 'Metformine',
              dosage: '500 mg',
              quantite_par_prise: 1,
            },
          ],
        },
      ],
    ]);

    const res = await lister(`?patientId=pa1${periode}`, 'PATIENT');

    expect(res.status).toBe(200);
    expect(res.body.prises).toHaveLength(1);
    expect(res.body.prises[0]).toMatchObject({
      id: 'p1',
      traitementId: 't1',
      statut: 'PRIS',
      confirmeLe: '2026-12-02T08:04:00.000Z',
      nom: 'Metformine',
      dosage: '500 mg',
      quantite: 1,
    });
    expect(res.body.derniereConfirmation).toBe('2026-12-02T08:04:00.000Z');
    expect(patientAutorise).toHaveBeenCalledWith(client, 1, 'pa1', 'PATIENT');
  });

  it('200 : l’aidant consulte les prises d’un patient suivi (rôle AIDANT)', async () => {
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    patientAutorise.mockResolvedValue('pa1');
    repondre(client, [['AS derniere', { rows: [{ derniere: null }] }]]);

    const res = await lister(`?patientId=pa1${periode}`, 'AIDANT');

    expect(res.status).toBe(200);
    expect(res.body.prises).toEqual([]);
    expect(res.body.derniereConfirmation).toBeNull();
    expect(patientAutorise).toHaveBeenCalledWith(client, 1, 'pa1', 'AIDANT');
  });

  it('passe la période à la requête SQL en UTC', async () => {
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    patientAutorise.mockResolvedValue('pa1');
    repondre(client, [['AS derniere', { rows: [{ derniere: null }] }]]);

    // le « + » du fuseau doit être encodé dans une URL (%2B), sinon il devient un espace
    const from = encodeURIComponent('2026-12-02T00:00:00+01:00');
    const to = encodeURIComponent('2026-12-03T00:00:00+01:00');
    await lister(`?patientId=pa1&from=${from}&to=${to}`);

    const [, params] = client.query.mock.calls[0];
    expect(params).toEqual(['pa1', '2026-12-01T23:00:00.000Z', '2026-12-02T23:00:00.000Z']);
  });

  it('404 si l’identifiant du patient est mal formé', async () => {
    pool.connect.mockResolvedValue(makeClient());
    patientAutorise.mockRejectedValue(Object.assign(new Error('bad id'), { code: '22P02' }));
    const res = await lister(`?patientId=abc${periode}`);
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('PATIENT_INTROUVABLE');
  });

  it('500 si la base plante', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    pool.connect.mockResolvedValue(makeClient());
    patientAutorise.mockRejectedValue(new Error('boom'));
    const res = await lister(`?patientId=pa1${periode}`);
    expect(res.status).toBe(500);
    expect(res.body.code).toBe('ERREUR_SERVEUR');
    spy.mockRestore();
  });
});

describe('GET /prises/historique', () => {
  it('401 sans token', async () => {
    const res = await request(app).get('/prises/historique?patientId=pa1');
    expect(res.status).toBe(401);
  });

  it.each(['0', '91', 'abc', '2.5'])('400 si jours vaut %s', async (jours) => {
    const res = await lister(`/historique?patientId=pa1&jours=${jours}`);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('JOURS_INVALIDE');
  });

  it('403 si le patient n’est pas autorisé', async () => {
    pool.connect.mockResolvedValue(makeClient());
    patientAutorise.mockResolvedValue(null);
    const res = await lister('/historique?patientId=pa1');
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('PATIENT_NON_AUTORISE');
  });

  it('200 : compte les statuts et calcule le taux d’observance', async () => {
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    patientAutorise.mockResolvedValue('pa1');
    repondre(client, [
      [
        'GROUP BY 1',
        {
          rows: [
            { statut: 'PRIS', n: 3 },
            { statut: 'OUBLIE', n: 1 },
            { statut: 'REPORTE', n: 2 },
          ],
        },
      ],
    ]);

    const res = await lister('/historique?patientId=pa1&jours=14', 'AIDANT');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      jours: 14,
      prevues: 6,
      pris: 3,
      oublie: 1,
      reporte: 2,
      enAttente: 0,
      tauxObservance: 75,
    });
    expect(client.query.mock.calls[0][1]).toEqual(['pa1', 14, 'Africa/Algiers', 120]);
  });

  it('200 : 7 jours par défaut, taux null s’il n’y a rien à comparer', async () => {
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    patientAutorise.mockResolvedValue('pa1');
    repondre(client, [['GROUP BY 1', { rows: [] }]]);

    const res = await lister('/historique?patientId=pa1');

    expect(res.status).toBe(200);
    expect(res.body.jours).toBe(7);
    expect(res.body.prevues).toBe(0);
    expect(res.body.tauxObservance).toBeNull();
  });

  it('200 : une dose sans réponse compte comme oubliée dans le taux', async () => {
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    patientAutorise.mockResolvedValue('pa1');
    // 5 doses prises, 51 jamais confirmées (le serveur les renvoie déjà en OUBLIE) : 5 / 56 = 9 %
    repondre(client, [
      [
        'GROUP BY 1',
        {
          rows: [
            { statut: 'PRIS', n: 5 },
            { statut: 'OUBLIE', n: 51 },
          ],
        },
      ],
    ]);

    const res = await lister('/historique?patientId=pa1&jours=30');

    expect(res.status).toBe(200);
    expect(res.body.prevues).toBe(56);
    expect(res.body.oublie).toBe(51);
    expect(res.body.tauxObservance).toBe(9);
  });

  it('500 si la base plante', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    pool.connect.mockResolvedValue(makeClient());
    patientAutorise.mockRejectedValue(new Error('boom'));
    const res = await lister('/historique?patientId=pa1');
    expect(res.status).toBe(500);
    expect(res.body.code).toBe('ERREUR_SERVEUR');
    spy.mockRestore();
  });

 
describe('GET /prises/bilan (historique semaine / mois / année)', () => {
  const debut = '2026-01-01T00:00:00+01:00';
  const fin = '2027-01-01T00:00:00+01:00';

  it('401 sans token', async () => {
    const res = await request(app).get(`/prises/bilan?patientId=pa1&from=${debut}&to=${fin}`);
    expect(res.status).toBe(401);
  });

  it('400 si les dates manquent ou sont sans fuseau', async () => {
    const res = await lister('/bilan?patientId=pa1&from=2026-01-01&to=2026-02-01');
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('PERIODE_INVALIDE');
  });

  it('400 si la période dépasse 366 jours', async () => {
    const res = await lister(
      `/bilan?patientId=pa1&from=${encodeURIComponent('2025-01-01T00:00:00Z')}&to=${encodeURIComponent('2027-01-01T00:00:00Z')}`,
    );
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('PERIODE_TROP_LONGUE');
  });

  it('403 si le patient n’est pas autorisé', async () => {
    pool.connect.mockResolvedValue(makeClient());
    patientAutorise.mockResolvedValue(null);
    const res = await lister(
      `/bilan?patientId=pa1&from=${encodeURIComponent(debut)}&to=${encodeURIComponent(fin)}`,
    );
    expect(res.status).toBe(403);
  });

  it('200 : renvoie date prévue et statut de chaque prise', async () => {
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    patientAutorise.mockResolvedValue('pa1');
    repondre(client, [
      [
        'FROM prise p',
        {
          rows: [
            { date_prevue: '2026-03-02T07:00:00.000Z', statut: 'PRIS', nom: 'Doliprane' },
            { date_prevue: '2026-03-02T19:00:00.000Z', statut: 'OUBLIE', nom: 'Doliprane' },


          ],
        },
      ],
    ]);

    const res = await lister(
      `/bilan?patientId=pa1&from=${encodeURIComponent(debut)}&to=${encodeURIComponent(fin)}`,
      'AIDANT',
    );

    expect(res.status).toBe(200);
    expect(res.body.prises).toEqual([
            { datePrevue: '2026-03-02T07:00:00.000Z', statut: 'PRIS', nom: 'Doliprane' },
      { datePrevue: '2026-03-02T19:00:00.000Z', statut: 'OUBLIE', nom: 'Doliprane' },

    ]);
  });
});

});