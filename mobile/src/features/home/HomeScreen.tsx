import { Ionicons } from '@expo/vector-icons';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Circle } from 'react-native-svg';
import { Card, GradientBox } from '../../components';
import { colors, fontSize, radius, spacing } from '../../theme';
import { useRouter, useFocusEffect } from 'expo-router';
import { useState, useCallback, useEffect } from 'react';
import { BandeauSync } from '@/components/BandeauSync';
import {
  getMode,
  getMyProfile,
  getSelectedPatient,
  type Mode,
  type RendezVousApi,
  type SelectedPatient,
} from '../../utils/api';
import { avecRepli, lireHistoriqueLocal, listerRendezVousAvecRepli } from '@/db/sync';
import { historiquePrises } from '../../utils/prises';
import type { HistoriquePrises } from '../../utils/prises';
import { formatShortDate, formatTime } from '../../utils/datetime';
import { NotifBell } from '../../components/NotifBell';

import { BadgeEtat, BoutonsPrise } from '../../components/DoseActions';
import { DoseSheet, formatQuand } from '../../components/DoseSheet';
import type { DoseSheetType } from '../../components/DoseSheet';
import { useDoses } from '../../utils/useRappels';
import { planifierRdvRappels } from '../../utils/rappels';
import type { Dose, DoseEtat } from '../../utils/rappels';



// ---- Données de démo (à remplacer par la vraie source plus tard) ----




type Period = 'week' | 'month';

// Périodes de la carte « Mon observance » : le serveur calcule le bilan sur ces N derniers jours
const PERIODES: Record<Period, { label: string; jours: number }> = {
  week: { label: '7 derniers jours', jours: 7 },
  month: { label: '30 derniers jours', jours: 30 },
};

const MAX_RDV_ACCUEIL = 3;

// ---- Petits composants internes ----
function Donut({ value }: { value: number }) {
  const size = 84;
  const stroke = 9;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <View style={styles.donut}>
      <Svg width={size} height={size} style={{ transform: [{ rotate: '-90deg' }] }}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={colors.tintGreen} strokeWidth={stroke} fill="none" />
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={colors.success}
          strokeWidth={stroke}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={`${(c * value) / 100} ${c}`}
        />
      </Svg>
      <Text style={styles.donutText}>{value}%</Text>
    </View>
  );
}

function SectionHeader({
  title,
  action,
  onPress,
}: {
  title: string;
  action: string;
  onPress?: () => void;
}) {
  return (
    <View style={styles.sectionRow}>
      <Text style={styles.sectionTitle}>{title}</Text>
      <Pressable hitSlop={8} onPress={onPress}>
        <Text style={styles.sectionAction}>{action}</Text>
      </Pressable>
    </View>
  );
}



const PALETTE = [
  { bg: colors.tintBlue, fg: colors.brand },
  { bg: '#FEF3C7', fg: colors.warning },
  { bg: '#EDE9FE', fg: '#7C3AED' },
];

function MedItem({
  dose,
  index,
  isNext,
  onPris,
  onReporter,
}: {
  dose: DoseEtat;
  index: number;
  isNext: boolean;
  onPris: () => void;
  onReporter: () => void;
}) {
  const p = PALETTE[index % PALETTE.length];
  const actionnable = dose.etat === 'EN_ATTENTE' || (dose.etat === 'A_VENIR' && isNext);
  return (
    <Card style={styles.medCard}>
      <View style={styles.medRow}>
        <View style={[styles.avatar, { backgroundColor: p.bg }]}>
          <Text style={[styles.avatarText, { color: p.fg }]}>{dose.nom.charAt(0).toUpperCase()}</Text>
        </View>
        <View style={styles.flex}>
          <View style={styles.medNameRow}>
            <Text style={styles.medName}>{dose.nom}</Text>
            <BadgeEtat etat={dose.etat} reporteJusqua={dose.reporteJusqua} />
          </View>
          <Text style={styles.medDose}>
            {[dose.dosage, `${dose.quantite} cp`].filter(Boolean).join(' · ')}
          </Text>
        </View>
        {dose.etat === 'PRIS' && dose.confirmeLe ? (
          // heure réelle de la confirmation ; l'heure prévue reste visible en petit si elle diffère
          <View style={styles.medTimeCol}>
            <Text style={[styles.medTime, { color: colors.success }]}>{formatTime(dose.confirmeLe)}</Text>
            {formatTime(dose.confirmeLe) !== dose.heure && (
              <Text style={styles.medTimePlanned}>{`prévue ${dose.heure}`}</Text>
            )}
          </View>
        ) : (
          <Text style={styles.medTime}>{dose.heure}</Text>
        )}
      </View>

      {actionnable && (
        <>
          <BoutonsPrise onPris={onPris} onReporter={onReporter} />
          {dose.etat === 'EN_ATTENTE' && dose.oubliA && (
            <View style={styles.reminder}>
              <Text style={styles.reminderText}>
                {`Sans réponse, elle sera marquée « oubliée » à ${formatTime(dose.oubliA)}.`}
              </Text>
            </View>
          )}
          {dose.etat === 'A_VENIR' && (
            <View style={styles.reminder}>
              <Text style={styles.reminderText}>Rappel prévu à {dose.heure}</Text>
            </View>
          )}
        </>
      )}
    </Card>
  );
}

