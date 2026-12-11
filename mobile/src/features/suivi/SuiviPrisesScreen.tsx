import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors, fontSize, radius, spacing } from '../../theme';
import { DayStrip } from './DayStrip';
import { HistoriquePrises } from './HistoriquePrises';
import { PriseItem } from './PriseItem';
import type { PriseStatus } from './PriseItem';
import { useSuiviPrises } from '../../utils/useSuiviPrises';
import type { DoseSuivi } from '../../utils/useSuiviPrises';
import { Button, Card, NotifBell, SegmentedTabs } from '../../components';
import { hhmm } from '../../utils/rappels';

const periodeDe = (heure: string) => {
  const h = Number(heure.slice(0, 2));
  if (h < 5) return 'Nuit';
  if (h < 11) return 'Matin';
  if (h < 14) return 'Midi';
  if (h < 18) return 'Après-midi';
  return 'Soir';
};

const libelleDose = (d: DoseSuivi) =>
  `${d.dosage ? `${d.dosage} · ` : ''}${d.quantite} dose${d.quantite > 1 ? 's' : ''}`;

const libelleRetard = (minutes: number) =>
  minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} min`;

const memeJour = (a: Date, b: Date) => a.toDateString() === b.toDateString();

export function SuiviPrisesScreen() {
  const router = useRouter();
  const [date, setDate] = useState(new Date());

  const [onglet, setOnglet] = useState<'jour' | 'historique'>('jour');

  const {
    mode,
    patient,
    doses,
    derniereConfirmation,
    nbEnAttente,
    delaiReport,
    now,
    message,
    enCours,
    agirSurDose,
  } = useSuiviPrises(date);

  const aidant = mode === 'aidant';
  const patientName = patient?.prenom || 'votre proche';

  const dateLabel = date.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  const titreJour = memeJour(date, now) ? `Aujourd'hui · ${dateLabel}` : dateLabel;
  const nbPris = doses.filter((d) => d.etat === 'PRIS').length;

  const derniereTexte = derniereConfirmation
    ? `Dernière confirmation ${
        memeJour(derniereConfirmation, now)
          ? ''
          : `le ${derniereConfirmation.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })} `
      }à ${hhmm(derniereConfirmation)}`
    : 'Aucune confirmation pour le moment';

  // Aspect de la prise dans la frise, selon son état et selon qui regarde
  const apparence = (d: DoseSuivi): { status: PriseStatus; texte?: string } => {
    switch (d.etat) {
      case 'PRIS': {
        const heure = d.confirmeLe ? ` à ${hhmm(d.confirmeLe)}` : '';
        return { status: 'taken', texte: `${aidant ? 'Confirmé' : 'Pris'}${heure}` };
      }
      case 'OUBLIE':
        return { status: 'late', texte: 'Oubliée' };
      case 'REPORTE':
        return {
          status: 'upcoming',
          texte: d.reporteJusqua ? `Reportée · rappel à ${hhmm(d.reporteJusqua)}` : 'Reportée',
        };
      case 'EN_ATTENTE': {
        if (!aidant) return { status: 'due' };
        const retard = Math.max(0, Math.floor((now.getTime() - d.date.getTime()) / 60000));
        return { status: 'late', texte: `Pas encore confirmée · ${libelleRetard(retard)} de retard` };
      }
      default:
        return { status: 'upcoming', texte: 'À venir' };
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {/* Header */}
        <View style={styles.header}>
          <View style={{ flex: 1 }}>
            <Text style={styles.title}>Suivi des prises</Text>
            {aidant ? <Text style={styles.subtitle}>Vous accompagnez {patientName}</Text> : null}
          </View>
          <NotifBell
            unread={nbEnAttente > 0}
            onPress={() => router.push('/boite-notifications' as never)}
          />
        </View>

        {/* Bandeau patient accompagné (mode aidant) */}
        {aidant ? (
          <Card style={styles.banner}>
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>{patientName.slice(0, 2).toUpperCase()}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.bannerName}>{patientName}</Text>
              <Text style={styles.bannerSub}>{derniereTexte}</Text>
            </View>
            <Pressable hitSlop={8}>
              <Ionicons name="call-outline" size={20} color={colors.brand} />
            </Pressable>
          </Card>
        ) : null}
         <SegmentedTabs
          options={[
            { value: 'jour', label: 'Jour' },
            { value: 'historique', label: 'Historique' },
          ]}
          value={onglet}
          onChange={setOnglet}
        />

        {onglet === 'historique' ? (
          <HistoriquePrises
            patientId={patient?.id}
            onChoisirJour={(d) => {
              setDate(d);
              setOnglet('jour');
            }}
          />
        ) : (
          <>
        <DayStrip selected={date} onSelect={setDate} />



        <View style={styles.dayRow}>
          <Text style={styles.dayLabel}>{titreJour}</Text>
          <Text style={styles.count}>{doses.length > 0 ? `${nbPris} sur ${doses.length}` : ''}</Text>
        </View>

        {message ? (
          <View style={[styles.actionBox, { backgroundColor: colors.tintDanger }]}>
            <Text style={styles.actionText}>{message}</Text>
          </View>
        ) : null}

        {/* Frise */}
        <View>
          {doses.length === 0 ? (
            <Text style={styles.vide}>Aucune prise prévue ce jour.</Text>
          ) : null}

          {doses.map((d, i) => {
            const { status, texte } = apparence(d);
            const occupe = enCours === d.key;

            return (
              <PriseItem
                key={d.key}
                time={d.heure}
                period={periodeDe(d.heure)}
                name={d.nom}
                dose={libelleDose(d)}
                medColor={d.medColor}
                status={status}
                statusText={texte}
                isLast={i === doses.length - 1}
              >
                {d.etat === 'EN_ATTENTE' && !aidant ? (
                  <View style={[styles.actionBox, { backgroundColor: colors.tintBlue }]}>
                    <Text style={styles.actionText}>{"C'est l'heure de la prise."}</Text>
                    <Button
                      title="Confirmer la prise"
                      variant="brand"
                      disabled={occupe}
                      onPress={() => agirSurDose(d, 'PRIS')}
                    />
                    <Button
                      title={`Me le rappeler dans ${delaiReport} min`}
                      variant="light"
                      disabled={occupe}
                      onPress={() => agirSurDose(d, 'REPORTE')}
                    />
                  </View>
                ) : null}

                {d.etat === 'EN_ATTENTE' && aidant ? (
                  <View style={[styles.actionBox, { backgroundColor: colors.tintWarning }]}>
                    <Text style={styles.actionText}>
                      {`Vous n'avez pas encore confirmé cette prise pour ${patientName}.`}
                    </Text>
                    <Pressable
                      style={[styles.darkBtn, occupe && styles.darkBtnOff]}
                      disabled={occupe}
                      onPress={() => agirSurDose(d, 'PRIS')}
                    >
                      <Text style={styles.darkBtnText}>Confirmer la prise de {patientName}</Text>
                    </Pressable>
                  </View>
                ) : null}
              </PriseItem>
            );
            })}
       </View>
          </>
        )}
      </ScrollView>

      
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.screenBackground },
  content: { padding: spacing.lg, gap: spacing.md },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  title: { fontSize: fontSize.xl, fontWeight: '700', color: colors.text },
  subtitle: { fontSize: fontSize.sm, color: colors.textSoft },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.sm,
    borderRadius: radius.md,
  },
  avatar: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.tintBlue,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontSize: 11, fontWeight: '700', color: colors.brand },
  bannerName: { fontSize: fontSize.sm, fontWeight: '700', color: colors.text },
  bannerSub: { fontSize: 11, color: colors.textSoft },
  dayRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: spacing.sm },
  dayLabel: { fontSize: fontSize.sm, fontWeight: '700', color: colors.text },
  count: { fontSize: 11, color: colors.textSoft },
  vide: { fontSize: fontSize.sm, color: colors.textSoft, paddingVertical: spacing.md },
  actionBox: { borderRadius: radius.md, padding: spacing.md, gap: spacing.sm, marginTop: spacing.sm },
  actionText: { fontSize: fontSize.sm, color: colors.text },
  darkBtn: {
    backgroundColor: colors.text,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    alignItems: 'center',
  },
  darkBtnOff: { opacity: 0.5 },
  darkBtnText: { color: colors.white, fontWeight: '600', fontSize: fontSize.sm },
});