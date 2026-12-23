import * as SecureStore from '@/utils/secureStore';

import { apiFetch } from './api';

// Appels « mon compte » : changement de mot de passe et export de mes données.
// Les droits viennent du token (espace actif PATIENT ou AIDANT).

async function authHeaders() {
  const token = await SecureStore.getItemAsync('token');
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${token ?? ''}` };
}

// Lève une ApiError dont le message est déjà en français (ex. « Mot de passe actuel incorrect »).
export async function changerMotDePasse(currentPassword: string, newPassword: string): Promise<void> {
  await apiFetch('/auth/change-password', {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify({ currentPassword, newPassword }),
  });
}

// Mes données brutes (réponse de GET /profile/export), utilisées pour le PDF et le JSON.
export async function chargerMesDonnees(): Promise<Record<string, any>> {
  return apiFetch('/profile/export', { headers: await authHeaders() });
}

const jourExport = (data: Record<string, any>) =>
  String(data.exporte_le ?? new Date().toISOString()).slice(0, 10);

// Export technique : le texte JSON prêt à être enregistré + le nom du fichier.
export async function telechargerMesDonnees(): Promise<{ nom: string; contenu: string }> {
  const data = await chargerMesDonnees();
  return { nom: `meditrack-export-${jourExport(data)}.json`, contenu: JSON.stringify(data, null, 2) };
}

// Export lisible : le HTML du PDF + le nom du fichier.
export async function preparerExportPdf(): Promise<{ nom: string; html: string }> {
  const { exportDonneesHtml } = await import('@/features/profil/exportPdf');
  const data = await chargerMesDonnees();
  return { nom: `meditrack-export-${jourExport(data)}.pdf`, html: exportDonneesHtml(data) };
}

export async function supprimerCompte(): Promise<void> {
  await apiFetch('/profile', { method: 'DELETE', headers: await authHeaders() });
}

export type Aidant = { id: string; prenom: string; canal: string; relation: string | null; statut: string };

export async function getAidants(): Promise<{ aidants: Aidant[]; seuil: number }> {
  return apiFetch('/aidants', { headers: await authHeaders() });
}
export async function changerSeuil(seuil: number) {
  await apiFetch('/aidants/seuil', { method: 'PUT', headers: await authHeaders(), body: JSON.stringify({ seuil }) });
}
export async function retirerAidant(id: string) {
  await apiFetch(`/aidants/${id}`, { method: 'DELETE', headers: await authHeaders() });
}