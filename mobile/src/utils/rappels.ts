import * as FileSystem from 'expo-file-system/legacy';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import { getMode, getSelectedPatient, listerTraitementsRappels } from './api';
import type { TraitementApi, TraitementRappelApi } from './api';
import { listerRendezVousAvecRepli } from '@/db/sync';

// ---------------------------------------------------------------------
//  Réglages (écran Notifications) + statuts des prises, stockés sur le téléphone
// ---------------------------------------------------------------------
export type Reglages = {
  rappels: boolean; // rappels de prise activés
  son: boolean; // son et vibration
  resume: boolean; // résumé quotidien (21:00)
  delai: number; // minutes entre deux relances (et durée d'un report)
  nb: number; // nombre total de rappels avant l'arrêt
  rdv: boolean; // rappels de rendez-vous
};
export const REGLAGES_DEFAUT: Reglages = { rappels: true, son: true, resume: false, delai: 10, nb: 3, rdv: true };

export type StatutSaisi = 'PRIS' | 'OUBLIE' | 'REPORTE';
type Entree = { statut: StatutSaisi; jour: string; le: string; reporteJusqua?: string };
export type Statuts = Record<string, Entree>;
type Magasin = { reglages: Reglages; statuts: Statuts; patientsActifs: string[] };
type RdvRappel = { id: string; dateRdv: string; medecin: string | null; rappelLe?: string | null };

const FICHIER = `${FileSystem.documentDirectory}rappels.json`;

// File d'attente : une seule planification à la fois
// (l'accueil, la cloche et l'écran des rendez-vous peuvent l'appeler en même temps)
let enCours: Promise<void> = Promise.resolve();

async function lire(): Promise<Magasin> {
  try {
    const info = await FileSystem.getInfoAsync(FICHIER);
    if (!info.exists) return { reglages: REGLAGES_DEFAUT, statuts: {}, patientsActifs: [] };
    const brut = JSON.parse(await FileSystem.readAsStringAsync(FICHIER));
    return {
      reglages: { ...REGLAGES_DEFAUT, ...brut.reglages },
      statuts: brut.statuts ?? {},
      patientsActifs: brut.patientsActifs ?? [],
    };
  } catch {
    return { reglages: REGLAGES_DEFAUT, statuts: {}, patientsActifs: [] };
  }
}

async function ecrire(m: Magasin) {
  await FileSystem.writeAsStringAsync(FICHIER, JSON.stringify(m));
}

export const lireReglages = async () => (await lire()).reglages;
export const lireStatuts = async () => (await lire()).statuts;

// Patients suivis dont je veux aussi recevoir les rappels sur ce téléphone
// (mes propres rappels sont toujours actifs).
export const lirePatientsActifs = async () => (await lire()).patientsActifs;

export async function definirPatientActif(patientId: string, actif: boolean) {
  const m = await lire();
  const ids = new Set(m.patientsActifs);
  if (actif) ids.add(patientId);
  else ids.delete(patientId);
  await ecrire({ ...m, patientsActifs: [...ids] });
}

export async function sauverReglages(r: Reglages) {
  const m = await lire();
  await ecrire({ ...m, reglages: r });
}

// ---------------------------------------------------------------------
//  Calcul des prises prévues
// ---------------------------------------------------------------------
const pad = (n: number) => String(n).padStart(2, '0');
export const ymdLocal = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const hhmm = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

export type Dose = {
  key: string; // traitementId_AAAA-MM-JJ_HHMM
  traitementId: string;
  nom: string;
  dosage: string;
  quantite: number;
  heure: string; // HH:MM
  jour: string; // AAAA-MM-JJ
  date: Date;
};
export type EtatDose = 'A_VENIR' | 'EN_ATTENTE' | 'PRIS' | 'OUBLIE' | 'REPORTE';
// oubliA : pour une prise « à confirmer », l'heure à laquelle elle sera marquée « oubliée » sans réponse
// confirmeLe : pour une prise « prise », l'heure réelle de la confirmation (pas l'heure prévue)
export type DoseEtat = Dose & { etat: EtatDose; reporteJusqua?: Date; oubliA?: Date; confirmeLe?: Date };

