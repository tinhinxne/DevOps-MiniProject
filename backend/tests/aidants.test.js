const { authHeader, makeClient, repondre, appel, requetes } = require('./helpers');

// Aucun vrai e-mail : nodemailer est remplacé avant le chargement de l'application
const mockSendMail = jest.fn();
jest.mock('nodemailer', () => ({
  createTransport: jest.fn(() => ({ sendMail: mockSendMail })),
}));
jest.mock('../src/db', () => ({ query: jest.fn(), connect: jest.fn() }));

const request = require('supertest');
const pool = require('../src/db');
const app = require('../src/app');

const ID_INVITATION = '3f2b8c1e-5a4d-4c3b-9e8f-1a2b3c4d5e6f';
const corps = { prenom: 'Karim', contact: 'Karim@Mail.DZ', canal: 'EMAIL', lien: 'ENFANT' };

const inviter = (body) => request(app).post('/aidants/invitations').set(authHeader()).send(body);

// Cas nominal : fiche patient trouvée, aucun doublon, invitation créée
const scenario = (client, avant = []) =>
  repondre(client, [
    ...avant,
    ['AS patient_id', { rows: [{ patient_id: 3, prenom: 'Sara' }] }],
    ['INSERT INTO proche_notifie', { rows: [{ token: ID_INVITATION }] }],
  ]);

let client;
beforeEach(() => {
  pool.query.mockReset();
  pool.connect.mockReset();
  mockSendMail.mockReset().mockResolvedValue({});
  client = makeClient();
  pool.connect.mockResolvedValue(client);
  repondre(client, []);
});

describe('POST /aidants/invitations : validation', () => {
  it('401 sans token', async () => {
    const res = await request(app).post('/aidants/invitations').send(corps);
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('TOKEN_INVALIDE');
  });

  it.each([
    ['sans corps', undefined],
    ['prénom manquant', { ...corps, prenom: undefined }],
    ['prénom vide', { ...corps, prenom: '   ' }],
    ['contact manquant', { ...corps, contact: undefined }],
    ['canal inconnu', { ...corps, canal: 'SMS' }],
    ['e-mail invalide', { ...corps, contact: 'pas-un-email' }],
    ['WhatsApp : mauvais préfixe', { ...corps, canal: 'WHATSAPP', contact: '0555123456' }],
    ['WhatsApp : trop court', { ...corps, canal: 'WHATSAPP', contact: '21355512' }],
  ])('400 CONTACT_INVALIDE (%s)', async (_nom, body) => {
    const res = await inviter(body);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('CONTACT_INVALIDE');
    expect(pool.connect).not.toHaveBeenCalled();
  });
});

describe('POST /aidants/invitations : prénom et lien (validation partagée)', () => {
  it.each([
    ['HTML', '<b>Karim</b>'],
    ['chiffre', 'Karim2'],
    ['une seule lettre', 'K'],
    ['trop long', 'K'.repeat(51)],
  ])('400 PRENOM_INVALIDE (prénom %s), sans connexion ni mail', async (_nom, prenom) => {
    const res = await inviter({ ...corps, prenom });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('PRENOM_INVALIDE');
    expect(pool.connect).not.toHaveBeenCalled();
    expect(mockSendMail).not.toHaveBeenCalled();
  });

  it.each([['HTML', '<script>'], ['chiffres', '1234'], ['trop long', 'l'.repeat(101)]])(
    '400 LIEN_INVALIDE (lien %s)',
    async (_nom, lien) => {
      const res = await inviter({ ...corps, lien });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('LIEN_INVALIDE');
      expect(pool.connect).not.toHaveBeenCalled();
    },
  );

  it('le lien reste facultatif', async () => {
    scenario(client);
    const res = await inviter({ ...corps, lien: undefined });
    expect(res.status).toBe(201);
  });

  it('accepte un prénom composé ou accentué', async () => {
    scenario(client);
    const res = await inviter({ ...corps, prenom: 'Jean-Éric' });
    expect(res.status).toBe(201);
    expect(appel(client, 'INSERT INTO proche_notifie')[1][1]).toBe('Jean-Éric');
  });
});

