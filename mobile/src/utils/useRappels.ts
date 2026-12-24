import { useCallback, useMemo, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { ApiError, getSelectedPatient, listerTraitements } from './api';

import type { TraitementApi } from './api';
import { avecRepli, enregistrerPriseLocale, lirePrisesLocal, lireTraitementsLocal } from '@/db/sync';
import type { PriseServeur } from './prises';
import {
  definirStatut,
  dosesDuJour,
  etatDose,
  lireReglages,
  lireStatuts,
  planifierRappels,
  viderRappels,
  ymdLocal,
} from './rappels';
import type { Dose, DoseEtat, StatutSaisi, Statuts } from './rappels';
type Entree = Statuts[string];

// Charge les traitements + statuts à chaque retour sur l'écran, re-planifie les
// notifications et met l'heure à jour toutes les 30 s (une prise passe alors « À confirmer »).
export function useDoses() {
  const [traitements, setTraitements] = useState<TraitementApi[]>([]);
  const [statuts, setStatuts] = useState<Statuts>({});
  const [now, setNow] = useState(() => new Date());
  const [prises, setPrises] = useState<PriseServeur[]>([]);

const chargerPrisesLocales = useCallback(async () => {
  try {
    const p = await getSelectedPatient();
    if (!p) return;
    const debut = new Date();
    debut.setHours(0, 0, 0, 0);
    debut.setDate(debut.getDate() - 1);
    const fin = new Date();
    fin.setHours(0, 0, 0, 0);
    fin.setDate(fin.getDate() + 2);
    setPrises((await lirePrisesLocal(p.id, debut, fin)).prises);
  } catch {
    // pas de base locale (ex. navigateur)
  }
}, []);

  const recharger = useCallback(async () => {
    try {
      const p = await getSelectedPatient();
if (!p) return; // pas de patient sélectionné : on ne touche à rien (comme avant)
const t = await avecRepli(
  () => listerTraitements(p.id),
  () => lireTraitementsLocal(p.id),
);
    setTraitements(t);
      setStatuts(await lireStatuts());
      await chargerPrisesLocales();
      await planifierRappels(t);
    } catch (e) {
       console.log('recharger:', e); 
      // token expiré ou patient non autorisé : on ne garde aucun rappel de ce compte
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
        await viderRappels();
        setTraitements([]);
        setStatuts({});
      }
      // sinon : pas de patient sélectionné ou serveur injoignable, on ne touche à rien
    }
    setNow(new Date());
  }, [chargerPrisesLocales]);

  useFocusEffect(
    useCallback(() => {
      recharger();
      const id = setInterval(() => setNow(new Date()), 30000);
      return () => clearInterval(id);
    }, [recharger]),
  );

  // hier + aujourd'hui (hier : pour ne pas perdre une prise jamais confirmée)
  const recentes: DoseEtat[] = useMemo(() => {
  const hier = new Date(now);
  hier.setDate(hier.getDate() - 1);
  return [...dosesDuJour(traitements, hier), ...dosesDuJour(traitements, now)].map((d) => {
    const srv = prises.find(
      (p) => p.traitementId === d.traitementId && new Date(p.datePrevue).getTime() === d.date.getTime(),
    );
    const entree: Entree | undefined =
      srv && srv.statut !== 'EN_ATTENTE'
        ? {
            statut: srv.statut,
            jour: d.jour,
            le: srv.confirmeLe ?? srv.datePrevue,
            reporteJusqua: srv.reporteJusqua ?? undefined,
          }
        : statuts[d.key];
    return { ...d, ...etatDose(d, entree, now) };
  });
}, [traitements, statuts, prises, now]);

  const aujourdhui = ymdLocal(now);
  const doses = useMemo(() => recentes.filter((d) => d.jour === aujourdhui), [recentes, aujourdhui]);
  const nbEnAttente = recentes.filter((d) => d.etat === 'EN_ATTENTE').length;

  // Téléphone seulement : note le statut en local et annule les relances de cette prise
  // reporteJusqua : jusqu'à quand reporter (statut REPORTE), sinon le délai des réglages
  const agirLocal = useCallback(
    async (dose: Dose, statut: StatutSaisi, reporteJusqua?: Date) => {
      await definirStatut(dose, statut, reporteJusqua);
      setStatuts(await lireStatuts());
      setNow(new Date());
      await planifierRappels(traitements);
    },




    [traitements],
  );

  // Téléphone + serveur : l'aidant et le bilan d'observance voient aussi la prise.
  // Si le serveur est injoignable, le statut reste noté sur le téléphone.
  const agir = useCallback(
    async (dose: Dose, statut: StatutSaisi, reporteJusqua?: Date) => {
      try {
        await agirLocal(dose, statut, reporteJusqua);
      } catch {
        // pas de stockage local (ex. navigateur) : on continue avec le serveur
      }
      try {
        let delai = 10;
        try {
          delai = (await lireReglages()).delai;
        } catch {
          // réglages locaux indisponibles : délai par défaut
        }
        await enregistrerPriseLocale({
          traitementId: dose.traitementId,
          datePrevue: dose.date.toISOString(),
          statut,
          ...(statut === 'REPORTE'
            ? { reporteJusqua: (reporteJusqua ?? new Date(Date.now() + delai * 60000)).toISOString() }
            : {}),
        });
        await chargerPrisesLocales();
      } catch (e) {
        console.log('Synchronisation de la prise impossible', e);
      }
    },
   [agirLocal, chargerPrisesLocales],
  );

  return { traitements, doses, recentes, nbEnAttente, agir, agirLocal };
}