import { Ionicons } from '@expo/vector-icons';
import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors, fontSize, radius, spacing } from '@/theme';
import { formatDate, formatTime } from '@/utils/datetime';
import type { Dose } from '@/utils/rappels';

// Feuille du bas de l'accueil pour une prise du jour :
//  - PRIS    : « Confirmer la prise ? » (avec l'écart par rapport à l'heure prévue)
//  - REPORTE : choix rapide (+10 min…), une heure précise, ou un autre jour, puis confirmation.

export type DoseSheetType = 'PRIS' | 'REPORTE';

type Props = {
  visible: boolean;
  type: DoseSheetType;
  dose: Dose | null;
  onClose: () => void;
  onConfirmPris: (dose: Dose) => Promise<void> | void;
  onConfirmReport: (dose: Dose, jusqua: Date) => Promise<void> | void;
};

const RAPIDES = [
  { minutes: 10, label: '10 min' },
  { minutes: 30, label: '30 min' },
  { minutes: 60, label: '1 h' },
  { minutes: 120, label: '2 h' },
];
const MAX_JOURS_REPORT = 7;

const plusMinutes = (minutes: number) => new Date(Date.now() + minutes * 60000);

// « aujourd'hui à 16:12 », « demain à 08:00 » ou « 14/12/2026 à 08:00 »
export function formatQuand(d: Date): string {
  const now = new Date();
  const demain = new Date(now);
  demain.setDate(now.getDate() + 1);
  if (d.toDateString() === now.toDateString()) return `aujourd’hui à ${formatTime(d)}`;
  if (d.toDateString() === demain.toDateString()) return `demain à ${formatTime(d)}`;
  return `${formatDate(d)} à ${formatTime(d)}`;
}

