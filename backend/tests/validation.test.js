const { authHeader } = require('./helpers');

jest.mock('../src/db', () => ({ query: jest.fn(), connect: jest.fn() }));

const request = require('supertest');
const pool = require('../src/db');
const app = require('../src/app');
const v = require('../src/lib/validation');

beforeEach(() => jest.clearAllMocks());

describe('lib/validation', () => {
  it('nom : lettres uniquement', () => {
    expect(v.validerNom('Léa', 'Prénom')).toBeNull();
    expect(v.validerNom("Aït-Ouali", 'Nom')).toBeNull();
    expect(v.validerNom('Ali123', 'Prénom')).toMatch(/lettres/);
    expect(v.validerNom('@@', 'Prénom')).not.toBeNull();
  });

  it('téléphone algérien', () => {
    expect(v.validerTelephone('0555 12 34 56')).toBeNull();
    expect(v.validerTelephone('+213661234567')).toBeNull();
    expect(v.validerTelephone('021234567')).toBeNull();
    expect(v.validerTelephone('0812345678')).not.toBeNull();
    expect(v.normaliserTelephone('0555 12 34 56')).toBe('+213555123456');
  });

  it('date de naissance : existe et pas dans le futur', () => {
    expect(v.validerDateNaissance('1990-05-12')).toBeNull();
    expect(v.validerDateNaissance('2000-02-30')).toMatch(/existe pas/);
    expect(v.validerDateNaissance('2099-01-01')).toMatch(/futur/);
  });

  it('email, pseudo et texte médical', () => {
    expect(v.validerEmail('nom@exemple.dz')).toBeNull();
    expect(v.validerEmail('a@b.c')).not.toBeNull();
    expect(v.validerPseudo('amina_93')).toBeNull();
    expect(v.validerPseudo('amina')).not.toBeNull();
    expect(v.validerTexteMedical('Diabète type 2', 'Maladies')).toBeNull();
    expect(v.validerTexteMedical('123', 'Maladies')).not.toBeNull();
  });
});

describe('PUT /profile refuse les valeurs invalides (sans toucher la base)', () => {
  const valide = { prenom: 'Amina', nom: 'Benali', email: 'amina@test.dz' };

  it.each([
    [{ prenom: 'Ali123' }, 'PRENOM_INVALIDE'],
    [{ email: 'a@b.c' }, 'EMAIL_INVALIDE'],
    [{ telephone: '0812345678' }, 'TELEPHONE_INVALIDE'],
    [{ date_naissance: '2099-01-01' }, 'DATE_INVALIDE'],
    [{ nom_util: 'amina' }, 'NOM_UTIL_INVALIDE'],
  ])('%o → 400 %s', async (champ, code) => {
    const res = await request(app)
      .put('/profile')
      .set(authHeader())
      .send({ ...valide, ...champ });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe(code);
    expect(pool.connect).not.toHaveBeenCalled();
  });
});

describe('POST /aidants/invitations refuse un prénom invalide', () => {
  it('400 PRENOM_INVALIDE', async () => {
    const res = await request(app)
      .post('/aidants/invitations')
      .set(authHeader())
      .send({ prenom: 'K4rim', contact: 'karim@test.com', canal: 'EMAIL' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('PRENOM_INVALIDE');
  });
});