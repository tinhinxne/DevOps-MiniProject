import { Alert, Platform } from 'react-native';
import { ApiError } from './api';

// Popup d'erreur : titre « Pas de connexion » quand le réseau manque.
export function alerterErreur(e: unknown, titre = 'Erreur') {
  const horsLigne = e instanceof ApiError && e.status === 0;
  const t = horsLigne ? 'Pas de connexion' : titre;
  const message = e instanceof Error ? e.message : 'Réessayez.';
  if (Platform.OS === 'web') window.alert(`${t}\n${message}`);
  else Alert.alert(t, message);
}
