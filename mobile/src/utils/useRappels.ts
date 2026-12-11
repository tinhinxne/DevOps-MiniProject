import { useCallback, useMemo, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { ApiError, listerTraitements } from './api';
import { enregistrerPrise } from './prises';
import type { TraitementApi } from './api';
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

// Charge les traitements + statuts à chaque retour sur l'écran, re-planifie les
// notifications et met l'heure à jour toutes les 30 s (une prise passe alors « À confirmer »).
export function useDoses() {
  const [traitements, setTraitements] = useState<TraitementApi[]>([]);
  const [statuts, setStatuts] = useState<Statuts>({});
  const [now, setNow] = useState(() => new Date());

  const recharger = useCallback(async () => {
    try {
      const t = await listerTraitements();
      setTraitements(t);
      setStatuts(await lireStatuts());
      await planifierRappels(t);
    } catch (e) {
      // token expiré ou patient non autorisé : on ne garde aucun rappel de ce compte
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
        await viderRappels();
        setTraitements([]);
        setStatuts({});
      }
      // sinon : pas de patient sélectionné ou serveur injoignable, on ne touche à rien
    }
    setNow(new Date());
  }, []);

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
    return [...dosesDuJour(traitements, hier), ...dosesDuJour(traitements, now)].map((d) => ({
      ...d,
      ...etatDose(d, statuts[d.key], now),
    }));
  }, [traitements, statuts, now]);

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
        await enregistrerPrise({
          traitementId: dose.traitementId,
          datePrevue: dose.date.toISOString(),
          statut,
          ...(statut === 'REPORTE'
            ? { reporteJusqua: (reporteJusqua ?? new Date(Date.now() + delai * 60000)).toISOString() }
            : {}),
        });
      } catch (e) {
        console.log('Synchronisation de la prise impossible', e);
      }
    },
    [agirLocal],
  );

  return { traitements, doses, recentes, nbEnAttente, agir, agirLocal };
}