// ---- Écran ----
export function HomeScreen() {
  const router = useRouter();
  const [suivi, setSuivi] = useState<SelectedPatient | null>(null);
  const [firstName, setFirstName] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>('patient');
  // « Vous suivez » seulement en espace aidant
  const suiviAffiche = mode === 'aidant' ? suivi : null;

  const { doses, nbEnAttente, agir } = useDoses();
const pris = doses.filter((d) => d.etat === 'PRIS').length;
const restantes = doses.filter((d) => d.etat !== 'PRIS' && d.etat !== 'OUBLIE').length;
const pctJour = doses.length ? Math.round((pris / doses.length) * 100) : 0;
const idxNext = doses.findIndex((d) => d.etat === 'A_VENIR');
const dateJour = new Date().toLocaleDateString('fr-FR', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
});

  const [rdvs, setRdvs] = useState<RendezVousApi[]>([]);

  // Feuille « Pris / Reporter » et message de confirmation
  const [sheet, setSheet] = useState<{ dose: DoseEtat; type: DoseSheetType } | null>(null);
  const [sheetOuverte, setSheetOuverte] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 3000);
    return () => clearTimeout(id);
  }, [toast]);

  const ouvrirSheet = (dose: DoseEtat, type: DoseSheetType) => {
    setSheet({ dose, type });
    setSheetOuverte(true);
  };


  // À chaque retour sur l'écran : patient suivi, prénom, prochains rdv
  useFocusEffect(
    useCallback(() => {
      let active = true;

      getMode().then((m) => {
        if (active) setMode(m);
      });

      getSelectedPatient().then((p) => {
        if (active) setSuivi(p);
      });

      getMyProfile()
        .then((p) => {
          if (active) setFirstName(p.prenom);
        })
        .catch(() => {
          // non connecté ou serveur injoignable : on garde « Bonjour » tout court
        });

    listerRendezVousAvecRepli()
  .then((r) => {
    planifierRdvRappels(r); // programme les notifications du téléphone
    if (!active) return;
    const maintenant = Date.now();
    const aVenir = r
      .filter((x) => new Date(x.dateRdv).getTime() >= maintenant)
      .sort((a, b) => new Date(a.dateRdv).getTime() - new Date(b.dateRdv).getTime());
    setRdvs(aVenir.slice(0, MAX_RDV_ACCUEIL));
  })
  .catch(() => {
    if (active) setRdvs([]);
  });
  

      return () => {
        active = false;
      };
    }, [])
  );

  const [period, setPeriod] = useState<Period>('week');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [histo, setHisto] = useState<HistoriquePrises | null>(null);

  // Bilan réel des prises (patient suivi) : se recharge au retour sur l'écran, au changement de période
  // et après chaque action sur une prise
  const chargerBilan = useCallback(async () => {
    if (!suivi) {
      setHisto(null);
      return;
    }
    try {
      const jours = PERIODES[period].jours;
      setHisto(
        await avecRepli(
          () => historiquePrises(suivi.id, jours),
          () => lireHistoriqueLocal(suivi.id, jours),
          ),
          );

    } catch {
      setHisto(null);
    }
  }, [suivi, period]);

  useFocusEffect(
    useCallback(() => {
      chargerBilan();
    }, [chargerBilan])
  );

  const validerPris = async (dose: Dose) => {
    await agir(dose, 'PRIS');
    setSheetOuverte(false);
    setToast(`✓ ${dose.nom} : prise enregistrée`);
    chargerBilan();
  };

  const validerReport = async (dose: Dose, jusqua: Date) => {
    await agir(dose, 'REPORTE', jusqua);
    setSheetOuverte(false);
    setToast(`⏰ ${dose.nom} : rappel reporté ${formatQuand(jusqua)}`);
    chargerBilan();
  };

  const rate = histo?.tauxObservance ?? 0;
  const nbPris = histo?.pris ?? 0;
  const nbOublie = histo?.oublie ?? 0;
  const nbReporte = histo?.reporte ?? 0;
  const nbPrevues = histo?.prevues ?? 0;
  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <BandeauSync />
        {/* En-tête */}
        <View style={styles.header}>
          <View>
            <Text style={styles.hello}>
              {suiviAffiche ? 'Vous suivez' : firstName ? `Bonjour ${firstName}` : 'Bonjour'}
            </Text>
            <Text style={styles.title}>
              {suiviAffiche ? `${suiviAffiche.prenom} ${suiviAffiche.nom}` : 'Votre journée'}
            </Text>
            {suiviAffiche && (
              <Pressable hitSlop={8} onPress={() => router.push('/patient-suivi')}>
                <Text style={styles.sectionAction}>Changer de patient ›</Text>
              </Pressable>
            )}
          </View>
          {/* unread garde le petit point rouge (enlève-le pour ne plus l'afficher). */}
          <NotifBell
  unread={nbEnAttente > 0}
  onPress={() => router.push('/boite-notifications' as never)}
