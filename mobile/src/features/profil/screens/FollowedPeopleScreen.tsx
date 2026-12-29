import { useCallback, useMemo, useState } from 'react';
import { getPatientsSuivisAvecRepli } from '@/db/sync';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter, type Href } from 'expo-router';

import { colors, fontSize, radius, spacing } from '@/theme';
import { ApiError, type Patient } from '@/utils/api';
import { definirPatientActif, lirePatientsActifs, replanifier } from '@/utils/rappels';

import { SubPageHeader } from '@/components/SubPageHeader';
import PatientRow from '@/components/PatientRow';

export default function FollowedPeopleScreen() {
  const router = useRouter();
  const [people, setPeople] = useState<Patient[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [actifs, setActifs] = useState<string[]>([]);

  // Recharge la liste à chaque retour sur l'écran
  useFocusEffect(
    useCallback(() => {
      let active = true;
      (async () => {
        try {
          const list = await getPatientsSuivisAvecRepli();
          const ids = await lirePatientsActifs();
          if (active) {
            setPeople(list);
            setActifs(ids);
            setError(null);
          }
        } catch (e) {
          if (active) setError(e instanceof ApiError ? e.message : 'Chargement impossible.');
        } finally {
          if (active) setLoading(false);
        }
      })();
      return () => {
        active = false;
      };
    }, [])
  );

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return people;
    return people.filter((p) => `${p.prenom} ${p.nom}`.toLowerCase().includes(q));
  }, [people, query]);

  // Recevoir (ou non) les rappels de cette personne sur ce téléphone
  const basculerRappels = async (p: Patient, actif: boolean) => {
    setActifs((cur) => (actif ? [...cur, p.id] : cur.filter((x) => x !== p.id)));
    await definirPatientActif(p.id, actif);
    await replanifier();
  };

  const openMedical = (p: Patient) =>
    router.push({ pathname: '/profil-medical', params: { personId: p.id } } as unknown as Href);

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <SubPageHeader title="Toutes les personnes" />

      <TextInput
        value={query}
        onChangeText={setQuery}
        placeholder="Rechercher une personne"
        placeholderTextColor={colors.textMuted}
        style={styles.search}
      />

      <View style={styles.countRow}>
        <Text style={styles.countLabel}>TOUTES LES PERSONNES</Text>
        <Text style={styles.countLabel}>
          {list.length} {list.length > 1 ? 'résultats' : 'résultat'}
        </Text>
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.brand} />
        </View>
      ) : error ? (
        <View style={styles.card}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : list.length === 0 ? (
        <View style={styles.card}>
          <Text style={styles.emptyText}>
            {people.length === 0 ? 'Aucune personne suivie pour le moment.' : 'Aucun résultat.'}
          </Text>
        </View>
      ) : (
        <View style={styles.card}>
          {list.map((p, i) => (
            <View key={p.id} style={i > 0 ? styles.sep : undefined}>
              <PatientRow patient={p} onPress={() => openMedical(p)} />
            </View>
          ))}
        </View>
      )}

      {!loading && !error && people.length > 0 && (
        <>
          <View style={styles.countRow}>
            <Text style={styles.countLabel}>RAPPELS SUR CE TÉLÉPHONE</Text>
          </View>
          <View style={styles.card}>
            {people.map((p, i) => (
              <View key={p.id} style={[styles.rappelRow, i > 0 && styles.sep]}>
                <View style={styles.rappelText}>
                  <Text style={styles.rappelNom}>
                    {p.prenom} {p.nom}
                  </Text>
                  <Text style={styles.rappelHint}>Recevoir les rappels de prise ici</Text>
                </View>
                <Switch
                  value={actifs.includes(p.id)}
                  onValueChange={(v) => basculerRappels(p, v)}
                  trackColor={{ false: colors.border, true: colors.success }}
                  thumbColor="#FFFFFF"
                  accessibilityLabel={`Recevoir les rappels de ${p.prenom} ${p.nom}`}
                />
              </View>
            ))}
          </View>
        </>
      )}

      <Pressable
        style={styles.addBtn}
        onPress={() => router.push('/profil-ajouter-personne' as Href)}
        accessibilityRole="button">
        <Ionicons name="person-add-outline" size={18} color={colors.white} />
        <Text style={styles.addBtnText}>Ajouter une personne à suivre</Text>
      </Pressable>

      <Pressable
        style={styles.settings}
        onPress={() => router.push('/profil-confidentialite' as Href)}
        accessibilityRole="button">
        <View style={styles.settingsIcon}>
          <Ionicons name="person-outline" size={18} color={colors.brand} />
        </View>
        <Text style={styles.settingsText}>Paramètres du compte aidant</Text>
        <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.screenBackground },
  content: { padding: spacing.md, paddingBottom: 120 },
  search: {
    backgroundColor: colors.card,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    paddingVertical: 14,
    marginTop: spacing.md,
    fontSize: fontSize.sm,
    color: colors.text,
  },
  countRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: spacing.md,
    marginBottom: spacing.sm,
  },
  countLabel: {
    fontSize: fontSize.xs,
    fontWeight: '700',
    color: colors.textMuted,
    letterSpacing: 0.5,
  },
  center: { paddingVertical: spacing.lg, alignItems: 'center' },
  card: { backgroundColor: colors.card, borderRadius: radius.md, overflow: 'hidden' },
  sep: { borderTopWidth: 1, borderTopColor: colors.border },
  errorText: { padding: spacing.md, fontSize: fontSize.sm, color: '#DC2626' },
  emptyText: { padding: spacing.md, fontSize: fontSize.sm, color: colors.textMuted },
  rappelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
  },
  rappelText: { flex: 1, gap: 2 },
  rappelNom: { fontSize: fontSize.sm, fontWeight: '700', color: colors.text },
  rappelHint: { fontSize: fontSize.xs, color: colors.textMuted },
  addBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 50,
    borderRadius: radius.md,
    backgroundColor: colors.brand,
    marginTop: spacing.md,
  },
  addBtnText: { color: colors.white, fontSize: fontSize.sm, fontWeight: '700' },
  settings: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm + 4,
    backgroundColor: colors.card,
    borderRadius: radius.md,
    padding: spacing.md,
    marginTop: spacing.md,
  },
  settingsIcon: {
    width: 36,
    height: 36,
    borderRadius: radius.sm + 2,
    backgroundColor: colors.tintBlue,
    alignItems: 'center',
    justifyContent: 'center',
  },
  settingsText: { flex: 1, fontSize: fontSize.sm, fontWeight: '700', color: colors.text },
});