import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { Alert, Pressable, StyleSheet, Text } from 'react-native';

import { compterNonEnvoyees } from '@/db/sync';
import { colors, fontSize, radius, spacing } from '@/theme';
import { profilExtras } from '../features/profil/constants';

type Props = {
  onPress?: () => void;
};

export function LogoutButton({ onPress }: Props) {
  const [verif, setVerif] = useState(false);

  const handlePress = async () => {
    setVerif(true);
    const n = await compterNonEnvoyees().catch(() => 0);
    setVerif(false);
    if (n === 0) return onPress?.();

    Alert.alert(
      'Actions non envoyées',
      `${n} action${n > 1 ? 's' : ''} pas encore enregistrée${n > 1 ? 's' : ''} en ligne. ` +
        `Si vous vous déconnectez, ${n > 1 ? 'elles seront perdues' : 'elle sera perdue'}.`,
      [
        { text: 'Annuler', style: 'cancel' },
        { text: 'Se déconnecter quand même', style: 'destructive', onPress: () => onPress?.() },
      ],
    );
  };

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Se déconnecter"
      onPress={handlePress}
      disabled={verif}
      style={({ pressed }) => [styles.button, pressed && styles.pressed]}>
      <Ionicons name="log-out-outline" size={18} color={colors.danger} />
      <Text style={styles.label}>Se déconnecter</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    height: 52,
    borderRadius: radius.lg,
    backgroundColor: profilExtras.dangerSoft,
  },
  pressed: { opacity: 0.7 },
  label: { fontSize: fontSize.sm + 1, fontWeight: '700', color: colors.danger },
});