const acces = require('../src/lib/acces');

// Faux client PostgreSQL : renvoie les lignes données
const fauxClient = (rows) => ({ query: jest.fn().mockResolvedValue({ rows }) });

const fonctions = [
  'patientAutorise',
  'traitementAutorise',
  'ordonnanceAutorisee',
  'rendezVousAutorise',
  'noteAutorisee',
];

describe.each(fonctions)('%s', (nom) => {
  test('renvoie le résultat quand l’accès est autorisé', async () => {
    const client = fauxClient([{ id: 'x1' }]);
    const res = await acces[nom](client, 'u1', 'x1', 'PATIENT');
    expect(res).toEqual(nom === 'patientAutorise' ? 'x1' : { id: 'x1' });
    expect(client.query).toHaveBeenCalledWith(expect.any(String), ['u1', 'x1']);
  });

  test('renvoie null quand l’accès est refusé', async () => {
    const res = await acces[nom](fauxClient([]), 'u1', 'x1', 'AIDANT');
    expect(res).toBeNull();
  });
});

describe('filtre SQL selon le rôle', () => {
  const sqlPour = async (role) => {
    const client = fauxClient([]);
    await acces.patientAutorise(client, 'u1', 'p1', role);
    return client.query.mock.calls[0][0];
  };

  test('PATIENT : sa propre fiche seulement', async () => {
    const sql = await sqlPour('PATIENT');
    expect(sql).toContain('p.utilisateur_id = $1');
    expect(sql).not.toContain('accompagnement');
  });

  test('AIDANT : les patients suivis seulement', async () => {
    const sql = await sqlPour('AIDANT');
    expect(sql).toContain('accompagnement');
    expect(sql).not.toContain('p.utilisateur_id = $1');
  });

  test('sans rôle : les deux', async () => {
    const sql = await sqlPour(undefined);
    expect(sql).toContain('p.utilisateur_id = $1');
    expect(sql).toContain('accompagnement');
  });
});