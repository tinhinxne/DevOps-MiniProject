require('./helpers');

const jwt = require('jsonwebtoken');
const requireAuth = require('../src/middleware/auth');
const { requireRole } = requireAuth;

const faussesReponses = () => ({ status: jest.fn().mockReturnThis(), json: jest.fn() });

describe('requireAuth', () => {
  it('appelle next() et remplit userId / role avec un token valide', () => {
    const token = jwt.sign({ sub: 42, role: 'AIDANT' }, process.env.JWT_SECRET);
    const req = { headers: { authorization: `Bearer ${token}` } };
    const res = faussesReponses();
    const next = jest.fn();
    requireAuth(req, res, next);
    expect(next).toHaveBeenCalled();
    expect(req.userId).toBe(42);
    expect(req.role).toBe('AIDANT');
  });

  it('401 si le token n’a pas de rôle (ancien token)', () => {
    const token = jwt.sign({ sub: 42 }, process.env.JWT_SECRET);
    const res = faussesReponses();
    const next = jest.fn();
    requireAuth({ headers: { authorization: `Bearer ${token}` } }, res, next);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it('401 si le token est signé avec un autre secret', () => {
    const token = jwt.sign({ sub: 1, role: 'PATIENT' }, 'autre-secret');
    const res = faussesReponses();
    const next = jest.fn();
    requireAuth({ headers: { authorization: `Bearer ${token}` } }, res, next);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it('401 sans en-tête Authorization', () => {
    const res = faussesReponses();
    const next = jest.fn();
    requireAuth({ headers: {} }, res, next);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });
});

describe('requireRole', () => {
  it('laisse passer le bon rôle', () => {
    const next = jest.fn();
    requireRole('PATIENT')({ role: 'PATIENT' }, faussesReponses(), next);
    expect(next).toHaveBeenCalled();
  });

  it('403 pour un autre rôle', () => {
    const res = faussesReponses();
    const next = jest.fn();
    requireRole('AIDANT')({ role: 'PATIENT' }, res, next);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'ROLE_MANQUANT' }));
    expect(next).not.toHaveBeenCalled();
  });
});