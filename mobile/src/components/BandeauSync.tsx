import { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import {
  abandonnerOperation,
  listerOperationsErreur,
  reessayerErreurs,
  surChangementSync,
} from '@/db/sync';
import type { OperationErreur } from '@/db/sync';
import { colors, fontSize, radius, spacing } from '../theme';

// Bandeau « N éléments non synchronisés » : invisible quand tout est envoyé.
export function BandeauSync() {
  const [ops, setOps] = useState<OperationErreur[]>([]);
  const [ouvert, setOuvert] = useState(false);
  const [enCours, setEnCours] = useState(false);

  const rafraichir = useCallback(() => {
    listerOperationsErreur()
      .then(setOps)
      .catch(() => setOps([])); // pas de base locale (ex. navigateur)
  }, []);

  useEffect(() => {
    rafraichir();
    return surChangementSync(rafraichir);
  }, [rafraichir]);

  if (ops.length === 0) return null;

  const reessayer = async () => {
    setEnCours(true);
    try {
      await reessayerErreurs();
    } finally {
      setEnCours(false);
      rafraichir();
    }
  };

  const abandonner = (op: OperationErreur) =>
    Alert.alert(
      'Abandonner cette modification ?',
      `${op.libelle}\n\nElle sera supprimée de ce téléphone et ne sera jamais envoyée.`,
      [
        { text: 'Annuler', style: 'cancel' },
        { text: 'Abandonner', style: 'destructive', onPress: () => void abandonnerOperation(op.id) },
      ],
    );

  return (
    <View style={styles.box}>
      <Pressable onPress={() => setOuvert((o) => !o)} accessibilityRole="button">
        <Text style={styles.titre}>
          {ops.length === 1 ? '1 élément non synchronisé' : `${ops.length} éléments non synchronisés`}
          {ouvert ? '  ▲' : '  ▼'}
        </Text>
        <Text style={styles.sous}>Le serveur a refusé certaines modifications faites hors ligne.</Text>
      </Pressable>

      {ouvert && (
        <View style={styles.liste}>
          {ops.map((op) => (
            <View key={op.id} style={styles.ligne}>
              <Text style={styles.libelle}>{op.libelle}</Text>
              <Pressable onPress={() => abandonner(op)} accessibilityRole="button">
                <Text style={styles.lien}>Abandonner</Text>
              </Pressable>
            </View>
          ))}
          <Pressable
            onPress={reessayer}
            disabled={enCours}
            style={[styles.bouton, enCours && { opacity: 0.6 }]}
            accessibilityRole="button"
          >
            <Text style={styles.boutonTexte}>{enCours ? 'Envoi…' : 'Réessayer'}</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    backgroundColor: '#FDECEA',
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.sm,
  },
  titre: { fontSize: fontSize.sm, fontWeight: '700', color: '#B3261E' },
  sous: { fontSize: fontSize.sm, color: colors.textSoft },
  liste: { gap: spacing.sm, marginTop: spacing.sm },
  ligne: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  libelle: { flex: 1, fontSize: fontSize.sm, color: colors.text },
  lien: { fontSize: fontSize.sm, fontWeight: '700', color: '#B3261E' },
  bouton: {
    alignSelf: 'flex-start',
    backgroundColor: colors.brand,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  boutonTexte: { fontSize: fontSize.sm, fontWeight: '700', color: colors.white },
});