describe('POST /aidants/invitations : envoi', () => {
  it('404 PATIENT_INTROUVABLE si l’utilisateur n’a pas d’espace patient', async () => {
    const res = await inviter(corps);
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('PATIENT_INTROUVABLE');
    expect(requetes(client)).toContain('ROLLBACK');
    expect(mockSendMail).not.toHaveBeenCalled();
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('409 AIDANT_DEJA_INVITE si cette personne est déjà invitée', async () => {
    scenario(client, [['SELECT 1 FROM proche_notifie', { rows: [{}], rowCount: 1 }]]);

    const res = await inviter(corps);

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('AIDANT_DEJA_INVITE');
    expect(requetes(client)).toContain('ROLLBACK');
    expect(requetes(client)).not.toContain('COMMIT');
    expect(mockSendMail).not.toHaveBeenCalled();
  });

  it('201 EMAIL : enregistre l’invitation puis envoie le mail avec les liens', async () => {
    scenario(client);

    const res = await inviter(corps);

    expect(res.status).toBe(201);
    expect(res.body).toEqual({ invitation: { canal: 'EMAIL' } });

    // ancienne invitation refusée supprimée, contact normalisé en minuscules
    expect(appel(client, 'DELETE FROM proche_notifie')[1]).toEqual([3, 'karim@mail.dz']);
    expect(appel(client, 'INSERT INTO proche_notifie')[1]).toEqual([3, 'Karim', 'karim@mail.dz', 'EMAIL', 'ENFANT']);
    expect(appel(client, 'INSERT INTO parametre_notif')[1]).toEqual([1, 3]);

    expect(mockSendMail).toHaveBeenCalledTimes(1);
    const mail = mockSendMail.mock.calls[0][0];
    expect(mail.to).toBe('karim@mail.dz');
    expect(mail.subject).toMatch(/Invitation/);
    expect(mail.text).toContain(`/aidants/invitations/${ID_INVITATION}?choix=accepter`);
    expect(mail.text).toContain(`/aidants/invitations/${ID_INVITATION}?choix=refuser`);
    expect(mail.text).toContain('Sara');
    expect(requetes(client).at(-1)).toBe('COMMIT');
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('échappe le HTML dans le mail (le prénom du patient vient de la base)', async () => {
    repondre(client, [
      ['AS patient_id', { rows: [{ patient_id: 3, prenom: '<b>Sara</b>' }] }],
      ['INSERT INTO proche_notifie', { rows: [{ token: ID_INVITATION }] }],
    ]);

    await inviter(corps);

    const { html } = mockSendMail.mock.calls[0][0];
    expect(html).not.toContain('<b>Sara</b>');
    expect(html).toContain('&lt;b&gt;Sara&lt;/b&gt;');
  });

  it('201 WHATSAPP : pas d’e-mail, numéro conservé tel quel', async () => {
    scenario(client);

    const res = await inviter({ prenom: 'Lina', contact: ' 213512345678 ', canal: 'WHATSAPP' });

    expect(res.status).toBe(201);
    expect(res.body.invitation.canal).toBe('WHATSAPP');
    expect(mockSendMail).not.toHaveBeenCalled();
    expect(appel(client, 'INSERT INTO proche_notifie')[1]).toEqual([3, 'Lina', '213512345678', 'WHATSAPP', null]);
    expect(requetes(client).at(-1)).toBe('COMMIT');
  });

  it.each([
    ['5', 5, 5],
    ['absent', undefined, 3],
    ['zéro', 0, 3],
    ['décimal', 1.5, 3],
    ['texte', '2', 3],
  ])('seuil d’oublis %s → %s utilisé', async (_nom, saisi, utilise) => {
    scenario(client);
    await inviter({ ...corps, seuil_oublis: saisi });
    expect(appel(client, 'INSERT INTO parametre_notif')[1]).toEqual([1, utilise]);
  });

  it('tronque le lien de parenté à 50 caractères', async () => {
    scenario(client);
    await inviter({ ...corps, lien: 'l'.repeat(80) });
    expect(appel(client, 'INSERT INTO proche_notifie')[1][4]).toHaveLength(50);
  });

  it('502 ENVOI_ECHOUE et annule tout si le mail ne part pas', async () => {
    scenario(client);
    mockSendMail.mockRejectedValue(new Error('SMTP HS'));

    const res = await inviter(corps);

    expect(res.status).toBe(502);
    expect(res.body.code).toBe('ENVOI_ECHOUE');
    expect(requetes(client)).toContain('ROLLBACK');
    expect(requetes(client)).not.toContain('COMMIT');
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('500 avec ROLLBACK sur une erreur de base de données', async () => {
    scenario(client, [['INSERT INTO proche_notifie', new Error('boom')]]);

    const res = await inviter(corps);

    expect(res.status).toBe(500);
    expect(res.body.code).toBe('ERREUR_SERVEUR');
    expect(requetes(client)).toContain('ROLLBACK');
    expect(mockSendMail).not.toHaveBeenCalled();
    expect(client.release).toHaveBeenCalledTimes(1);
  });
});

describe('GET /aidants/invitations/:token (page ouverte depuis l’e-mail)', () => {
  const ouvrir = (token = ID_INVITATION, requete = '') => request(app).get(`/aidants/invitations/${token}${requete}`);
  const invitation = (surcharge = {}) => ({
    rows: [{ prenom: 'Karim', statut: 'EN_ATTENTE', prenom_patient: 'Sara', ...surcharge }],
  });

  it('ne demande pas de token d’authentification (lien du mail)', async () => {
    pool.query.mockResolvedValue(invitation());
    const res = await ouvrir();
    expect(res.status).toBe(200);
  });

  it('404 si le lien n’est pas un UUID, sans requête SQL', async () => {
    const res = await ouvrir('nimporte-quoi');
    expect(res.status).toBe(404);
    expect(res.text).toMatch(/invalide/);
    expect(pool.query).not.toHaveBeenCalled();
  });

  it('404 si l’invitation n’existe plus', async () => {
    pool.query.mockResolvedValue({ rows: [] });
    const res = await ouvrir();
    expect(res.status).toBe(404);
    expect(res.text).toMatch(/existe plus/);
  });

  it.each([
    ['ACCEPTE', 'accepté'],
    ['REFUSE', 'refusé'],
  ])('indique que l’invitation a déjà été %s', async (statut, dit) => {
    pool.query.mockResolvedValue(invitation({ statut }));
    const res = await ouvrir();
    expect(res.status).toBe(200);
    expect(res.text).toContain(dit);
    expect(res.text).not.toContain('<form');
  });

  it('propose par défaut de confirmer l’acceptation (formulaire POST)', async () => {
    pool.query.mockResolvedValue(invitation());
    const res = await ouvrir();
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.text).toContain(`/aidants/invitations/${ID_INVITATION}/reponse`);
    expect(res.text).toContain('name="choix" value="accepter"');
    expect(res.text).toContain('Sara');
    expect(pool.query.mock.calls[0][1]).toEqual([ID_INVITATION]);
  });

  it('?choix=refuser propose de confirmer le refus', async () => {
    pool.query.mockResolvedValue(invitation());
    const res = await ouvrir(ID_INVITATION, '?choix=refuser');
    expect(res.text).toContain('name="choix" value="refuser"');
    expect(res.text).toContain('class="no"');
  });

  it('affiche « Une personne » si le patient n’a pas de prénom', async () => {
    pool.query.mockResolvedValue(invitation({ prenom_patient: null }));
    const res = await ouvrir();
    expect(res.text).toContain('Une personne');
  });

  it('échappe le HTML du prénom (pas d’injection de script)', async () => {
    pool.query.mockResolvedValue(invitation({ prenom: '<script>alert(1)</script>' }));
    const res = await ouvrir();
    expect(res.text).not.toContain('<script>');
    expect(res.text).toContain('&lt;script&gt;');
  });

  it('500 sur une erreur de base de données', async () => {
    pool.query.mockRejectedValue(new Error('boom'));
    const res = await ouvrir();
    expect(res.status).toBe(500);
    expect(res.text).toMatch(/Erreur serveur/);
  });
});

describe('POST /aidants/invitations/:token/reponse', () => {
  const repondreInvitation = (choix, token = ID_INVITATION) =>
    request(app).post(`/aidants/invitations/${token}/reponse`).type('form').send({ choix });

  it('400 si le lien n’est pas un UUID', async () => {
    const res = await repondreInvitation('accepter', 'nimporte-quoi');
    expect(res.status).toBe(400);
    expect(pool.query).not.toHaveBeenCalled();
  });

  it.each([['inconnu', 'peut-etre'], ['absent', undefined]])('400 si le choix est %s', async (_nom, choix) => {
    const res = await repondreInvitation(choix);
    expect(res.status).toBe(400);
    expect(res.text).toMatch(/invalide/);
    expect(pool.query).not.toHaveBeenCalled();
  });

  it('200 enregistre l’acceptation', async () => {
    pool.query.mockResolvedValue({ rowCount: 1 });

    const res = await repondreInvitation('accepter');

    expect(res.status).toBe(200);
    expect(res.text).toMatch(/Merci/);
    expect(pool.query.mock.calls[0][1]).toEqual(['ACCEPTE', ID_INVITATION]);
  });

  it('ne modifie que les invitations encore en attente (réponse non rejouable)', async () => {
    pool.query.mockResolvedValue({ rowCount: 1 });
    await repondreInvitation('refuser');
    expect(pool.query.mock.calls[0][0]).toContain("statut = 'EN_ATTENTE'");
  });

  it('200 enregistre le refus', async () => {
    pool.query.mockResolvedValue({ rowCount: 1 });

    const res = await repondreInvitation('refuser');

    expect(res.status).toBe(200);
    expect(res.text).toMatch(/refusée/);
    expect(pool.query.mock.calls[0][1]).toEqual(['REFUSE', ID_INVITATION]);
  });

  it('accepte aussi un corps JSON', async () => {
    pool.query.mockResolvedValue({ rowCount: 1 });
    const res = await request(app).post(`/aidants/invitations/${ID_INVITATION}/reponse`).send({ choix: 'accepter' });
    expect(res.status).toBe(200);
    expect(pool.query.mock.calls[0][1][0]).toBe('ACCEPTE');
  });

  it('indique que l’invitation a déjà reçu une réponse (aucune ligne modifiée)', async () => {
    pool.query.mockResolvedValue({ rowCount: 0 });
    const res = await repondreInvitation('accepter');
    expect(res.status).toBe(200);
    expect(res.text).toMatch(/déjà reçu une réponse/);
  });

  it('500 sur une erreur de base de données', async () => {
    pool.query.mockRejectedValue(new Error('boom'));
    const res = await repondreInvitation('accepter');
    expect(res.status).toBe(500);
    expect(res.text).toMatch(/Erreur serveur/);
  });
});