// Délai de grâce avant qu'une prise sans réponse soit comptée « oubliée » (même valeur que le serveur :
// DELAI_GRACE_MIN dans backend/src/lib/rapport.js et routes/prises.js). L'utilisateur n'a pas à le signaler.
export const DELAI_GRACE_MIN = 120;

// Toutes les prises d'un jour donné (traitement actif ce jour-là x ses rappels)
export function dosesDuJour(traitements: TraitementApi[], jour: Date): Dose[] {
  const d0 = new Date(jour);
  d0.setHours(0, 0, 0, 0);
  const j = ymdLocal(d0);

  return traitements
    .flatMap((t) => {
      const debut = new Date(`${t.dateDebut.slice(0, 10)}T00:00:00`);
      const fin = new Date(debut);
      fin.setDate(fin.getDate() + (t.dureeJours ?? 1) - 1);
      if (d0 < debut || d0 > fin) return [];
            const ecart = Math.round((d0.getTime() - debut.getTime()) / 86400000);
      if (t.frequence === '1 jour sur 2' && ecart % 2 !== 0) return [];
      if (t.frequence === 'Chaque semaine' && ecart % 7 !== 0) return [];

      return t.rappels.map((r): Dose => {
        const [h, m] = r.heure.split(':').map(Number);
        const date = new Date(d0);
        date.setHours(h, m, 0, 0);
        const heure = `${pad(h)}:${pad(m)}`;
        return {
          key: `${t.id}_${j}_${pad(h)}${pad(m)}`,
          traitementId: t.id,
          nom: t.nom,
          dosage: t.dosage ?? '',
          quantite: t.quantite ?? 1,
          heure,
          jour: j,
          date,
        };
      });
    })
    .sort((a, b) => a.date.getTime() - b.date.getTime());
}

// État affiché d'une prise (tient compte de l'heure, des reports et de l'oubli automatique)
export function etatDose(
  dose: Dose,
  st: Entree | undefined,
  now: Date,
): { etat: EtatDose; reporteJusqua?: Date; oubliA?: Date; confirmeLe?: Date } {
  if (st?.statut === 'PRIS') return { etat: 'PRIS', confirmeLe: new Date(st.le) };
  if (st?.statut === 'OUBLIE') return { etat: 'OUBLIE' };

  // instant à partir duquel la prise attend une réponse : l'heure prévue, ou la fin du report si elle est plus tard
  let reference = dose.date;
  if (st?.statut === 'REPORTE' && st.reporteJusqua) {
    const jusqua = new Date(st.reporteJusqua);
    if (jusqua > now) return { etat: 'REPORTE', reporteJusqua: jusqua };
    if (jusqua > reference) reference = jusqua;
  }

  if (reference > now) return { etat: 'A_VENIR' };

  // sans réponse après le délai de grâce : prise oubliée automatiquement (comme le calcule le serveur)
  const oubliA = new Date(reference.getTime() + DELAI_GRACE_MIN * 60000);
  if (now >= oubliA) return { etat: 'OUBLIE' };
  return { etat: 'EN_ATTENTE', oubliA };
}

// L'utilisateur confirme / reporte / signale un oubli
// reporteJusqua : jusqu'à quand reporter (sinon : maintenant + délai des réglages)
export async function definirStatut(dose: Dose, statut: StatutSaisi, reporteJusqua?: Date) {
  const m = await lire();
  const maintenant = new Date();
  m.statuts[dose.key] = {
    statut,
    jour: dose.jour,
    le: maintenant.toISOString(),
    reporteJusqua:
      statut === 'REPORTE'
        ? (reporteJusqua ?? new Date(maintenant.getTime() + m.reglages.delai * 60000)).toISOString()
        : undefined,
  };
  // on garde 14 jours d'historique local
  const limite = new Date();
  limite.setDate(limite.getDate() - 14);
  const lim = ymdLocal(limite);
  for (const k of Object.keys(m.statuts)) if (m.statuts[k].jour < lim) delete m.statuts[k];
  await ecrire(m);
}

