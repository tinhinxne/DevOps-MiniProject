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

// Télécharge mes données : le texte JSON prêt à être enregistré + le nom du fichier.
export async function telechargerMesDonnees(): Promise<{ nom: string; contenu: string }> {
  const data = await apiFetch('/profile/export', { headers: await authHeaders() });
  const jour = String(data.exporte_le ?? new Date().toISOString()).slice(0, 10);
  return { nom: `meditrack-export-${jour}.json`, contenu: JSON.stringify(data, null, 2) };
}