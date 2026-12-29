import {useCallback, useState } from 'react';
import { Alert, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import type { Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { changerSeuil, getAidants, retirerAidant, type Aidant } from '@/utils/compte';
import { colors, spacing } from '@/theme';
import { alerterErreur } from '@/utils/erreurs';
import MessageAidant from '../components/MessageAidant';
import { SubPageHeader } from '../../../components/SubPageHeader';
import { Stepper } from '../../../components/Stepper';

const GREEN = '#1F7A4D';

const RECEIVES: { ok: boolean; text: string }[] = [
  { ok: true, text: 'Une alerte quand vous oubliez plusieurs prises' },
  { ok: true, text: 'Par e-mail, où qu\u2019elle soit' },
  { ok: false, text: 'Aucun accès à vos médicaments ni à votre compte' },
];

function getInitials(name: string) {
  return (
    name
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join('') || '?'
  );
}

export default function CaregiverScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
const [aidants, setAidants] = useState<Aidant[]>([]);
const [threshold, setThreshold] = useState(3);

const charger = useCallback(async () => {
  try {
    const data = await getAidants();
    setAidants(data.aidants);
    setThreshold(data.seuil);
  } catch (e) {
    alerterErreur(e);
  }
}, []);

useFocusEffect(useCallback(() => { charger(); }, [charger]));

const onThreshold = async (v: number) => {
  setThreshold(v);
  try {
    await changerSeuil(v);
  } catch (e) {
    alerterErreur(e);
    charger();
  }
};

const onRemove = (a: Aidant) => {
  const supprimer = async () => {
    try {
      await retirerAidant(a.id);
      await charger();
    } catch (e) {
      alerterErreur(e);
    }
  };
  const message = `${a.prenom} ne recevra plus vos alertes.`;
  if (Platform.OS === 'web') {
    if (window.confirm(message)) supprimer();
    return;
  }
  Alert.alert('Retirer cet aidant', message, [
    { text: 'Annuler', style: 'cancel' },
    { text: 'Retirer', style: 'destructive', onPress: supprimer },
  ]);
};


  return (
    <ScrollView
    keyboardShouldPersistTaps="handled"
      style={styles.root}
      contentContainerStyle={[
        styles.content,
        { paddingTop: insets.top + spacing.md, paddingBottom: insets.bottom + spacing.lg },
      ]}
      showsVerticalScrollIndicator={false}>
      <SubPageHeader title="Mon aidante" />

      {/* Carte aidante */}
      {aidants.length === 0 ? <Text style={styles.heroSub}>Aucun aidant pour le moment.</Text> : null}
{aidants.map((a) => (
  <View key={a.id} style={{ gap: spacing.sm }}>
    <View style={styles.heroCard}>
      <View style={styles.avatar}>
        <Text style={styles.avatarText}>{getInitials(a.prenom)}</Text>
      </View>
      <View style={styles.heroText}>
        <Text style={styles.heroName}>{a.prenom}</Text>
        <Text style={styles.heroSub}>
          {a.canal === 'EMAIL' ? 'E-mail' : 'WhatsApp'}{a.relation ? ` · ${a.relation}` : ''}
        </Text>
        <View style={styles.badge}>
          <Text style={styles.badgeText}>
            {a.statut === 'ACCEPTE' ? 'Invitation acceptée' : a.statut === 'REFUSE' ? 'Invitation refusée' : 'En attente'}
          </Text>
        </View>
      </View>
    </View>
    <Pressable style={styles.removeBtn} onPress={() => onRemove(a)} accessibilityRole="button">
      <Text style={styles.removeText}>Retirer {a.prenom}</Text>
    </Pressable>
  </View>
))}



      {/* Ce qu'elle reçoit */}
      <Text style={styles.sectionTitle}>CE QU’ELLE REÇOIT</Text>
      <View style={styles.card}>
        {RECEIVES.map((item, i) => (
          <View
            key={item.text}
            style={[styles.receiveRow, i < RECEIVES.length - 1 && styles.rowBorder]}>
            <Ionicons
              name={item.ok ? 'checkmark' : 'close'}
              size={18}
              color={item.ok ? GREEN : '#D92D20'}
            />
            <Text style={styles.receiveText}>{item.text}</Text>
          </View>
        ))}
      </View>

      {/* Seuil d'alerte */}
      <View style={[styles.card, styles.thresholdRow]}>
        <View style={styles.thresholdText}>
          <Text style={styles.thresholdTitle}>Prévenir après</Text>
          <Text style={styles.thresholdSub}>Oublis consécutifs avant l’alerte</Text>
        </View>
        <Stepper value={threshold} min={1} max={10} onChange={onThreshold} />
      </View>
      {/* Message à l'aidant : gardé sur le téléphone s'il n'y a pas de connexion */}
      <Text style={styles.sectionTitle}>LUI ÉCRIRE</Text>
      <MessageAidant />

      {/* Actions en bas d'écran */}
      <View style={styles.spacer} />

      <Pressable
        style={({ pressed }) => [styles.inviteBtn, pressed && { opacity: 0.85 }]}
        onPress={() => router.push('/profil-inviter-aidant' as Href)}
        accessibilityRole="button">
        <Ionicons name="mail-outline" size={16} color={colors.logoBlue} />
        <Text style={styles.inviteText}>Inviter une autre aidante par e-mail</Text>
      </Pressable> 
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  content: { flexGrow: 1, paddingHorizontal: spacing.md, gap: spacing.sm },

  heroCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    backgroundColor: '#DFF3EA',
    borderRadius: 20,
    padding: spacing.md,
    marginTop: spacing.sm,
  },
  avatar: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontSize: 18, fontWeight: '700', color: GREEN },
  heroText: { flex: 1, gap: 2 },
  heroName: { fontSize: 16, fontWeight: '700', color: '#0F172A' },
  heroSub: { fontSize: 12, color: '#475569' },
  badge: {
    alignSelf: 'flex-start',
    marginTop: 6,
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  badgeText: { fontSize: 11, fontWeight: '700', color: GREEN },

  sectionTitle: {
    marginTop: spacing.md,
    marginLeft: 4,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
    color: colors.logoBlue,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    overflow: 'hidden',
    shadowColor: '#0F172A',
    shadowOpacity: 0.06,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 3 },
    elevation: 3,
  },
  receiveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 14,
  },
  rowBorder: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#E2E8F0' },
  receiveText: { flex: 1, fontSize: 13, lineHeight: 18, color: '#0F172A' },

  thresholdRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: spacing.md,
    marginTop: spacing.sm,
  },
  thresholdText: { flex: 1 },
  thresholdTitle: { fontSize: 15, fontWeight: '700', color: '#0F172A' },
  thresholdSub: { fontSize: 11, color: '#64748B', marginTop: 2 },

  spacer: { flex: 1, minHeight: spacing.lg },

  inviteBtn: {
    height: 52,
    borderRadius: 14,
    backgroundColor: '#D3E9F8',
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inviteText: { color: colors.logoBlue, fontSize: 14, fontWeight: '700' },
  removeBtn: {
    height: 52,
    borderRadius: 14,
    backgroundColor: '#FBE1E1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  removeText: { color: '#B42318', fontSize: 14, fontWeight: '700' },
});