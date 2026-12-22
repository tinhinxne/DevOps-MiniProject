import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { Card } from '../../components';
import { colors, fontSize, radius, spacing } from '../../theme';
import { bilanPrises } from '../../utils/prises';
import type { PriseBilan } from '../../utils/prises';
import { avecRepli, lireBilanLocal } from '@/db/sync';

type Vue = 'semaine' | 'mois' | 'annee';
type Compte = { pris: number; oublie: number; reporte: number };

const VUES: { value: Vue; label: string }[] = [
  { value: 'semaine', label: 'Semaine' },
  { value: 'mois', label: 'Mois' },
  { value: 'annee', label: 'Année' },
];
const JOURS = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];

const vide = (): Compte => ({ pris: 0, oublie: 0, reporte: 0 });
const cleJour = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
const cleMois = (d: Date) => `${d.getFullYear()}-${d.getMonth()}`;
const taux = (c: Compte) =>
  c.pris + c.oublie > 0 ? Math.round((c.pris / (c.pris + c.oublie)) * 100) : null;

// Couleur d'un jour / d'un mois : vert = rien oublié, orange = quelques oublis, rouge = surtout oublié
function couleur(c: Compte | undefined): string | null {
  if (!c || c.pris + c.oublie + c.reporte === 0) return null;
  if (c.oublie === 0) return colors.success;
  return c.pris >= c.oublie ? colors.warning : colors.danger;
}

// Début et fin (exclue) de la période qui contient « ref »
function bornes(vue: Vue, ref: Date): [Date, Date] {
  if (vue === 'annee') {
    return [new Date(ref.getFullYear(), 0, 1), new Date(ref.getFullYear() + 1, 0, 1)];
  }
  if (vue === 'mois') {
    return [
      new Date(ref.getFullYear(), ref.getMonth(), 1),
      new Date(ref.getFullYear(), ref.getMonth() + 1, 1),
    ];
  }
  const lundi = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate());
  lundi.setDate(lundi.getDate() - ((lundi.getDay() + 6) % 7));
  const fin = new Date(lundi);
  fin.setDate(fin.getDate() + 7);
  return [lundi, fin];
}

// Même période, décalée d'un cran (sens = -1 : précédente, +1 : suivante)
function decaler(vue: Vue, ref: Date, sens: number): Date {
  const d = new Date(ref);
  if (vue === 'annee') d.setFullYear(d.getFullYear() + sens, 0, 1);
  else if (vue === 'mois') d.setMonth(d.getMonth() + sens, 1);
  else d.setDate(d.getDate() + 7 * sens);
  return d;
}

function titrePeriode(vue: Vue, debut: Date, fin: Date): string {
  if (vue === 'annee') return String(debut.getFullYear());
  if (vue === 'mois') {
    const t = debut.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
    return t.charAt(0).toUpperCase() + t.slice(1);
  }
  const dernier = new Date(fin);
  dernier.setDate(dernier.getDate() - 1);
  const court = { day: 'numeric', month: 'short' } as const;
  return `Du ${debut.toLocaleDateString('fr-FR', court)} au ${dernier.toLocaleDateString('fr-FR', court)}`;
}

// Cases du calendrier : null = case vide avant le 1er du mois (les semaines commencent le lundi)
function casesCalendrier(debut: Date, fin: Date): (Date | null)[] {
  const cases: (Date | null)[] = Array((debut.getDay() + 6) % 7).fill(null);
  for (let d = new Date(debut); d < fin; d.setDate(d.getDate() + 1)) cases.push(new Date(d));
  return cases;
}

type Props = {
  patientId?: string;
  onChoisirJour: (d: Date) => void; // ouvre le détail d'un jour (onglet « Jour »)
};