// ---------------------------------------------------------------------
//  Notifications locales
// ---------------------------------------------------------------------
export async function initNotifications() {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });

  if (Platform.OS === 'android') {
    try {
      await Notifications.setNotificationChannelAsync('rappels-v2', {
        name: 'Rappels de prise',
        // eslint-disable-next-line import/namespace
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 250, 250, 250],
      });
    } catch (e) {
      console.log('Canal "rappels" indisponible', e);
    }
    try {
      await Notifications.setNotificationChannelAsync('rappels-silencieux', {
        name: 'Rappels silencieux',
        // LOW = pas de son par défaut, donc plus besoin de sound: null
        // eslint-disable-next-line import/namespace
        importance: Notifications.AndroidImportance.LOW,
        enableVibrate: false,
      });
    } catch (e) {
      console.log('Canal "rappels-silencieux" indisponible', e);
    }
  }
}

async function permissionOk() {
  const p = await Notifications.getPermissionsAsync();
  if (p.granted) return true;
  return (await Notifications.requestPermissionsAsync()).granted;
}

const JOURS_PLANIFIES = 3; // on planifie 3 jours à l'avance, re-planifié à chaque ouverture
const MAX_PLANIFIEES = 60; // iOS limite à 64 notifications en attente

// Annule les rappels de prise puis les re-planifie : le résultat dépend uniquement des
// traitements, des statuts (PRIS/OUBLIE = plus de rappel, REPORTE = nouvelle heure) et des réglages.
async function planifier(traitements: TraitementApi[]) {
  try {
    // Ma fiche (toujours) + les patients suivis que j'ai activés sur ce téléphone
    let source: TraitementRappelApi[] | null = null;
    try {
      source = await listerTraitementsRappels();
    } catch {
      source = null;
    }
    if (!source && traitements.length === 0) return; // serveur injoignable : on ne touche à rien

    await initNotifications();
    // on n'annule que les rappels de prise, pas ceux des rendez-vous (identifiants "rdv-...")
    for (const n of await Notifications.getAllScheduledNotificationsAsync()) {
      if (!n.identifier.startsWith('rdv-')) {
        await Notifications.cancelScheduledNotificationAsync(n.identifier);
      }
    }

    const { reglages, statuts, patientsActifs } = await lire();
    const aPlanifier: TraitementApi[] = source
      ? source.filter((t) => t.estMoi || patientsActifs.includes(t.patientId))
      : traitements;
    const prenoms: Record<string, string> = {};
    if (source) for (const t of source) if (!t.estMoi) prenoms[t.id] = t.patientPrenom;
    if (!reglages.rappels && !reglages.resume) return;
    if (!(await permissionOk())) return;

    const channelId = reglages.son ? 'rappels-v2' : 'rappels-silencieux';
    const maintenant = new Date();
    let compteur = 0;

    if (reglages.resume) {
      await Notifications.scheduleNotificationAsync({
        identifier: 'resume-quotidien',
        content: {
          title: 'Bilan de la journée',
          body: 'Ouvrez Maw3idi pour voir vos prises du jour.',
          sound: reglages.son,
        },
         
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DAILY, hour: 21, minute: 0, channelId },
      });
      compteur++;
    }

    if (!reglages.rappels) return;

    for (let i = 0; i < JOURS_PLANIFIES; i++) {
      const jour = new Date();
      jour.setDate(jour.getDate() + i);

      for (const dose of dosesDuJour(aPlanifier, jour)) {
        const st = statuts[dose.key];
        const qui = prenoms[dose.traitementId] ? `${prenoms[dose.traitementId]} : ` : '';
        if (st?.statut === 'PRIS' || st?.statut === 'OUBLIE') continue;

        const base =
          st?.statut === 'REPORTE' && st.reporteJusqua ? new Date(st.reporteJusqua) : dose.date;

        for (let k = 0; k < reglages.nb; k++) {
          const quand = new Date(base.getTime() + k * reglages.delai * 60000);
          if (quand <= maintenant) continue;
          if (compteur >= MAX_PLANIFIEES) return;

          await Notifications.scheduleNotificationAsync({
            identifier: `${dose.key}#${k}`,
            content: {
              title:
                k === 0
                  ? prenoms[dose.traitementId]
                    ? `C'est l'heure du médicament de ${prenoms[dose.traitementId]}`
                    : "C'est l'heure de votre médicament"
                  : 'Prise non confirmée',
              body: `${qui}${dose.nom}${dose.dosage ? ` ${dose.dosage}` : ''} · ${dose.quantite} cp · ${dose.heure}`,
              sound: reglages.son,
              data: { doseKey: dose.key },
            },
             
            trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: quand, channelId },
          });
          compteur++;
        }
      }
    }
  } catch (e) {
    console.log('Planification des rappels impossible', e);
  }
}

