const { authHeader, makeClient, repondre } = require('./helpers');

jest.mock('../src/db', () => ({ query: jest.fn(), connect: jest.fn() }));

const request = require('supertest');
const pool = require('../src/db');
const app = require('../src/app');
const { construireRapport, taux } = require('../src/lib/rapport');

beforeEach(() => {
  pool.query.mockReset();
  pool.connect.mockReset();
});

const FIN = new Date('2026-12-11T12:00:00Z');
const jourAvant = (n) => new Date(FIN.getTime() - n * 24 * 3600 * 1000).toISOString();
const PATIENT = { id: 'p1', prenom: 'Sara', nom: 'Amrani', date_naissance: '1960-05-04', maladies_chroniques: 'Diabète', allergies: null };
const dose = (traitement_id, nom, statut, joursAvant, extra = {}) => ({
  traitement_id, nom, dosage: '500 mg', statut, date_prevue: jourAvant(joursAvant),
  stock_restant: 40, seuil_stock_faible: 5, ...extra,
});

describe('taux()', () => {
  it('pris / (pris + oublis) arrondi, null sans rien à comparer', () => {
    expect(taux(2, 1)).toBe(67);
    expect(taux(0, 0)).toBeNull();
    expect(taux(0, 3)).toBe(0);
  });
});

describe('construireRapport()', () => {
  it('compte les doses, calcule l’observance globale et par traitement (oublis en premier)', () => {
    const doses = [
      ...Array.from({ length: 9 }, (_, i) => dose('t1', 'Metformine', 'PRIS', i + 1)),
      dose('t1', 'Metformine', 'OUBLIE', 10),
      dose('t2', 'Vitamine D', 'OUBLIE', 2),
      dose('t2', 'Vitamine D', 'OUBLIE', 3),
      dose('t2', 'Vitamine D', 'REPORTE', 1, { dosage: null }),
      dose('t2', 'Vitamine D', 'EN_ATTENTE', 0, { dosage: null }),
    ];
    const r = construireRapport({ patient: PATIENT, medecins: [], doses, fin: FIN, jours: 30 });

    expect(r.stats).toEqual({ pris: 9, oublis: 3, reportes: 1, enAttente: 1, prevues: 14, tauxObservance: 75 });
    expect(r.resume).toBe('Observance correcte, avec quelques oublis.');
    expect(r.traitements.map((t) => t.nom)).toEqual(['Vitamine D', 'Metformine']); // plus d'oublis d'abord
    expect(r.traitements[1]).toMatchObject({ pris: 9, oublis: 1, tauxObservance: 90 });
    expect(r.traitements[0]).toMatchObject({ pris: 0, oublis: 2, tauxObservance: 0 });
    expect(r.traitements[0]).not.toHaveProperty('stockRestant'); // détail interne, pas exposé
  });

  it('points d’attention : oublis (accord singulier/pluriel) et stock faible', () => {
    const doses = [
      dose('t1', 'Metformine', 'PRIS', 3, { stock_restant: 1 }),
      dose('t1', 'Metformine', 'OUBLIE', 2, { stock_restant: 1 }),
      dose('t2', 'Vitamine D', 'OUBLIE', 2, { dosage: null }),
      dose('t2', 'Vitamine D', 'OUBLIE', 3, { dosage: null }),
    ];
    const r = construireRapport({ patient: PATIENT, medecins: [], doses, fin: FIN, jours: 30 });
    expect(r.pointsAttention).toEqual([
      'Vitamine D : 2 prises oubliées sur 2 (observance 0 %).',
      'Metformine 500 mg : 1 prise oubliée sur 2 (observance 50 %).',
      'Stock faible : Metformine (1 restant).',
    ]);
  });

  it('bonne observance : aucun point d’attention', () => {
    const doses = Array.from({ length: 10 }, (_, i) => dose('t1', 'Metformine', 'PRIS', i + 1));
    const r = construireRapport({ patient: PATIENT, medecins: [], doses, fin: FIN, jours: 30 });
    expect(r.stats.tauxObservance).toBe(100);
    expect(r.resume).toBe('Bonne observance globale.');
    expect(r.pointsAttention).toEqual([]);
  });

  it('aucune dose : taux null et message dédié', () => {
    const r = construireRapport({ patient: PATIENT, medecins: [], doses: [], fin: FIN, jours: 30 });
    expect(r.stats).toMatchObject({ prevues: 0, tauxObservance: null });
    expect(r.resume).toBe('Aucune prise à évaluer sur la période.');
    expect(r.traitements).toEqual([]);
  });

  it('évolution : 4 semaines max, de la plus ancienne à la plus récente', () => {
    const doses = [
      dose('t1', 'Metformine', 'OUBLIE', 25), // semaine 1 (28 à 21 jours avant)
      dose('t1', 'Metformine', 'PRIS', 18),   // semaine 2
      dose('t1', 'Metformine', 'PRIS', 10),   // semaine 3
      dose('t1', 'Metformine', 'OUBLIE', 9),  // semaine 3
      dose('t1', 'Metformine', 'PRIS', 2),    // semaine 4
      dose('t1', 'Metformine', 'PRIS', 29),   // hors des 4 semaines : seulement dans les stats
    ];
    const r = construireRapport({ patient: PATIENT, medecins: [], doses, fin: FIN, jours: 30 });
    expect(r.semaines.map((s) => s.tauxObservance)).toEqual([0, 100, 50, 100]);
    expect(r.semaines[3].fin).toBe(FIN.toISOString());
    expect(r.stats.pris).toBe(4);
  });

  it('période courte (< 7 jours) : pas d’évolution par semaine', () => {
    const r = construireRapport({
      patient: PATIENT, medecins: [], doses: [dose('t1', 'Metformine', 'PRIS', 1)], fin: FIN, jours: 5,
    });
    expect(r.semaines).toEqual([]);
  });

  it('en-tête : patient, médecins, période', () => {
    const r = construireRapport({
      patient: PATIENT, medecins: [{ id: 'm1', nom: 'Dr Benali', specialite: null }], doses: [], fin: FIN, jours: 30,
    });
    expect(r.patient).toEqual({
      id: 'p1', prenom: 'Sara', nom: 'Amrani', dateNaissance: '1960-05-04',
      maladiesChroniques: 'Diabète', allergies: null,
    });
    expect(r.medecins).toEqual([{ id: 'm1', nom: 'Dr Benali', specialite: null }]);
    expect(r.periode).toEqual({ jours: 30, debut: jourAvant(30), fin: FIN.toISOString() });
    expect(r.genereLe).toBe(FIN.toISOString());
  });
});