/>
        </View>

        {/* Carte dégradée : prises à venir */}
        <GradientBox
          from={colors.brandStart}
          to={colors.brandEnd}
          radius={radius.lg}
          style={styles.hero}
        >
          <View style={styles.heroTop}>
            <View>
              <Text style={styles.heroDate}>{dateJour.charAt(0).toUpperCase() + dateJour.slice(1)}</Text>
              <Text style={styles.heroTitle}>
  {doses.length === 0
    ? 'Aucune prise aujourd\'hui'
    : restantes === 0
      ? 'Tout est fait 🎉'
      : `${restantes} prise${restantes > 1 ? 's' : ''} restante${restantes > 1 ? 's' : ''}`}
</Text>
            </View>
            <View style={styles.heroIcon}>
              <Ionicons name="calendar-outline" size={18} color={colors.white} />
            </View>
          </View>
          <View style={styles.track}>
            <View style={[styles.fill, { width: `${pctJour}%` }]} />
          </View>
          <View style={styles.heroBottom}>
            <Text style={styles.heroSmall}>{pris} sur {doses.length} prises</Text>
<Text style={styles.heroSmall}>{pctJour}%</Text>
          </View>
        </GradientBox>

        {/* Observance */}
        <Card style={styles.card}>
          <View style={styles.obsHeader}>
            <View style={styles.obsTitleRow}>
              <View style={styles.smallIcon}>
                <Ionicons name="stats-chart-outline" size={14} color={colors.brand} />
              </View>
              <Text style={styles.cardTitle}>Mon observance</Text>
            </View>
            <Pressable hitSlop={8} onPress={() => setPickerOpen((o) => !o)}>
              <Text style={styles.period}>{PERIODES[period].label} {pickerOpen ? '▴' : '▾'}</Text>
            </Pressable>
          </View>

          {pickerOpen && (
            <View style={styles.periodRow}>
              {(Object.keys(PERIODES) as Period[]).map((p) => (
                <Pressable
                  key={p}
                  onPress={() => { setPeriod(p); setPickerOpen(false); }}
                  style={[styles.periodChip, p === period && styles.periodChipActive]}
                >
                  <Text style={[styles.periodChipText, p === period && styles.periodChipTextActive]}>
                    {PERIODES[p].label}
                  </Text>
                </Pressable>
              ))}
            </View>
          )}

          <View style={styles.obsBody}>
            <View style={styles.donutCol}>
              <Donut value={rate} />
            </View>
            <View style={styles.flex}>
              <Text style={styles.legendText}>
                {histo === null
                  ? 'Bilan indisponible pour le moment'
                  : nbPrevues === 0
                    ? 'Aucune prise prévue sur cette période'
                    : `${nbPrevues} prise${nbPrevues > 1 ? 's' : ''} prévue${nbPrevues > 1 ? 's' : ''}`}
              </Text>
              <View style={styles.counters}>
                <Text style={[styles.counter, { color: colors.success }]}>
                  {nbPris} prise{nbPris > 1 ? 's' : ''}
                </Text>
                <Text style={[styles.counter, { color: colors.danger }]}>
                  {nbOublie} oubli{nbOublie > 1 ? 's' : ''}
                </Text>
                <Text style={[styles.counter, { color: colors.textSoft }]}>
                  {nbReporte} reportée{nbReporte > 1 ? 's' : ''}
                </Text>
              </View>
            </View>
          </View>
        </Card>

        {/* Prochains rendez-vous (3 max) */}
        <SectionHeader
          title="Prochains rendez-vous"
          action="Voir tout ›"
          onPress={() => router.push('/rdv-notes')}
        />
        {rdvs.length === 0 ? (
          <Card style={styles.card}>
            <Text style={styles.apptDoc}>Aucun rendez-vous à venir</Text>
          </Card>
        ) : (
          rdvs.map((r) => {
            const d = new Date(r.dateRdv);
            return (
              <Card key={r.id} style={styles.card}>
                <Pressable style={styles.apptRow} onPress={() => router.push('/rdv-notes')}>
                  <View style={styles.smallIcon}>
                    <Ionicons name="calendar-outline" size={16} color={colors.brand} />
                  </View>
                  <View style={styles.flex}>
                    <Text style={styles.apptDate}>
                      {formatShortDate(d)} · {formatTime(d)}
                    </Text>
                  

                    <Text style={styles.apptDoc}>
                      {[r.medecin, r.specialite].filter(Boolean).join(' · ') || 'Médecin non précisé'}
                    </Text>
                  </View>
                  <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
                </Pressable>
              </Card>
            );
          })
        )}

        {/* Prises du jour */}
        <SectionHeader
  title="Prises du jour"
  action="Voir l'historique"
  onPress={() => router.push('/suivi')}
