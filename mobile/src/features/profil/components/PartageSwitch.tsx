import { useEffect, useState } from 'react';
import { Alert, Switch, Text, View } from 'react-native';
import { getPartage, setPartage } from '@/utils/api';

export default function PartageSwitch() {
  const [actif, setActif] = useState<boolean | null>(null); // null = pas encore connu

  useEffect(() => {
    getPartage().then(setActif).catch(() => setActif(null));
  }, []);

  async function changer(valeur: boolean) {
    const avant = actif;
    setActif(valeur);
    try {
      await setPartage(valeur);
    } catch (e) {
      setActif(avant);
      Alert.alert('Partage non modifié', e instanceof Error ? e.message : 'Réessayez plus tard.');
    }
  }

  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 12 }}>
      <Text style={{ fontSize: 16 }}>Partage avec l’aidant</Text>
      <Switch value={actif ?? false} disabled={actif === null} onValueChange={changer} />
    </View>
  );
}