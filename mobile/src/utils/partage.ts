import * as FileSystem from 'expo-file-system/legacy';

// Partage d'un fichier avec le menu du téléphone (enregistrer, envoyer par mail, WhatsApp...).
// expo-sharing est chargé à la demande : si le module natif manque encore (dev client pas reconstruit),
// seul le partage échoue, pas l'écran entier.

export async function partagerUri(uri: string, mimeType: string, uti: string): Promise<void> {
  const Sharing = await import('expo-sharing');
  if (!(await Sharing.isAvailableAsync())) {
    throw new Error('Le partage de fichiers n’est pas disponible sur cet appareil.');
  }
  await Sharing.shareAsync(uri, { mimeType, UTI: uti });
}

// Crée le PDF puis l'écrit dans le cache de l'application avant de le partager :
// le fichier produit directement par expo-print peut être refusé par le partage (surtout dans Expo Go).
export async function partagerPdf(html: string, nom: string): Promise<void> {
  const Print = await import('expo-print');
  const { base64 } = await Print.printToFileAsync({ html, base64: true });
  if (!base64) throw new Error('Le PDF n’a pas pu être créé.');
  const uri = `${FileSystem.cacheDirectory}${nom}`;
  await FileSystem.writeAsStringAsync(uri, base64, { encoding: FileSystem.EncodingType.Base64 });
  await partagerUri(uri, 'application/pdf', 'com.adobe.pdf');
}

// Écrit du texte dans un fichier temporaire (cache) puis le partage.
export async function partagerTexte(
  nom: string,
  contenu: string,
  mimeType: string,
  uti: string,
): Promise<void> {
  const uri = `${FileSystem.cacheDirectory}${nom}`;
  await FileSystem.writeAsStringAsync(uri, contenu);
  await partagerUri(uri, mimeType, uti);
}

export function messageErreurExport(e: unknown): string {
  const m = e instanceof Error ? e.message : '';
  if (/native module|cannot find module/i.test(m)) {
    return 'Cette fonction demande une nouvelle version de l’application (reconstruire le dev client).';
  }
  return m || 'Réessayez plus tard.';
}