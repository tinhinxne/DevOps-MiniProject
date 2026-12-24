import { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors, spacing } from '@/theme';
import { formatDate } from '@/utils/datetime';
import { ApiError, getSelectedPatient } from '@/utils/api';
import { rapportAvecRepli } from '@/db/rapportCache';
import { messageErreurExport, partagerUri } from '@/utils/partage';
import { chargerRapport, type RapportMedical } from '@/utils/rapport';
import {
  detailTraitement,
  formaterGenere,
  formaterPeriode,
  formaterTaux,
  nomComplet,
  plur,
  rapportHtml,
} from '../reportUtils';

const TEAL = '#0E9F8E';
const BLUE = '#0B8DC4';
const ORANGE = '#D9772B';
const AMBER = '#A8731A';

function Stat({ value, label, color }: { value: string; label: string; color: string }) {
  return (
    <View style={styles.stat}>
      <Text style={[styles.statValue, { color }]}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

function SectionTitle({ children }: { children: string }) {
  return <Text style={styles.sectionTitle}>{children}</Text>;
}

export default function ReportPreviewScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();

  // Mode aidant : personId est fourni. Mode patient : il est absent (mon propre rapport).
  const { personId } = useLocalSearchParams<{ personId?: string }>();

  const [rapport, setRapport] = useState<RapportMedical | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
            const cle = personId ?? (await getSelectedPatient())?.id ?? 'moi';
      setRapport(await rapportAvecRepli(cle, () => chargerRapport(personId)));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Chargement impossible.');
    } finally {
      setLoading(false);
    }
  }, [personId]);

  // Recharge à chaque retour sur l'écran
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  // PDF du rapport (expo-print) puis menu de partage du téléphone (expo-sharing)
  const onExport = async () => {
    if (!rapport || exporting) return;
    setExporting(true);
    try {
      const Print = await import('expo-print');
      const { uri } = await Print.printToFileAsync({ html: rapportHtml(rapport) });
      await partagerUri(uri, 'application/pdf', 'com.adobe.pdf');
    } catch (e) {
      Alert.alert('Export impossible', messageErreurExport(e));
    } finally {
      setExporting(false);
    }
  };

  return (
    <View style={styles.root}>
      {/* En-tête */}
      <View style={[styles.header, { paddingTop: insets.top + spacing.sm }]}>
        <Pressable
          onPress={() => router.back()}
          style={styles.back}
          accessibilityRole="button"
          accessibilityLabel="Retour"
          hitSlop={8}>
          <Ionicons name="chevron-back" size={24} color="#0F172A" />
        </Pressable>
        <Text style={styles.headerTitle}>
          {rapport && personId ? `Rapport · ${nomComplet(rapport.patient)}` : 'Aperçu du rapport'}
        </Text>
        <View style={styles.back} />
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={BLUE} />
        </View>
      ) : error || !rapport ? (
        <View style={styles.center}>
          <Text style={styles.errorText}>{error ?? 'Rapport indisponible.'}</Text>
          <Pressable style={styles.retryBtn} onPress={load} accessibilityRole="button">
            <Text style={styles.retryText}>Réessayer</Text>
          </Pressable>
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 110 }]}
          showsVerticalScrollIndicator={false}>
          {/* Feuille du rapport */}
          <View style={styles.paper}>
            {/* Titre */}
            <View style={styles.titleRow}>
              <View style={styles.titleText}>
                <View style={styles.titleLine}>
                  <Text style={styles.brand}>1 sur 1</Text>
                  <Text style={styles.brandSub}> Ma santé</Text>
                </View>
                <Text style={styles.madeBy}>Réalisé par Mon1sur1</Text>
                <View style={styles.meta}>
                  <Text style={styles.metaText}>
                    <Text style={styles.metaBold}>Patient : </Text>
                    {nomComplet(rapport.patient)}
                  </Text>
                  {rapport.patient.dateNaissance ? (
                    <Text style={styles.metaText}>
                      <Text style={styles.metaBold}>Date de naissance : </Text>
                      {formatDate(new Date(rapport.patient.dateNaissance))}
                    </Text>
                  ) : null}
                  {rapport.patient.allergies ? (
                    <Text style={styles.metaText}>
                      <Text style={styles.metaBold}>Allergies : </Text>
                      {rapport.patient.allergies}
                    </Text>
                  ) : null}
                  {rapport.patient.maladiesChroniques ? (
                    <Text style={styles.metaText}>
                      <Text style={styles.metaBold}>Maladies chroniques : </Text>
                      {rapport.patient.maladiesChroniques}
                    </Text>
                  ) : null}
                  {rapport.medecins.length > 0 ? (
                    <Text style={styles.metaText}>
                      <Text style={styles.metaBold}>{plur(rapport.medecins.length, 'Médecin')} : </Text>
                      {rapport.medecins
                        .map((m) => (m.specialite ? `${m.nom} (${m.specialite})` : m.nom))
                        .join(', ')}
                    </Text>
                  ) : null}
                  <Text style={styles.metaText}>
                    <Text style={styles.metaBold}>Période du rapport : </Text>
                    {formaterPeriode(rapport)}
                  </Text>
                  <Text style={styles.metaText}>
                    <Text style={styles.metaBold}>Généré le : </Text>
                    {formaterGenere(rapport)}
                  </Text>
                </View>
              </View>
              <View style={styles.logo}>
                <Ionicons name="medical" size={26} color="#FFFFFF" />
              </View>
            </View>

            <View style={styles.divider} />

            <Text style={styles.disclaimer}>
              Ce rapport est généré à partir des prises enregistrées dans l’application. Il présente
              une synthèse de l’observance et ne remplace pas l’avis d’un professionnel de santé.
            </Text>

            {/* Synthèse */}
            <SectionTitle>Synthèse de l’observance</SectionTitle>
            <View style={styles.statsRow}>
              <Stat value={formaterTaux(rapport.stats.tauxObservance)} label="Observance" color={TEAL} />
              <Stat value={`${rapport.stats.pris}`} label="Bien prises" color={BLUE} />
              <Stat value={`${rapport.stats.oublis}`} label="Oubliées" color={ORANGE} />
              <Stat value={`${rapport.stats.reportes}`} label="Reportées" color={AMBER} />
            </View>
            <View style={styles.note}>
              <Text style={styles.noteText}>{rapport.resume}</Text>
            </View>

            {/* Détail des traitements */}
            <SectionTitle>Détail des traitements</SectionTitle>
            <View style={styles.treatments}>
              {rapport.traitements.length === 0 ? (
                <Text style={styles.emptyText}>
                  Aucun traitement avec des prises prévues sur la période.
                </Text>
              ) : (
                rapport.traitements.map((t) => (
                  <View key={t.id} style={styles.treatment}>
                    <Text style={styles.treatmentName}>
                      {t.nom}
                      {t.dosage ? ` ${t.dosage}` : ''}
                    </Text>
                    <Text style={styles.treatmentDetail}>{detailTraitement(t)}</Text>
                    <View style={styles.barRow}>
                      <View style={styles.track}>
                        <View style={[styles.fill, { width: `${t.tauxObservance ?? 0}%` }]} />
                      </View>
                      <Text style={styles.rate}>{formaterTaux(t.tauxObservance)}</Text>
                    </View>
                  </View>
                ))
              )}
            </View>

            {/* Évolution */}
            {rapport.semaines.length > 0 ? (
              <>
                <SectionTitle>
                  {`Évolution sur les ${rapport.semaines.length} ${plur(
                    rapport.semaines.length,
                    'dernière semaine',
                    'dernières semaines',
                  )}`}
                </SectionTitle>
                <View style={styles.weeksRow}>
                  {rapport.semaines.map((w, i) => (
                    <View key={w.debut} style={styles.weekCard}>
                      <View style={styles.weekChartArea}>
                        <View style={[styles.weekBar, { height: `${w.tauxObservance ?? 0}%` }]} />
                      </View>
                      <View style={styles.weekFooter}>
                        <Text style={styles.weekLabel}>{`Semaine ${i + 1}`}</Text>
                        <Text style={styles.weekRate}>{formaterTaux(w.tauxObservance)}</Text>
                      </View>
                    </View>
                  ))}
                </View>
              </>
            ) : null}

            <View style={styles.divider} />

            {/* Points d'attention */}
            <SectionTitle>Points d’attention pour le médecin</SectionTitle>
            <View style={styles.alerts}>
              {rapport.pointsAttention.length === 0 ? (
                <Text style={styles.emptyText}>Aucun point d’attention sur la période.</Text>
              ) : (
                rapport.pointsAttention.map((a) => (
                  <View key={a} style={styles.alertRow}>
                    <Text style={styles.bullet}>•</Text>
                    <Text style={styles.alertText}>{a}</Text>
                  </View>
                ))
              )}
            </View>

            {/* Pied de page */}
            <View style={styles.paperFooter}>
              <Text style={styles.footerText}>Document confidentiel – Données déclarées par le patient</Text>
              <Text style={styles.footerBrand}>mon1sur1.app</Text>
            </View>
          </View>
        </ScrollView>
      )}

      {/* Bouton Exporter */}
      <View style={[styles.exportHolder, { paddingBottom: insets.bottom + spacing.sm }]}>
        <Pressable
          style={({ pressed }) => [
            styles.exportBtn,
            (pressed || !rapport || exporting) && { opacity: 0.6 },
          ]}
          onPress={onExport}
          disabled={!rapport || exporting}
          accessibilityRole="button">
          {exporting ? (
            <ActivityIndicator color="#FFFFFF" />
          ) : (
            <Ionicons name="document-text-outline" size={20} color="#FFFFFF" />
          )}
          <Text style={styles.exportText}>{exporting ? 'Création du PDF…' : 'Exporter'}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },

  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md, padding: spacing.lg },
  errorText: { fontSize: 14, color: '#B42318', textAlign: 'center' },
  retryBtn: { paddingHorizontal: 18, paddingVertical: 10, borderRadius: 12, backgroundColor: BLUE },
  retryText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },
  emptyText: { fontSize: 12, color: '#64748B' },

  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.sm,
    backgroundColor: '#FFFFFF',
  },
  back: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { fontSize: 18, fontWeight: '700', color: '#0F172A' },

  content: { padding: spacing.md },
  paper: {
    backgroundColor: '#FFFFFF',
    borderRadius: 6,
    padding: 18,
    shadowColor: '#0F172A',
    shadowOpacity: 0.12,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
    elevation: 4,
  },

  titleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  titleText: { flex: 1 },
  titleLine: { flexDirection: 'row', alignItems: 'baseline' },
  brand: { fontSize: 18, fontWeight: '800', color: '#0F172A' },
  brandSub: { fontSize: 18, fontWeight: '800', color: BLUE },
  madeBy: { fontSize: 8, color: BLUE, marginTop: 2 },
  meta: { marginTop: 12, gap: 4 },
  metaText: { fontSize: 9, color: '#334155' },
  metaBold: { fontWeight: '700', color: '#0F172A' },
  logo: {
    width: 46,
    height: 46,
    borderRadius: 12,
    backgroundColor: BLUE,
    alignItems: 'center',
    justifyContent: 'center',
  },

  divider: { height: StyleSheet.hairlineWidth, backgroundColor: '#CBD5E1', marginVertical: 14 },
  disclaimer: { fontSize: 8, lineHeight: 12, color: '#64748B' },

  sectionTitle: { fontSize: 13, fontWeight: '800', color: '#0F172A', marginTop: 18, marginBottom: 10 },

  statsRow: { flexDirection: 'row', gap: 8 },
  stat: {
    flex: 1,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 8,
    paddingVertical: 10,
    paddingHorizontal: 8,
  },
  statValue: { fontSize: 18, fontWeight: '800' },
  statLabel: { fontSize: 7, color: '#64748B', marginTop: 4 },

  note: { marginTop: 10, backgroundColor: '#E3F4EC', borderRadius: 6, padding: 10 },
  noteText: { fontSize: 8, color: '#1F7A4D' },

  treatments: { gap: 14 },
  treatment: { gap: 2 },
  treatmentName: { fontSize: 9, fontWeight: '700', color: '#0F172A' },
  treatmentDetail: { fontSize: 7, color: '#64748B' },
  barRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
  track: { flex: 1, height: 6, borderRadius: 3, backgroundColor: '#E2E8F0', overflow: 'hidden' },
  fill: { height: 6, borderRadius: 3, backgroundColor: TEAL },
  rate: { fontSize: 9, fontWeight: '800', color: TEAL, minWidth: 28, textAlign: 'right' },

  weeksRow: { flexDirection: 'row', gap: 8 },
  weekCard: { flex: 1, backgroundColor: '#F1F5F9', borderRadius: 6, padding: 6 },
  weekChartArea: { height: 40, justifyContent: 'flex-end' },
  weekBar: { width: '100%', borderRadius: 4, backgroundColor: '#8ED8C0' },
  weekFooter: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 },
  weekLabel: { fontSize: 6, color: '#64748B' },
  weekRate: { fontSize: 6, fontWeight: '700', color: '#0F172A' },

  alerts: { gap: 6 },
  alertRow: { flexDirection: 'row', gap: 6 },
  bullet: { fontSize: 8, color: '#475569' },
  alertText: { flex: 1, fontSize: 8, lineHeight: 12, color: '#475569' },

  paperFooter: {
    marginTop: 18,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#CBD5E1',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  footerText: { fontSize: 6, color: '#94A3B8' },
  footerBrand: { fontSize: 6, fontWeight: '700', color: BLUE },

  exportHolder: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
  },
  exportBtn: {
    height: 54,
    borderRadius: 27,
    backgroundColor: colors.logoBlue,
    flexDirection: 'row',
    gap: 10,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: colors.logoBlue,
    shadowOpacity: 0.35,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 8,
  },
  exportText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
});