export function HistoriquePrises({ patientId, onChoisirJour }: Props) {
  const [vue, setVue] = useState<Vue>('mois');
  const [ref, setRef] = useState(() => new Date());
  // Résultat du dernier chargement, avec la période à laquelle il correspond
  const [resultat, setResultat] = useState<{
    cle: string;
    prises: PriseBilan[];
    erreur: string | null;
  } | null>(null);

  const maintenant = new Date();
  const [debut, fin] = bornes(vue, ref);
  const cle = `${vue}:${debut.getTime()}`;
  const suivanteFuture = decaler(vue, ref, 1) > maintenant;

  // Les setState se font seulement quand la réponse arrive (jamais en synchrone dans l'effet)
  useEffect(() => {
    if (!patientId) return;
    let actif = true;
    const [d, f] = bornes(vue, ref);
    const c = `${vue}:${d.getTime()}`;
   avecRepli(
     () => bilanPrises(patientId, d, f),
      () => lireBilanLocal(patientId, d, f),
    )
      .then((prises) => {
        if (actif) setResultat({ cle: c, prises, erreur: null });
      })
      .catch((e) => {
        if (actif) {
          setResultat({
            cle: c,
            prises: [],
            erreur: e instanceof Error ? e.message : "Impossible de charger l'historique.",
          });
        }
      });
    return () => {
      actif = false;
    };
  }, [patientId, vue, ref]);

  const chargement = !!patientId && resultat?.cle !== cle;
  const prises = chargement ? [] : (resultat?.prises ?? []);
  const erreur = chargement ? null : (resultat?.erreur ?? null);

  // Décomptes : total, par jour, par mois et par médicament (dans le fuseau du téléphone)
  const total = vide();
  const parJour = new Map<string, Compte>();
  const parMois = new Map<string, Compte>();
  const parMed = new Map<string, Compte>();
  for (const p of prises) {
    const d = new Date(p.datePrevue);
    const champ = p.statut === 'PRIS' ? 'pris' : p.statut === 'OUBLIE' ? 'oublie' : 'reporte';
    if (p.statut === 'EN_ATTENTE') continue;
    for (const [m, k] of [
      [parJour, cleJour(d)],
      [parMois, cleMois(d)],
      [parMed, p.nom],
    ] as const) {
      const c = m.get(k) ?? vide();
      c[champ] += 1;
      m.set(k, c);
    }
    total[champ] += 1;
  }
  const observance = taux(total);
  const meds = [...parMed.entries()].sort((a, b) => b[1].oublie - a[1].oublie);
  const plusOublie = meds[0] && meds[0][1].oublie > 0 ? meds[0] : null;

  const resume =
    total.pris + total.oublie + total.reporte === 0
      ? 'Aucune prise enregistrée sur cette période.'
      : total.oublie === 0
        ? 'Aucun oubli sur cette période, bravo !'
        : `${total.oublie} prise${total.oublie > 1 ? 's' : ''} oubliée${total.oublie > 1 ? 's' : ''}` +
          (plusOublie ? `, surtout ${plusOublie[0]} (${plusOublie[1].oublie}).` : '.');

  const changerVue = (v: Vue) => {
    setVue(v);
    setRef(new Date()); // on repart de la période en cours
  };

  const ouvrirMois = (m: number) => {
    setVue('mois');
    setRef(new Date(debut.getFullYear(), m, 1));
  };

  return (
    <View style={styles.bloc}>
      <View style={styles.chips}>
        {VUES.map((v) => (
          <Pressable
            key={v.value}
            onPress={() => changerVue(v.value)}
            accessibilityRole="button"
            style={[styles.chip, vue === v.value && styles.chipActif]}>
            <Text style={[styles.chipTexte, vue === v.value && styles.chipTexteActif]}>
              {v.label}
            </Text>
          </Pressable>
        ))}
      </View>

      <View style={styles.nav}>
        <Pressable
          onPress={() => setRef(decaler(vue, ref, -1))}
          hitSlop={10}
          accessibilityLabel="Période précédente">
          <Ionicons name="chevron-back" size={22} color={colors.brand} />
        </Pressable>
        <Text style={styles.periode}>{titrePeriode(vue, debut, fin)}</Text>
        <Pressable
          onPress={() => setRef(decaler(vue, ref, 1))}
          disabled={suivanteFuture}
          hitSlop={10}
          accessibilityLabel="Période suivante">
          <Ionicons
            name="chevron-forward"
            size={22}
            color={suivanteFuture ? colors.neutral : colors.brand}
          />
        </Pressable>
      </View>

      {chargement ? <ActivityIndicator color={colors.brand} /> : null}
      {erreur ? <Text style={styles.erreur}>{erreur}</Text> : null}

      {!chargement && !erreur ? (
        <>
          {/* Bilan en une phrase */}
          <Card style={styles.bilan}>
            <View style={styles.bilanCercle}>
              <Text style={styles.bilanTaux}>{observance === null ? '–' : `${observance}%`}</Text>
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.bilanTitre}>
                {observance === null ? 'Pas encore de données' : 'des prises faites'}
              </Text>
              <Text style={styles.bilanTexte}>{resume}</Text>
              <Text style={styles.bilanDetail}>
                {total.pris} prises · {total.oublie} oubliées · {total.reporte} reportées
              </Text>
            </View>
          </Card>

          {/* Semaine / mois : calendrier, appuyer sur un jour ouvre son détail */}
          {vue !== 'annee' ? (
            <Card style={{ gap: spacing.sm }}>
              <View style={styles.grille}>
                {JOURS.map((j, i) => (
                  <Text key={`t${i}`} style={styles.enTete}>
                    {j}
                  </Text>
                ))}
                {casesCalendrier(debut, fin).map((d, i) => {
                  if (!d) return <View key={`v${i}`} style={styles.case} />;
                  const futur = d > maintenant;
                  const c = couleur(parJour.get(cleJour(d)));
                  return (
                    <Pressable
                      key={cleJour(d)}
                      style={styles.case}
                      disabled={futur}
                      onPress={() => onChoisirJour(d)}
                      accessibilityLabel={d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}>
                      <View
                        style={[
                          styles.rond,
                          c ? { backgroundColor: c } : styles.rondVide,
                          futur && { opacity: 0.35 },
                        ]}>
                        <Text style={[styles.rondTexte, c ? { color: colors.white } : null]}>
                          {d.getDate()}
                        </Text>
                      </View>
                    </Pressable>
                  );
                })}
              </View>
              <Legende />
              <Text style={styles.astuce}>Appuyez sur un jour pour voir le détail des prises.</Text>
            </Card>
          ) : (
            /* Année : un carré par mois, appuyer ouvre le mois */
            <Card style={{ gap: spacing.sm }}>
              <View style={styles.grilleMois}>
                {Array.from({ length: 12 }, (_, m) => {
                  const d = new Date(debut.getFullYear(), m, 1);
                  const futur = d > maintenant;
                  const cm = parMois.get(cleMois(d));
                  const c = couleur(cm);
                  const t = cm ? taux(cm) : null;
                  return (
                    <Pressable
                      key={m}
                      style={[styles.mois, c ? { borderColor: c } : null, futur && { opacity: 0.35 }]}
                      disabled={futur}
                      onPress={() => ouvrirMois(m)}>
                      <Text style={styles.moisNom}>
                        {d.toLocaleDateString('fr-FR', { month: 'short' })}
                      </Text>
                      <Text style={[styles.moisTaux, c ? { color: c } : null]}>
                        {t === null ? '–' : `${t}%`}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <Legende />
              <Text style={styles.astuce}>Appuyez sur un mois pour voir ses jours.</Text>
            </Card>
          )}

          {/* Par médicament : ce qui est le plus souvent oublié */}
          {meds.length > 0 ? (
            <Card style={{ gap: spacing.sm }}>
              <Text style={styles.sousTitre}>Par médicament</Text>
              {meds.map(([nom, c]) => (
                <View key={nom} style={styles.med}>
                  <Text style={styles.medNom} numberOfLines={1}>
                    {nom}
                  </Text>
                  <Text style={[styles.medInfo, c.oublie > 0 && { color: colors.danger }]}>
                    {c.oublie > 0 ? `${c.oublie} oubli${c.oublie > 1 ? 's' : ''}` : 'aucun oubli'}
                    {taux(c) !== null ? ` · ${taux(c)}%` : ''}
                  </Text>
                </View>
              ))}
            </Card>
          ) : null}
        </>
      ) : null}
    </View>
  );
}

function Legende() {
  return (
    <View style={styles.legende}>
      <Point couleur={colors.success} texte="Tout pris" />
      <Point couleur={colors.warning} texte="Quelques oublis" />
      <Point couleur={colors.danger} texte="Surtout oublié" />
    </View>
  );
}

function Point({ couleur: c, texte }: { couleur: string; texte: string }) {
  return (
    <View style={styles.point}>
      <View style={[styles.pointRond, { backgroundColor: c }]} />
      <Text style={styles.pointTexte}>{texte}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  bloc: { gap: spacing.md },
  chips: { flexDirection: 'row', gap: spacing.sm },
  chip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.tintBlue,
  },
  chipActif: { backgroundColor: colors.brand },
  chipTexte: { fontSize: fontSize.sm, fontWeight: '600', color: colors.brand },
  chipTexteActif: { color: colors.white },
  nav: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  periode: { fontSize: fontSize.md, fontWeight: '700', color: colors.text },
  erreur: { fontSize: fontSize.sm, color: colors.danger, textAlign: 'center' },

  bilan: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  bilanCercle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: colors.tintBlue,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bilanTaux: { fontSize: fontSize.lg, fontWeight: '800', color: colors.brand },
  bilanTitre: { fontSize: fontSize.sm, fontWeight: '700', color: colors.text },
  bilanTexte: { fontSize: fontSize.sm, color: colors.text },
  bilanDetail: { fontSize: fontSize.xs, color: colors.textSoft },

  grille: { flexDirection: 'row', flexWrap: 'wrap' },
  enTete: {
    width: '14.28%',
    textAlign: 'center',
    fontSize: fontSize.xs,
    color: colors.textSoft,
    marginBottom: 4,
  },
  case: { width: '14.28%', alignItems: 'center', paddingVertical: 4 },
  rond: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  rondVide: { borderWidth: 1, borderColor: colors.neutral },
  rondTexte: { fontSize: fontSize.sm, fontWeight: '600', color: colors.text },

  grilleMois: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  mois: {
    width: '30%',
    flexGrow: 1,
    alignItems: 'center',
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    borderWidth: 2,
    borderColor: colors.border,
  },
  moisNom: { fontSize: fontSize.sm, color: colors.textSoft },
  moisTaux: { fontSize: fontSize.md, fontWeight: '700', color: colors.text },

  legende: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md, justifyContent: 'center' },
  point: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  pointRond: { width: 10, height: 10, borderRadius: 5 },
  pointTexte: { fontSize: fontSize.xs, color: colors.textSoft },
  astuce: { fontSize: fontSize.xs, color: colors.textSoft, textAlign: 'center' },

  sousTitre: { fontSize: fontSize.md, fontWeight: '700', color: colors.text },
  med: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  medNom: { flex: 1, fontSize: fontSize.sm, color: colors.text },
  medInfo: { fontSize: fontSize.sm, color: colors.textSoft },
});