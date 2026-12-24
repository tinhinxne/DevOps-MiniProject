import { useEffect, useState } from 'react';
import { Alert, Pressable, Text, TextInput, View } from 'react-native';
import { compterMessagesEnAttente, envoyerMessageAidant, surChangementSync } from '@/db/sync';

export default function MessageAidant() {
  const [texte, setTexte] = useState('');
  const [occupe, setOccupe] = useState(false);
  const [attente, setAttente] = useState(0);

  useEffect(() => {
    const lire = () => void compterMessagesEnAttente().then(setAttente);
    lire();
    return surChangementSync(lire);
  }, []);

  async function envoyer() {
    setOccupe(true);
    try {
      const etat = await envoyerMessageAidant(texte.trim());
      setTexte('');
      setAttente(await compterMessagesEnAttente());
      Alert.alert(
        etat === 'envoye' ? 'Message envoyé' : etat === 'attente' ? 'Message enregistré' : 'Message refusé',
        etat === 'envoye'
          ? 'Votre aidant va le recevoir par e-mail.'
          : etat === 'attente'
            ? 'Vous n’avez pas de connexion. Il partira automatiquement dès son retour.'
            : 'Vérifiez que le partage est activé et qu’un aidant a accepté l’invitation.',
      );
    } catch {
      Alert.alert('Erreur', 'Impossible d’enregistrer le message.');
    } finally {
      setOccupe(false);
    }
  }

  const bloque = occupe || !texte.trim();
  return (
    <View style={{ gap: 8, paddingVertical: 12 }}>
      <TextInput
        value={texte}
        onChangeText={setTexte}
        placeholder="Écrire à mon aidant…"
        multiline
        maxLength={2000}
        style={{ borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 12, padding: 12, minHeight: 110, textAlignVertical: 'top' }}
      />
      <Pressable
        onPress={envoyer}
        disabled={bloque}
        style={{ backgroundColor: '#0878AA', borderRadius: 12, padding: 14, alignItems: 'center', opacity: bloque ? 0.5 : 1 }}>
        <Text style={{ color: '#fff', fontWeight: '700' }}>Envoyer</Text>
      </Pressable>
      {attente > 0 && <Text>{attente} message(s) en attente d’envoi</Text>}
    </View>
  );
}