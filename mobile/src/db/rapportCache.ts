import * as FileSystem from 'expo-file-system/legacy';
import { ApiError } from '@/utils/api';

const DOSSIER = `${FileSystem.documentDirectory}rapports/`;

// En ligne : on garde une copie. Hors ligne : on relit la dernière.
export async function rapportAvecRepli<T>(cle: string, serveur: () => Promise<T>): Promise<T> {
  const fichier = `${DOSSIER}${cle}.json`;
  try {
    const rapport = await serveur();
    await FileSystem.makeDirectoryAsync(DOSSIER, { intermediates: true });
    await FileSystem.writeAsStringAsync(fichier, JSON.stringify(rapport));
    return rapport;
  } catch (e) {
    if (!(e instanceof ApiError && e.status === 0)) throw e;
    const info = await FileSystem.getInfoAsync(fichier);
    if (!info.exists) throw e;
    return JSON.parse(await FileSystem.readAsStringAsync(fichier)) as T;
  }
}

export const viderRapports = () => FileSystem.deleteAsync(DOSSIER, { idempotent: true });