const dureeTexte = (min: number) => {
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m}`;
};

// À chaque ouverture, le contenu est recréé : choix rapide à 10 min, aucun sélecteur ouvert.
export function DoseSheet(props: Props) {
  const [ouverture, setOuverture] = useState(0);
  const [etaitVisible, setEtaitVisible] = useState(props.visible);
  if (props.visible !== etaitVisible) {
    setEtaitVisible(props.visible);
    if (props.visible) setOuverture((n) => n + 1);
  }
  return <DoseSheetContenu key={ouverture} {...props} />;
}

function DoseSheetContenu({ visible, type, dose, onClose, onConfirmPris, onConfirmReport }: Props) {
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState(false);
  const [rapide, setRapide] = useState<number | null>(10); // minutes choisies, null = date perso
  const [jusqua, setJusqua] = useState<Date>(() => plusMinutes(10));
  const [picker, setPicker] = useState<null | 'time' | 'datetime'>(null); // iOS : sélecteur dans la feuille
  const [draft, setDraft] = useState<Date>(() => new Date());
  const [now, setNow] = useState(() => Date.now());

  // L'écart « retard / à l'heure » reste à jour tant que la feuille est ouverte
  useEffect(() => {
    if (!visible) return;
    const id = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(id);
  }, [visible]);

  const choisirRapide = (minutes: number) => {
    setRapide(minutes);
    setJusqua(plusMinutes(minutes));
  };
  const choisirDate = (d: Date) => {
    setRapide(null);
    setJusqua(d);
  };
  // l'heure choisie est celle d'aujourd'hui
  const heureAujourdhui = (d: Date) => {
    const r = new Date();
    r.setHours(d.getHours(), d.getMinutes(), 0, 0);
    return r;
  };
  const dateMax = (base: number) => new Date(base + MAX_JOURS_REPORT * 86400000);

  const ouvrirPicker = (mode: 'time' | 'datetime') => {
    if (Platform.OS === 'android') {
      if (mode === 'time') {
        DateTimePickerAndroid.open({
          value: jusqua,
          mode: 'time',
          is24Hour: true,
          onChange: (e, d) => {
            if (e.type === 'set' && d) choisirDate(heureAujourdhui(d));
          },
        });
      } else {
        // Android n'a pas de sélecteur date + heure : la date, puis l'heure
        DateTimePickerAndroid.open({
          value: jusqua,
          mode: 'date',
          minimumDate: new Date(Date.now()),
          maximumDate: dateMax(Date.now()),
          onChange: (e, jour) => {
            if (e.type !== 'set' || !jour) return;
            DateTimePickerAndroid.open({
              value: jour,
              mode: 'time',
              is24Hour: true,
              onChange: (e2, heure) => {
                if (e2.type !== 'set' || !heure) return;
                const r = new Date(jour);
                r.setHours(heure.getHours(), heure.getMinutes(), 0, 0);
                choisirDate(r);
              },
            });
          },
        });
      }
      return;
    }
    setDraft(jusqua);
    setPicker(mode);
  };

  const validerPicker = () => {
    choisirDate(picker === 'time' ? heureAujourdhui(draft) : draft);
    setPicker(null);
  };

  const erreur =
    type !== 'REPORTE'
      ? null
      : jusqua.getTime() <= now
        ? 'Cette heure est déjà passée : choisissez une heure plus tard ou un autre jour.'
        : jusqua.getTime() > now + MAX_JOURS_REPORT * 86400000
          ? `Le report est limité à ${MAX_JOURS_REPORT} jours.`
          : null;

  const ecartMin = dose ? Math.round((now - dose.date.getTime()) / 60000) : 0;
  const ecartTexte =
    ecartMin > 5
      ? `Prise avec ${dureeTexte(ecartMin)} de retard`
      : ecartMin < -5
        ? `Prise en avance de ${dureeTexte(-ecartMin)}`
        : 'Prise à l’heure';

  const fermer = () => {
    if (!busy) onClose();
  };

  const confirmer = async () => {
    if (!dose || busy) return;
    if (type === 'REPORTE' && erreur) return;
    setBusy(true);
    try {
      if (type === 'PRIS') await onConfirmPris(dose);
      else await onConfirmReport(dose, jusqua);
    } finally {
      setBusy(false);
    }
  };

  const resume = dose
    ? [dose.nom + (dose.dosage ? ` ${dose.dosage}` : ''), `${dose.quantite} cp`, `prévue à ${dose.heure}`].join(' · ')
    : '';

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={fermer}>
      <View style={styles.overlay}>
        <Pressable style={styles.backdrop} onPress={fermer} />
        <View style={[styles.sheet, { paddingBottom: insets.bottom + spacing.md }]}>
          <View style={styles.handle} />

          {type === 'PRIS' ? (
            <>
              <View style={[styles.icone, { backgroundColor: colors.tintGreen }]}>
                <Ionicons name="checkmark" size={26} color={colors.success} />
              </View>
              <Text style={styles.titre}>Confirmer la prise ?</Text>
              <Text style={styles.sousTitre}>{resume}</Text>
              <View style={[styles.note, { backgroundColor: colors.tintGreen }]}>
                <Text style={[styles.noteText, { color: colors.successDeep }]}>
                  {`${ecartTexte} · enregistrée à ${formatTime(new Date(now))}`}
                </Text>
              </View>
              <Pressable
                style={[styles.btn, styles.btnOk, busy && styles.btnOff]}
                onPress={confirmer}
                disabled={busy}
                accessibilityRole="button">
                {busy ? <ActivityIndicator color={colors.white} /> : <Text style={styles.btnOkText}>Oui, je l’ai pris</Text>}
              </Pressable>
              <Pressable style={styles.btnLien} onPress={onClose} disabled={busy} accessibilityRole="button">
                <Text style={styles.btnLienText}>Annuler</Text>
              </Pressable>
            </>
          ) : picker && Platform.OS === 'ios' ? (
            <>
              <Text style={styles.titre}>{picker === 'time' ? 'Choisir une heure' : 'Choisir un jour et une heure'}</Text>
              <DateTimePicker
                value={draft}
                mode={picker}
                display="spinner"
                locale="fr-FR"
                minimumDate={picker === 'datetime' ? new Date(now) : undefined}
                maximumDate={picker === 'datetime' ? dateMax(now) : undefined}
                onChange={(_e, d) => {
                  if (d) setDraft(d);
                }}
              />
              <Pressable style={[styles.btn, styles.btnBrand]} onPress={validerPicker} accessibilityRole="button">
                <Text style={styles.btnOkText}>OK</Text>
              </Pressable>
              <Pressable style={styles.btnLien} onPress={() => setPicker(null)} accessibilityRole="button">
                <Text style={styles.btnLienText}>Retour</Text>
              </Pressable>
            </>
          ) : (
            <>
              <View style={[styles.icone, { backgroundColor: colors.tintBlue }]}>
                <Ionicons name="time-outline" size={26} color={colors.brand} />
              </View>
              <Text style={styles.titre}>Reporter la prise</Text>
              <Text style={styles.sousTitre}>{resume}</Text>

              <Text style={styles.label}>Me le rappeler dans…</Text>
              <View style={styles.chips}>
                {RAPIDES.map((r) => (
                  <Pressable
                    key={r.minutes}
                    style={[styles.chip, rapide === r.minutes && styles.chipOn]}
                    onPress={() => choisirRapide(r.minutes)}
                    accessibilityRole="button">
                    <Text style={[styles.chipText, rapide === r.minutes && styles.chipTextOn]}>{r.label}</Text>
                  </Pressable>
                ))}
              </View>

              <Pressable style={styles.ligne} onPress={() => ouvrirPicker('time')} accessibilityRole="button">
                <Ionicons name="alarm-outline" size={18} color={colors.brand} />
                <Text style={styles.ligneText}>Choisir une heure précise</Text>
                <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
              </Pressable>
              <Pressable style={styles.ligne} onPress={() => ouvrirPicker('datetime')} accessibilityRole="button">
                <Ionicons name="calendar-outline" size={18} color={colors.brand} />
                <Text style={styles.ligneText}>Reporter à un autre jour</Text>
                <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
              </Pressable>

              <View style={[styles.note, { backgroundColor: erreur ? colors.tintDanger : colors.tintBlue }]}>
                <Text style={[styles.noteText, { color: erreur ? colors.danger : colors.brand }]}>
                  {erreur ?? `Vous serez rappelé(e) ${formatQuand(jusqua)}.`}
                </Text>
              </View>

              <Pressable
                style={[styles.btn, styles.btnBrand, (busy || !!erreur) && styles.btnOff]}
                onPress={confirmer}
                disabled={busy || !!erreur}
                accessibilityRole="button">
                {busy ? (
                  <ActivityIndicator color={colors.white} />
                ) : (
                  <Text style={styles.btnOkText}>{`Oui, reporter ${formatQuand(jusqua)}`}</Text>
                )}
              </Pressable>
              <Pressable style={styles.btnLien} onPress={onClose} disabled={busy} accessibilityRole="button">
                <Text style={styles.btnLienText}>Annuler</Text>
              </Pressable>
            </>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: colors.text, opacity: 0.4 },
  sheet: {
    backgroundColor: colors.card,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  handle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: colors.border, marginBottom: spacing.sm },
  icone: { alignSelf: 'center', width: 52, height: 52, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  titre: { fontSize: fontSize.lg, fontWeight: '800', color: colors.text, textAlign: 'center' },
  sousTitre: { fontSize: fontSize.sm, color: colors.textSoft, textAlign: 'center', marginBottom: spacing.xs },
  label: { fontSize: 12, fontWeight: '700', color: colors.textSoft, marginTop: spacing.xs },
  chips: { flexDirection: 'row', gap: spacing.sm },
  chip: { flex: 1, alignItems: 'center', paddingVertical: spacing.sm + 2, borderRadius: radius.sm, backgroundColor: colors.tintBlue },
  chipOn: { backgroundColor: colors.brand },
  chipText: { fontSize: 13, fontWeight: '700', color: colors.brand },
  chipTextOn: { color: colors.white },
  ligne: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.sm + 2,
    paddingHorizontal: spacing.md,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
  },
  ligneText: { flex: 1, fontSize: fontSize.sm, fontWeight: '600', color: colors.text },
  note: { borderRadius: radius.sm, padding: spacing.sm + 2 },
  noteText: { fontSize: 12, fontWeight: '600', textAlign: 'center' },
  btn: { alignItems: 'center', justifyContent: 'center', paddingVertical: spacing.md, borderRadius: radius.md, marginTop: spacing.xs },
  btnOk: { backgroundColor: colors.success },
  btnBrand: { backgroundColor: colors.brand },
  btnOff: { opacity: 0.5 },
  btnOkText: { color: colors.white, fontSize: fontSize.md, fontWeight: '700' },
  btnLien: { alignItems: 'center', paddingVertical: spacing.sm },
  btnLienText: { color: colors.textSoft, fontSize: fontSize.sm, fontWeight: '600' },
});