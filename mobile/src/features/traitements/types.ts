export type Ordonnance = {
  id: string;
  titre?: string;
  note?: string;
  medecinId?: string;
  medecinNom?: string;
  delivreeLe: string;
  expireLe: string;
  statut: 'active' | 'ancienne';
  photoUri?: string;
};

export type Medicament = {
  id: string;
  ordonnanceId: string;
  nom: string;
  dosage: string;
  posologie: string;
  prises: { matin: boolean; midi: boolean; soir: boolean };
  duree: string;
  statut: 'en-cours' | 'bientot-fini';
  stock?: number;
  teinte: 'bleu' | 'vert' | 'violet';
};