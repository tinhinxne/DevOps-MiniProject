import * as SecureStore from '@/utils/secureStore';

import { apiFetch } from './api';

// Appels vers les routes /prises du backend (suivi des prises, patient et aidant).
// Les droits viennent du token : un patient agit sur ses traitements,
// un aidant sur ceux des patients qu'il suit.

export type StatutPrise = 'EN_ATTENTE' | 'PRIS' | 'OUBLIE' | 'REPORTE';

export type PriseServeur = {
  id: string;
  traitementId: string;
  datePrevue: string; // ISO (UTC)
  statut: StatutPrise;
  confirmeLe: string | null;
  reporteJusqua: string | null;
  nom?: string;
  dosage?: string | null;
  quantite?: number;
};

export type HistoriquePrises = {
  jours: number;
  prevues: number; // doses prévues déjà passées sur la période (prises + oubliées + reportées + en attente)
  pris: number;
  oublie: number;
  reporte: number;
  enAttente: number;
  tauxObservance: number | null; // en %, null s'il n'y a rien à comparer
};

async function authHeaders() {
  const token = await SecureStore.getItemAsync('token');
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${token ?? ''}` };
}

// Enregistre (ou met à jour) l'état d'une prise.
// datePrevue : l'instant exact de la prise, ex. dose.date.toISOString() (toujours avec fuseau).
export async function enregistrerPrise(body: {
  traitementId: string;
  datePrevue: string;
  statut: StatutPrise;
  confirmeLe?: string;
  reporteJusqua?: string; // obligatoire pour REPORTE
}): Promise<PriseServeur> {
  const data = await apiFetch('/prises', {
    method: 'PUT',
    headers: await authHeaders(),
    body: JSON.stringify(body),
  });
  return data.prise;
}

// Prises enregistrées pour un patient entre debut (inclus) et fin (exclu), 31 jours max.
export async function listerPrises(
  patientId: string,
  debut: Date,
  fin: Date,
): Promise<{ prises: PriseServeur[]; derniereConfirmation: string | null }> {
  const query =
    `patientId=${encodeURIComponent(patientId)}` +
    `&from=${encodeURIComponent(debut.toISOString())}` +
    `&to=${encodeURIComponent(fin.toISOString())}`;
  const data = await apiFetch(`/prises?${query}`, { headers: await authHeaders() });
  return { prises: data.prises, derniereConfirmation: data.derniereConfirmation ?? null };
}

// Bilan des doses prévues sur les N derniers jours (1 à 90) + taux d'observance.
// Une dose passée sans réponse est comptée comme oubliée par le serveur.
export async function historiquePrises(patientId: string, jours = 7): Promise<HistoriquePrises> {
  const query = `patientId=${encodeURIComponent(patientId)}&jours=${jours}`;
  return apiFetch(`/prises/historique?${query}`, { headers: await authHeaders() });
}

 export type PriseBilan = { datePrevue: string; statut: StatutPrise; nom: string };



// Prises enregistrées (date + statut) sur une période passée, 366 jours max.
// Sert à l'historique filtrable (semaine / mois / année) de la page Suivi.
export async function bilanPrises(
  patientId: string,
  debut: Date,
  fin: Date,
): Promise<PriseBilan[]> {
  const query =
    `patientId=${encodeURIComponent(patientId)}` +
    `&from=${encodeURIComponent(debut.toISOString())}` +
    `&to=${encodeURIComponent(fin.toISOString())}`;
  const data = await apiFetch(`/prises/bilan?${query}`, { headers: await authHeaders() });
  return data.prises;
}