/>
        <View style={styles.medList}>
  {doses.length === 0 && <Text style={styles.medDose}>Aucune prise prévue aujourd&apos;hui.</Text>}
  {doses.map((d, i) => (
    <MedItem
      key={d.key}
      dose={d}
      index={i}
      isNext={i === idxNext}
      onPris={() => ouvrirSheet(d, 'PRIS')}
      onReporter={() => ouvrirSheet(d, 'REPORTE')}
    />
  ))}
</View>
      </ScrollView>

      {toast && (
        <View style={styles.toast} pointerEvents="none">
          <Text style={styles.toastText}>{toast}</Text>
        </View>
      )}

      <DoseSheet
        visible={sheetOuverte}
        type={sheet?.type ?? 'PRIS'}
        dose={sheet?.dose ?? null}
        onClose={() => setSheetOuverte(false)}
        onConfirmPris={validerPris}
        onConfirmReport={validerReport}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.authBackground },
  flex: { flex: 1 },
  content: { padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xl },

  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  hello: { fontSize: fontSize.sm, color: colors.textSoft },
  title: { fontSize: fontSize.xl, fontWeight: '800', color: colors.text },
  bell: {
    width: 40, height: 40, borderRadius: radius.pill, backgroundColor: colors.card,
    alignItems: 'center', justifyContent: 'center',
  },
  bellDot: {
    position: 'absolute', top: 9, right: 10, width: 8, height: 8,
    borderRadius: 4, backgroundColor: colors.danger,
  },

  hero: { borderRadius: radius.lg, padding: spacing.md, gap: spacing.sm },
  heroTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  heroDate: { fontSize: 12, color: 'rgba(255,255,255,0.85)' },
  heroTitle: { fontSize: fontSize.lg, fontWeight: '800', color: colors.white, marginTop: 2 },
  heroIcon: {
    width: 32, height: 32, borderRadius: radius.sm, backgroundColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center', justifyContent: 'center',
  },
  track: { height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.3)', overflow: 'hidden' },
  fill: { height: 6, borderRadius: 3, backgroundColor: colors.white },
  heroBottom: { flexDirection: 'row', justifyContent: 'space-between' },
  heroSmall: { fontSize: 11, color: 'rgba(255,255,255,0.9)' },

  card: { padding: spacing.md, borderRadius: radius.md },
  cardTitle: { fontSize: fontSize.md, fontWeight: '700', color: colors.text },
  smallIcon: {
    width: 28, height: 28, borderRadius: radius.sm, backgroundColor: colors.tintBlue,
    alignItems: 'center', justifyContent: 'center',
  },

  obsHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  obsTitleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  period: { fontSize: 12, color: colors.brand, fontWeight: '600' },
  obsBody: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginTop: spacing.md },
  donutCol: { alignItems: 'center', gap: 4 },
  donut: { width: 84, height: 84, alignItems: 'center', justifyContent: 'center' },
  donutText: { position: 'absolute', fontSize: fontSize.lg, fontWeight: '800', color: colors.text },
  donutCaption: { fontSize: 11, fontWeight: '600', color: colors.success },
  streak: { flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: 110 },
  streakText: { fontSize: 11, fontWeight: '600', color: colors.success, textAlign: 'center' },
  periodRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm },
  periodChip: {
    paddingHorizontal: spacing.md, paddingVertical: 6,
    borderRadius: radius.pill, backgroundColor: colors.tintBlue,
  },
  periodChipActive: { backgroundColor: colors.brand },
  periodChipText: { fontSize: 12, fontWeight: '600', color: colors.brand },
  periodChipTextActive: { color: colors.white },
  counters: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.sm },
  counter: { fontSize: 11, fontWeight: '700' },
  legend: { flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: spacing.sm, flexWrap: 'wrap' },
  legendDot: { width: 8, height: 8, borderRadius: 4 },
  legendText: { fontSize: 10, color: colors.textSoft, marginRight: spacing.sm },

  sectionRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: spacing.sm },
  sectionTitle: { fontSize: fontSize.md, fontWeight: '700', color: colors.text },
  sectionAction: { fontSize: 12, color: colors.brand, fontWeight: '600' },

  apptRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  apptDate: { fontSize: fontSize.sm, fontWeight: '700', color: colors.text },
  apptDoc: { fontSize: 12, color: colors.textSoft, marginTop: 2 },

  medList: { gap: spacing.sm },
  medCard: { padding: spacing.md, borderRadius: radius.md, gap: spacing.sm },
  medRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  avatar: { width: 40, height: 40, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: fontSize.md, fontWeight: '800' },
  medNameRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  medName: { fontSize: fontSize.md, fontWeight: '700', color: colors.text },
  medDose: { fontSize: 12, color: colors.textSoft, marginTop: 2 },
  medTimeCol: { alignItems: 'flex-end' },
  medTimePlanned: { fontSize: 10, color: colors.textMuted, marginTop: 1 },
  medTime: { fontSize: fontSize.md, fontWeight: '800', color: colors.text },
  badge: { backgroundColor: colors.tintGreen, borderRadius: radius.pill, paddingHorizontal: 8, paddingVertical: 2 },
  badgeText: { fontSize: 10, fontWeight: '700', color: colors.success },

  actionsRow: { flexDirection: 'row', gap: spacing.sm },
  action: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: 4, paddingVertical: spacing.sm, borderRadius: radius.sm,
  },
  actionOk: { backgroundColor: colors.tintGreen },
  actionNeutral: { backgroundColor: colors.tintBlue },
  actionText: { fontSize: 12, fontWeight: '600' },
  toast: {
    position: 'absolute', left: spacing.lg, right: spacing.lg, bottom: spacing.lg,
    backgroundColor: colors.text, borderRadius: radius.md, paddingVertical: spacing.sm + 2, paddingHorizontal: spacing.md,
  },
  toastText: { color: colors.white, fontSize: 13, fontWeight: '600', textAlign: 'center' },
  reminder: { backgroundColor: colors.tintBlue, borderRadius: radius.sm, padding: spacing.sm },
  reminderText: { fontSize: 11, color: colors.brand, fontWeight: '500' },
});