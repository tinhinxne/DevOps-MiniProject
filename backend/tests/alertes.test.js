jest.mock('../src/db', () => ({ query: jest.fn() }));
jest.mock('../src/lib/mailer', () => ({ sendMail: jest.fn() }));

const pool = require('../src/db');
const { sendMail } = require('../src/lib/mailer');
const { verifierAlertes } = require('../src/lib/alertes');

const proche = { id: 'a', prenom: 'Sara', contact: 's@t.dz', patient_id: 'p', prenom_patient: 'Ali', seuil: 2 };

// 1re requête : les proches ; 2e : les dernières doses
const preparer = (doses) =>
  pool.query
    .mockResolvedValueOnce({ rows: [proche] })
    .mockResolvedValueOnce({ rows: doses })
    .mockResolvedValue({ rows: [] });

beforeEach(() => jest.resetAllMocks());

test('envoie un e-mail après N oublis consécutifs et mémorise la date', async () => {
  preparer([{ pris: false }, { pris: false }]);
  await expect(verifierAlertes()).resolves.toBe(1);
  expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({ to: 's@t.dz' }));
  expect(pool.query.mock.calls[2][0]).toContain('derniere_alerte_le');
});

test.each([
  ['une prise confirmée', [{ pris: true }, { pris: false }]],
  ['pas assez de doses', [{ pris: false }]],
])('aucun e-mail : %s', async (_, doses) => {
  preparer(doses);
  await expect(verifierAlertes()).resolves.toBe(0);
  expect(sendMail).not.toHaveBeenCalled();
});

test("un envoi en échec n'enregistre pas l'alerte", async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  preparer([{ pris: false }, { pris: false }]);
  sendMail.mockRejectedValue(new Error('smtp'));
  await expect(verifierAlertes()).resolves.toBe(0);
  expect(pool.query).toHaveBeenCalledTimes(2);
  console.error.mockRestore();
});

test('deux vérifications simultanées ne doublent pas', async () => {
  preparer([{ pris: false }, { pris: false }]);
  const resultats = await Promise.all([verifierAlertes(), verifierAlertes()]);
  expect(resultats).toEqual([1, 0]);
});
