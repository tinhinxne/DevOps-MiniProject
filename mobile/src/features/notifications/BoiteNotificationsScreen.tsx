import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { BadgeEtat, BoutonsPrise } from '../../components/DoseActions';
import { DoseSheet } from '../../components/DoseSheet';
import type { DoseSheetType } from '../../components/DoseSheet';
import { Card } from '@/components/Card';
import { SubPageHeader } from '@/components/SubPageHeader';
import { colors, fontSize, spacing } from '@/theme';
import {
  getMode,
  getSelectedPatient,
  type RendezVousApi,
  type SelectedPatient,
} from '@/utils/api';
import { listerRendezVousAvecRepli } from '@/db/sync';
import { hhmm, planifierRdvRappels, ymdLocal } from '../../utils/rappels';
import type { Dose, DoseEtat } from '../../utils/rappels';
import { useDoses } from '../../utils/useRappels';

export function BoiteNotificationsScreen() {
  const { recentes, traitements, agir } = useDoses();

  // Feuille « Pris / Reporter » (même mécanisme que l'accueil)
  const [sheet, setSheet] = useState<{ dose: DoseEtat; type: DoseSheetType } | null>(null);
  const [sheetOuverte, setSheetOuverte] = useState(false);
  const ouvrirSheet = (dose: DoseEtat, type: DoseSheetType) => {
    setSheet({ dose, type });
    setSheetOuverte(true);
  };
  const validerPris = async (dose: Dose) => {
    await agir(dose, 'PRIS');
    setSheetOuverte(false);
  };
  const validerReport = async (dose: Dose, jusqua: Date) => {
    await agir(dose, 'REPORTE', jusqua);
    setSheetOuverte(false);
  };

  // En espace aidant, on nomme le patient suivi dans les titres
  const [suivi, setSuivi] = useState<SelectedPatient | null>(null);
  useEffect(() => {
    (async () => {
      if ((await getMode()) === 'aidant') setSuivi(await getSelectedPatient());
    })();
  }, []);

  const aujourdhui = ymdLocal(new Date());

  // Rendez-vous : on les charge et on (re)planifie les notifications système
  const [rdvs, setRdvs] = useState<RendezVousApi[]>([]);
  useEffect(() => {
    listerRendezVousAvecRepli()
      .then((list) => {
        setRdvs(list);
        planifierRdvRappels(list); // annule les anciens "rdv-..." puis replanifie (pas de doublon)
      })
      .catch(() => {
        // ni serveur ni copie locale : on garde l'écran tel quel
      });
  }, []);

  // rappel de rdv déjà "sonné" et rdv pas encore passé (le plus récent en premier)
  const maintenant = new Date();
  const rappelsRdv = rdvs
    .filter((r) => r.rappelLe && new Date(r.rappelLe) <= maintenant && new Date(r.dateRdv) > maintenant)
    .sort((a, b) => new Date(b.rappelLe!).getTime() - new Date(a.rappelLe!).getTime());

  // une notification = une prise dont l'heure est passée (la plus récente en premier)
  const notifs = recentes
    .filter((d) => d.etat !== 'A_VENIR')
    .sort((a, b) => b.date.getTime() - a.date.getTime());

  const stockFaible = traitements.filter(
    (t) => t.stockRestant != null && t.stockRestant <= t.seuilStockFaible,
  );

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <SubPageHeader title="Notifications" />

        {stockFaible.map((t) => (
          <Card key={`stock-${t.id}`} style={styles.card}>
            <View style={styles.row}>
              <Ionicons name="alert-circle-outline" size={22} color={colors.warning} />
              <View style={styles.flex}>
                <Text style={styles.titre}>Stock faible</Text>
                <Text style={styles.sous}>
                  Il reste {t.stockRestant} comprimé{(t.stockRestant ?? 0) > 1 ? 's' : ''} de {t.nom}
                </Text>
              </View>
            </View>
          </Card>
        ))}

        {rappelsRdv.map((r) => (
          <Card key={`rdv-${r.id}`} style={styles.card}>
            <View style={styles.row}>
              <Ionicons name="calendar-outline" size={22} color={colors.brand} />
              <View style={styles.flex}>
                <Text style={styles.titre}>Rendez-vous avec {r.medecin}</Text>
                <Text style={styles.sous}>
                  {new Date(r.dateRdv).toLocaleDateString('fr-FR')} · {hhmm(new Date(r.dateRdv))}
                </Text>
              </View>
            </View>
          </Card>
        ))}

        {notifs.length === 0 && stockFaible.length === 0 && rappelsRdv.length === 0 && (
          <Text style={styles.sous}>Aucune notification pour le moment.</Text>
        )}

        {notifs.map((d) => (
          <Card key={d.key} style={styles.card}>
            <View style={styles.row}>
              <Ionicons name="notifications-outline" size={22} color={colors.brand} />
              <View style={styles.flex}>
                <Text style={styles.titre}>
                  {suivi
                    ? `C'est l'heure du médicament de ${suivi.prenom} : ${d.nom}`
                    : `C'est l'heure de votre ${d.nom}`}
                </Text>
                <Text style={styles.sous}>
                  {d.jour === aujourdhui ? "Aujourd'hui" : 'Hier'} · {d.heure}
                  {d.dosage ? ` · ${d.dosage}` : ''} · {d.quantite} cp
                </Text>
              </View>
              <BadgeEtat etat={d.etat} reporteJusqua={d.reporteJusqua} />
            </View>
            {d.etat === 'EN_ATTENTE' && (
              <BoutonsPrise onPris={() => ouvrirSheet(d, 'PRIS')} onReporter={() => ouvrirSheet(d, 'REPORTE')} />
            )}
          </Card>
        ))}
      </ScrollView>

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
  card: { gap: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  titre: { fontSize: fontSize.sm, fontWeight: '700', color: colors.text },
  sous: { fontSize: fontSize.xs, color: colors.textSoft, marginTop: 2 },
});