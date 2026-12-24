import * as FileSystem from 'expo-file-system/legacy';

const DOSSIER = `${FileSystem.cacheDirectory}ordonnances/`;
const enCours = new Map<string, Promise<string | null>>();

async function charger(uri: string, dest: string, headers?: Record<string, string>) {
  if ((await FileSystem.getInfoAsync(dest)).exists) return dest; // déjà en cache : aucun réseau

  await FileSystem.makeDirectoryAsync(DOSSIER, { intermediates: true });
  // Fichier temporaire : une réponse d'erreur ne doit jamais passer pour une photo en cache
  const tmp = `${dest}.tmp`;
  const r = await FileSystem.downloadAsync(uri, tmp, { headers });
  if (r.status !== 200) {
    await FileSystem.deleteAsync(tmp, { idempotent: true });
    return null;
  }
  await FileSystem.moveAsync({ from: tmp, to: dest });
  return dest;
}

/** Chemin local de la photo (cache, sinon téléchargement). null si le serveur refuse. */
export function photoEnCache(uri: string, headers?: Record<string, string>) {
  const dest = DOSSIER + uri.split('/ordonnances/')[1].replace('/', '_') + '.jpg';
  let p = enCours.get(dest); // miniature et plein écran partagent le même téléchargement
  if (!p) {
    p = charger(uri, dest, headers).finally(() => enCours.delete(dest));
    enCours.set(dest, p);
  }
  return p;
}

// Photos pas encore envoyées : hors du cache, que le système peut vider
const ATTENTE = `${FileSystem.documentDirectory}ordonnances_attente/`;

export async function garderPhotoEnAttente(id: string, uri: string) {
  await FileSystem.makeDirectoryAsync(ATTENTE, { intermediates: true });
  await FileSystem.makeDirectoryAsync(DOSSIER, { intermediates: true });
  await FileSystem.copyAsync({ from: uri, to: `${ATTENTE}${id}.jpg` });
  await FileSystem.copyAsync({ from: uri, to: `${DOSSIER}${id}_photo.jpg` }); // pour l'affichage
}

export async function lirePhotoEnAttente(id: string) {
  const f = `${ATTENTE}${id}.jpg`;
  if (!(await FileSystem.getInfoAsync(f)).exists) return null;
  return FileSystem.readAsStringAsync(f, { encoding: 'base64' });
}

export const supprimerPhotoEnAttente = (id: string) =>
  FileSystem.deleteAsync(`${ATTENTE}${id}.jpg`, { idempotent: true });

export async function viderPhotos() {
  await FileSystem.deleteAsync(DOSSIER, { idempotent: true });
  await FileSystem.deleteAsync(ATTENTE, { idempotent: true });
}