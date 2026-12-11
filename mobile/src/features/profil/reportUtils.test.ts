import type { RapportMedical } from '@/utils/rapport';

import { detailTraitement, formaterTaux, nomComplet, plur, rapportHtml } from './reportUtils';

const RAPPORT: RapportMedical = {
  patient: {
    id: 'p1',
    prenom: 'Sara',
    nom: 'Amrani',
    dateNaissance: '1960-05-04',
    maladiesChroniques: 'Diabète <type 2>',
    allergies: null,
  },
  medecins: [{ id: 'm1', nom: 'Dr Benali', specialite: 'Endocrinologue' }],
  periode: { jours: 30, debut: '2026-11-11T12:00:00.000Z', fin: '2026-12-11T12:00:00.000Z' },
  genereLe: '2026-12-11T12:00:00.000Z',
  stats: { prevues: 14, pris: 9, oublis: 3, reportes: 1, enAttente: 1, tauxObservance: 75 },
  resume: 'Observance correcte, avec quelques oublis.',
  traitements: [
    { id: 't1', nom: 'Metformine', dosage: '500 mg', prevues: 10, pris: 9, oublis: 1, reportes: 0, enAttente: 0, tauxObservance: 90 },
  ],
  semaines: [{ debut: '2026-12-04T12:00:00.000Z', fin: '2026-12-11T12:00:00.000Z', pris: 9, oublis: 1, tauxObservance: 90 }],
  pointsAttention: ['Stock faible : "Metformine" (1 restant).'],
};

describe('reportUtils', () => {
  it('formate le taux, les pluriels et le détail des traitements', () => {
    expect(formaterTaux(75)).toBe('75%');
    expect(formaterTaux(null)).toBe('—');
    expect(plur(1, 'prise')).toBe('prise');
    expect(plur(2, 'prise')).toBe('prises');
    expect(detailTraitement({ pris: 66, oublis: 1 })).toBe('66 prises · 1 oubli');
  });

  it('nomComplet évite le doublon prénom/nom', () => {
    expect(nomComplet({ prenom: 'Sara', nom: 'Amrani' })).toBe('Sara Amrani');
    expect(nomComplet({ prenom: 'Sara', nom: '' })).toBe('Sara');
  });

  it('rapportHtml contient les données et échappe le HTML', () => {
    const html = rapportHtml(RAPPORT);
    expect(html).toContain('Sara Amrani');
    expect(html).toContain('Metformine 500 mg');
    expect(html).toContain('75%');
    expect(html).toContain('Dr Benali (Endocrinologue)');
    expect(html).toContain('Diabète &lt;type 2&gt;'); // pas de balise injectée
    expect(html).toContain('Stock faible : &quot;Metformine&quot;');
    expect(html).not.toContain('<type 2>');
  });

  it('rapportHtml sans traitement ni point d’attention : messages par défaut', () => {
    const html = rapportHtml({ ...RAPPORT, traitements: [], semaines: [], pointsAttention: [] });
    expect(html).toContain('Aucun traitement avec des prises prévues');
    expect(html).toContain('Aucun point d’attention');
    expect(html).not.toContain('Évolution sur');
  });
});