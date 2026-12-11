const { authHeader, repondre } = require('./helpers');

jest.mock('../src/db', () => ({ query: jest.fn(), connect: jest.fn() }));

const request = require('supertest');
const pool = require('../src/db');
const app = require('../src/app');

beforeEach(() => {
  pool.query.mockReset();
  pool.connect.mockReset();
});

const COMPTE = { id: 1, nom_util: 'sonia', prenom: 'Sonia', email: 'sonia@test.com', created_at: '2026-01-01T10:00:00Z' };

// Réponses communes aux deux espaces (compte, espaces, paramètres)
const regleCompte = [
  ['FROM utilisateur WHERE id', { rows: [COMPTE] }],
  ['FROM utilisateur_role', { rows: [{ role: 'PATIENT', created_at: '2026-01-01T10:00:00Z' }] }],
  ['FROM parametre_notif', { rows: [{ rappels_prise: true, seuil_oublis: 3 }] }],
];

// Réponses pour la fiche patient p1
const reglePatient = [
  ['FROM patient WHERE id', { rows: [{ id: 'p1', nom: 'Amrani', prenom: 'Sara', allergies: 'pénicilline' }] }],
  ['FROM habitudes_repas', { rows: [{ reveil: '07:00', coucher: '22:30' }] }],
  ['FROM medecin', { rows: [{ id: 'm1', nom: 'Dr Benali' }] }],
  ['FROM ordonnance', { rows: [{ id: 'o1', titre: 'Diabète', a_une_photo: true }] }],
  ['FROM traitement t', { rows: [{ id: 't1', medicament: 'Metformine', rappels: [{ moment: 'REVEIL', heure: '08:00' }] }] }],
  ['FROM prise p', { rows: [{ id: 'pr1', statut: 'PRIS' }] }],
  ['FROM rendez_vous', { rows: [{ id: 'r1', lieu: 'Clinique' }] }],
  ['FROM note', { rows: [{ id: 'n1', type: 'MEMO', contenu: 'Poser la question' }] }],
  ['FROM notification', { rows: [{ id: 'no1', type: 'RAPPEL' }] }],
  ['FROM proche_notifie', { rows: [{ prenom: 'Karim', canal: 'EMAIL', statut: 'ACCEPTE' }] }],
];

describe('GET /profile/export', () => {
  it('401 sans token', async () => {
    const res = await request(app).get('/profile/export');
    expect(res.status).toBe(401);
    expect(pool.query).not.toHaveBeenCalled();
  });

  it('200 PATIENT : compte + sa fiche, en pièce jointe JSON', async () => {
    repondre(pool, [
      ...regleCompte,
      ['SELECT id FROM patient WHERE utilisateur_id', { rows: [{ id: 'p1' }] }],
      ...reglePatient,
    ]);
    const res = await request(app).get('/profile/export').set(authHeader('PATIENT'));

    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename="meditrack-export-\d{4}-\d{2}-\d{2}\.json"$/);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.espace).toBe('PATIENT');
    expect(res.body.compte.email).toBe('sonia@test.com');
    expect(res.body.parametres_notifications.seuil_oublis).toBe(3);
    expect(res.body.personnes_accompagnees).toBeUndefined();

    const p = res.body.patient;
    expect(p.id).toBe('p1');
    expect(p.habitudes_repas.reveil).toBe('07:00');
    expect(p.medecins).toHaveLength(1);
    expect(p.ordonnances[0].a_une_photo).toBe(true);
    expect(p.traitements[0].rappels[0].heure).toBe('08:00');
    expect(p.prises).toHaveLength(1);
    expect(p.rendez_vous).toHaveLength(1);
    expect(p.notes).toHaveLength(1);
    expect(p.notifications).toHaveLength(1);
    expect(p.proches_prevenus[0].prenom).toBe('Karim');
  });

  it('200 AIDANT : compte + fiches des personnes accompagnées, avec le lien', async () => {
    repondre(pool, [
      ...regleCompte,
      ['FROM accompagnement', { rows: [{ id: 'p1', nom: 'Amrani', prenom: 'Sara', lien: 'PARENT' }] }],
      ...reglePatient,
    ]);
    const res = await request(app).get('/profile/export').set(authHeader('AIDANT'));

    expect(res.status).toBe(200);
    expect(res.body.espace).toBe('AIDANT');
    expect(res.body.patient).toBeUndefined();
    expect(res.body.personnes_accompagnees).toHaveLength(1);
    expect(res.body.personnes_accompagnees[0]).toMatchObject({ lien: 'PARENT', id: 'p1', prenom: 'Sara' });
    expect(res.body.personnes_accompagnees[0].traitements).toHaveLength(1);
  });

  it('200 AIDANT sans personne accompagnée : liste vide', async () => {
    repondre(pool, [...regleCompte, ['FROM accompagnement', { rows: [] }]]);
    const res = await request(app).get('/profile/export').set(authHeader('AIDANT'));
    expect(res.status).toBe(200);
    expect(res.body.personnes_accompagnees).toEqual([]);
  });

  it('200 PATIENT sans fiche patient : patient = null', async () => {
    repondre(pool, [...regleCompte, ['SELECT id FROM patient WHERE utilisateur_id', { rows: [] }]]);
    const res = await request(app).get('/profile/export').set(authHeader('PATIENT'));
    expect(res.status).toBe(200);
    expect(res.body.patient).toBeNull();
  });

  it('ne contient aucun secret (hash, code de reset, token d’invitation, photo)', async () => {
    repondre(pool, [
      ...regleCompte,
      ['SELECT id FROM patient WHERE utilisateur_id', { rows: [{ id: 'p1' }] }],
      ...reglePatient,
    ]);
    await request(app).get('/profile/export').set(authHeader('PATIENT'));
    const sql = pool.query.mock.calls.map((c) => c[0]).join('\n');
    expect(sql).not.toMatch(/mdp_hash|code_hash|reset_mdp/);
    expect(sql).not.toMatch(/proche_notifie[\s\S]*token|\btoken\b/);
    expect(sql).not.toMatch(/\bphoto_url\s*(,|FROM|AS)/); // seulement « photo_url IS NOT NULL »
  });

  it('401 TOKEN_INVALIDE si le compte n’existe plus', async () => {
    repondre(pool, [['FROM utilisateur WHERE id', { rows: [] }]]);
    const res = await request(app).get('/profile/export').set(authHeader('PATIENT'));
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('TOKEN_INVALIDE');
  });

  it('500 si la base échoue', async () => {
    pool.query.mockRejectedValue(new Error('db down'));
    const res = await request(app).get('/profile/export').set(authHeader('PATIENT'));
    expect(res.status).toBe(500);
    expect(res.body.code).toBe('ERREUR_SERVEUR');
  });
});