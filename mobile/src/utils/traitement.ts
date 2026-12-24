import type { HabitudesRepas } from './api';

export type Moment = { id: string; label: string; time: string };

// Heures proposées si le patient n'a renseigné aucune habitude
const MOMENTS_PAR_DEFAUT: Moment[] = [
  { id: 'reveil', label: 'Réveil', time: '07:00' },
  { id: 'petit-dej', label: 'Petit-déj.', time: '07:30' },
  { id: 'dejeuner', label: 'Déjeuner', time: '12:30' },
  { id: 'diner', label: 'Dîner', time: '20:00' },
  { id: 'coucher', label: 'Coucher', time: '23:00' },
];

// Transforme les habitudes du patient (API) en moments de prise.
// On ne garde que les heures renseignées ; si aucune, on propose les heures par défaut.
export function momentsDepuisHabitudes(h?: HabitudesRepas | null): Moment[] {
  const liste: Moment[] = [
    { id: 'reveil', label: 'Réveil', time: h?.reveil ?? '' },
    { id: 'petit-dej', label: 'Petit-déj.', time: h?.petit_dejeuner ?? '' },
    { id: 'dejeuner', label: 'Déjeuner', time: h?.dejeuner ?? '' },
    { id: 'diner', label: 'Dîner', time: h?.diner ?? '' },
    { id: 'coucher', label: 'Coucher', time: h?.coucher ?? '' },
  ].filter((m) => m.time);
  return liste.length > 0 ? liste : MOMENTS_PAR_DEFAUT;
}



// 'Petit-déj' / 'Déjeuner' / ... → enum du backend (PERSO si inconnu)
export function momentDepuisLabel(label: string) {
  const l = label.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (l.includes('reveil')) return 'REVEIL';
  if (l.includes('petit')) return 'PETIT_DEJ';
  if (l.includes('dejeuner')) return 'DEJEUNER';
  if (l.includes('diner')) return 'DINER';
  if (l.includes('coucher')) return 'COUCHER';
  return 'PERSO';
}

// Date locale → 'AAAA-MM-JJ' (évite le décalage de jour avec toISOString)
export const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;