export function planifierRappels(traitements: TraitementApi[]) {
  enCours = enCours.then(() => planifier(traitements));
  return enCours;
}

// ---------------------------------------------------------------------
//  Rappels de rendez-vous
// ---------------------------------------------------------------------
// Annule uniquement les anciens rappels "rdv-..." puis les re-planifie (identifiants stables :
// pas de doublon même si la fonction est appelée à chaque ouverture d'un écran).
async function planifierRdv(rdvs: RdvRappel[]) {
  try {
    if (!(await permissionOk())) return;
    await initNotifications();
    for (const n of await Notifications.getAllScheduledNotificationsAsync()) {
      if (n.identifier.startsWith('rdv-')) await Notifications.cancelScheduledNotificationAsync(n.identifier);
    }
    // En espace aidant, les rendez-vous sont ceux du patient choisi : on le nomme
    const suivi = (await getMode()) === 'aidant' ? await getSelectedPatient() : null;
    const maintenant = new Date();
    const { reglages } = await lire();
    if (!reglages.rdv) return;
    const channelId = reglages.son ? 'rappels-v2' : 'rappels-silencieux';
    for (const r of rdvs) {
      if (!r.rappelLe) continue;
      const quand = new Date(r.rappelLe);
      if (quand <= maintenant) continue;
      const rdv = new Date(r.dateRdv);
      await Notifications.scheduleNotificationAsync({
        identifier: `rdv-${r.id}`,
        content: {
          title: suivi ? `Rendez-vous de ${suivi.prenom}` : 'Rappel de rendez-vous',
          body: `${r.medecin} · ${ymdLocal(rdv)} à ${hhmm(rdv)}`,
          sound: reglages.son,
          data: { rdvId: r.id },
        },
        // eslint-disable-next-line import/namespace
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: quand, channelId },
      });
    }
  } catch (e) {
    console.log('Planification des rdv impossible', e);
  }
}

// Passe par la même file d'attente que planifierRappels() : jamais deux planifications en même temps
export function planifierRdvRappels(rdvs: RdvRappel[]) {
  enCours = enCours.then(() => planifierRdv(rdvs));
  return enCours;
}

// Pour l'écran d'accueil : recharge les rdv et replanifie
export async function replanifierRdv() {
  try {
    await planifierRdvRappels(await listerRendezVousAvecRepli());
  } catch {
    // serveur injoignable : on ne touche à rien
  }
}

// ---------------------------------------------------------------------
//  Nettoyage / replanification
// ---------------------------------------------------------------------
// Vide les notifications planifiées et les statuts (déconnexion, accès refusé). Garde les réglages.
export async function viderRappels() {
  try {
    await Notifications.cancelAllScheduledNotificationsAsync();
    const m = await lire();
    await ecrire({ reglages: m.reglages, statuts: {}, patientsActifs: [] });
  } catch {
    // rien à nettoyer
  }
}

// À appeler quand seuls les réglages changent
export async function replanifier() {
  try {
    await planifierRappels([]);
  } catch {
    // pas de patient sélectionné / serveur injoignable : on ne touche à rien
  }
}