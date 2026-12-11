import * as SecureStore from '@/utils/secureStore';

import { apiFetch } from './api';

// Rapport médical d'observance (GET /medical/rapport) : calculé par le serveur.

export type StatsObservance = {
  prevues: number;
  pris: number;
  oublis: number;
  reportes: number;
  enAttente: number;
  tauxObservance: number | null; // en %, null s'il n'y a rien à comparer
};

export type RapportMedical = {
  patient: {
    id: string;
    prenom: string;
    nom: string;
    dateNaissance: string | null; // AAAA-MM-JJ
    maladiesChroniques: string | null;
    allergies: string | null;
  };
  medecins: { id: string; nom: string; specialite: string | null }[];
  periode: { jours: number; debut: string; fin: string }; // dates ISO
  genereLe: string; // date ISO
  stats: StatsObservance;
  resume: string;
  traitements: (StatsObservance & { id: string; nom: string; dosage: string | null })[];
  semaines: { debut: string; fin: string; pris: number; oublis: number; tauxObservance: number | null }[];
  pointsAttention: string[];
};

// personId : la personne accompagnée (espace aidant, obligatoire). Sans personId : mon propre rapport (espace patient).
export async function chargerRapport(personId?: string, jours = 30): Promise<RapportMedical> {
  const token = await SecureStore.getItemAsync('token');
  const query = `jours=${jours}${personId ? `&personId=${encodeURIComponent(personId)}` : ''}`;
  const data = await apiFetch(`/medical/rapport?${query}`, {
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token ?? ''}` },
  });
  return data.rapport;
}