describe('GET /medical/rapport', () => {
  it('401 sans token', async () => {
    const res = await request(app).get('/medical/rapport');
    expect(res.status).toBe(401);
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it.each(['0', '91', 'abc', '1.5'])('400 JOURS_INVALIDE pour jours=%s', async (jours) => {
    const res = await request(app).get(`/medical/rapport?jours=${jours}`).set(authHeader('PATIENT'));
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('JOURS_INVALIDE');
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it('400 PERSONNE_REQUISE : l’aidant doit préciser la personne', async () => {
    const res = await request(app).get('/medical/rapport').set(authHeader('AIDANT'));
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('PERSONNE_REQUISE');
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it('200 PATIENT : son propre rapport (sans personId), 30 jours par défaut', async () => {
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    repondre(client, [
      ['SELECT id FROM patient WHERE utilisateur_id', { rows: [{ id: 'p1' }] }],
      ['FROM patient WHERE id', { rows: [PATIENT] }],
      ['FROM medecin', { rows: [{ id: 'm1', nom: 'Dr Benali', specialite: 'Endocrinologue' }] }],
      ['WITH doses', { rows: [{ ...dose('t1', 'Metformine', 'PRIS', 1) }] }],
    ]);
    const res = await request(app).get('/medical/rapport').set(authHeader('PATIENT'));

    expect(res.status).toBe(200);
    expect(res.body.rapport.patient.prenom).toBe('Sara');
    expect(res.body.rapport.periode.jours).toBe(30);
    expect(res.body.rapport.stats.pris).toBe(1);
    expect(res.body.rapport.medecins[0].nom).toBe('Dr Benali');
    expect(client.release).toHaveBeenCalled();

    // la requête des doses porte bien sur le patient du token, sur 30 jours
    const appelDoses = client.query.mock.calls.find((c) => c[0].includes('WITH doses'));
    expect(appelDoses[1][0]).toBe('p1');
    expect(appelDoses[1][2]).toBe(30);
  });

  it('200 AIDANT : rapport d’une personne accompagnée, période choisie', async () => {
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    repondre(client, [
      ['SELECT p.id FROM patient p WHERE p.id', { rows: [{ id: 'p2' }] }],
      ['FROM patient WHERE id', { rows: [{ ...PATIENT, id: 'p2', prenom: 'Nadia' }] }],
      ['WITH doses', { rows: [] }],
    ]);
    const res = await request(app).get('/medical/rapport?personId=p2&jours=7').set(authHeader('AIDANT'));

    expect(res.status).toBe(200);
    expect(res.body.rapport.patient.prenom).toBe('Nadia');
    expect(res.body.rapport.periode.jours).toBe(7);
    const [sqlAcces, paramsAcces] = client.query.mock.calls[0];
    expect(sqlAcces).toContain('a.utilisateur_id = $1'); // espace AIDANT : seulement les personnes suivies
    expect(paramsAcces).toEqual([1, 'p2']);
  });

  it('403 pour la personne d’un autre aidant (isolation)', async () => {
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    repondre(client, [['SELECT p.id FROM patient p WHERE p.id', { rows: [] }]]);
    const res = await request(app).get('/medical/rapport?personId=autre').set(authHeader('AIDANT'));
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('PATIENT_NON_AUTORISE');
    expect(client.release).toHaveBeenCalled();
  });

  it('403 : un PATIENT ne peut pas demander le rapport d’une autre personne', async () => {
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    repondre(client, [['SELECT p.id FROM patient p WHERE p.id', { rows: [] }]]);
    const res = await request(app).get('/medical/rapport?personId=autre').set(authHeader('PATIENT'));
    expect(res.status).toBe(403);
    expect(client.query.mock.calls[0][0]).toContain('p.utilisateur_id = $1');
  });

  it('404 PATIENT_INTROUVABLE : espace patient sans fiche', async () => {
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    repondre(client, [['SELECT id FROM patient WHERE utilisateur_id', { rows: [] }]]);
    const res = await request(app).get('/medical/rapport').set(authHeader('PATIENT'));
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('PATIENT_INTROUVABLE');
  });

  it('404 si personId est mal formé (uuid invalide)', async () => {
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    repondre(client, [['SELECT p.id FROM patient p WHERE p.id', Object.assign(new Error('uuid'), { code: '22P02' })]]);
    const res = await request(app).get('/medical/rapport?personId=zzz').set(authHeader('AIDANT'));
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('PATIENT_INTROUVABLE');
  });

  it('500 si la base échoue (connexion rendue)', async () => {
    const client = makeClient();
    pool.connect.mockResolvedValue(client);
    client.query.mockRejectedValue(new Error('db down'));
    const res = await request(app).get('/medical/rapport').set(authHeader('PATIENT'));
    expect(res.status).toBe(500);
    expect(res.body.code).toBe('ERREUR_SERVEUR');
    expect(client.release).toHaveBeenCalled();
  });
});