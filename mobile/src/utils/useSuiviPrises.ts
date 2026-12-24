import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';

import { colors } from '@/theme';
import { ApiError, getMode, getSelectedPatient } from '@/utils/api';
import type { Mode, SelectedPatient } from '@/utils/api';
import { enregistrerPrise, listerPrises } from '@/utils/prises';
import type { PriseServeur } from '@/utils/prises';
import { avecRepli, lirePrisesLocal, enregistrerPriseLocale } from '@/db/sync';
import {
  dosesDuJour,
  etatDose,
  lireReglages,
  lireStatuts,
  REGLAGES_DEFAUT,
} from '@/utils/rappels';
import type { Dose, DoseEtat, StatutSaisi, Statuts } from '@/utils/rappels';
import { useDoses } from '@/utils/useRappels';

type Entree = Statuts[string];

export type DoseSuivi = DoseEtat & {
  confirmeLe?: Date; // quand la prise a été confirmée
  medColor: string;
};

const COULEURS = [colors.success, colors.warning, colors.violet, colors.brand];

// Suivi des prises d'une journée, pour le patient comme pour l'aidant :
// les prises prévues viennent des traitements, leur état vient du serveur
// (et, à défaut, de ce que le téléphone a enregistré hors ligne).
export function useSuiviPrises(date: Date) {
  // agirLocal : cet écran envoie lui-même la prise au serveur (avec ses messages d'erreur)
  const { traitements, nbEnAttente, agirLocal: agir } = useDoses();

  const [mode, setMode] = useState<Mode>('patient');
  const [patient, setPatient] = useState<SelectedPatient | null>(null);
  const [prises, setPrises] = useState<PriseServeur[]>([]);
  const [derniereConfirmation, setDerniereConfirmation] = useState<Date | null>(null);
  const [statutsLocaux, setStatutsLocaux] = useState<Statuts>({});
  const [delaiReport, setDelaiReport] = useState(REGLAGES_DEFAUT.delai);
  const [now, setNow] = useState(() => new Date());
  const [message, setMessage] = useState<string | null>(null);
  const [enCours, setEnCours] = useState<string | null>(null);

  const chargerServeur = useCallback(
    
    async (p: SelectedPatient | null) => {
      if (!p) {
        setPrises([]);
        setDerniereConfirmation(null);
        return;
      }
      const debut = new Date(date);
      debut.setHours(0, 0, 0, 0);
      const fin = new Date(debut);
      fin.setDate(fin.getDate() + 1);
      try {
        console.log('chargerServeur patient:', p?.id, 'date:', date.toISOString());
        const r = await avecRepli(
  () => listerPrises(p.id, debut, fin),
  () => lirePrisesLocal(p.id, debut, fin),
);
        setPrises(r.prises);
        setDerniereConfirmation(r.derniereConfirmation ? new Date(r.derniereConfirmation) : null);
        setMessage(null);
      } catch (e) {
        setPrises([]);
        setMessage(e instanceof ApiError ? e.message : 'Impossible de charger les prises.');
      }
    },
    [date],
  );

  // À chaque retour sur l'écran (ou changement de jour) : mode, patient, statuts locaux, prises du serveur.
  useFocusEffect(
    useCallback(() => {
      let actif = true;
      (async () => {
        const [m, p] = await Promise.all([getMode(), getSelectedPatient()]);
        if (!actif) return;
        setMode(m);
        setPatient(p);
        try {
          setStatutsLocaux(await lireStatuts());
          setDelaiReport((await lireReglages()).delai);
        } catch {
          // pas de stockage local (ex. navigateur) : on s'appuie sur le serveur
        }
        await chargerServeur(p);
        if (actif) setNow(new Date());
      })();
      const id = setInterval(() => setNow(new Date()), 30000);
      return () => {
        actif = false;
        clearInterval(id);
      };
    }, [chargerServeur]),
  );

  const doses: DoseSuivi[] = useMemo(
    () =>
      dosesDuJour(traitements, date).map((d) => {
        const srv = prises.find(
          (p) =>
            p.traitementId === d.traitementId && new Date(p.datePrevue).getTime() === d.date.getTime(),
        );
        // le serveur fait foi ; sans ligne serveur, on garde ce que le téléphone a noté
        const entree: Entree | undefined =
          srv && srv.statut !== 'EN_ATTENTE'
            ? {
                statut: srv.statut,
                jour: d.jour,
                le: srv.confirmeLe ?? srv.datePrevue,
                reporteJusqua: srv.reporteJusqua ?? undefined,
              }
            : statutsLocaux[d.key];
        const index = Math.max(0, traitements.findIndex((t) => t.id === d.traitementId));
        return {
          ...d,
          ...etatDose(d, entree, now),
          confirmeLe: entree?.statut === 'PRIS' ? new Date(entree.le) : undefined,
          medColor: COULEURS[index % COULEURS.length],
        };
      }),
    [traitements, date, prises, statutsLocaux, now],
  );

  // Confirmer / reporter / signaler un oubli : téléphone d'abord (annule les relances), puis serveur.
  const agirSurDose = useCallback(
    async (dose: Dose, statut: StatutSaisi) => {
      setEnCours(dose.key);
      setMessage(null);
      try {
        await agir(dose, statut);
        setStatutsLocaux(await lireStatuts());
      } catch (e) {
  console.log('agirLocal a échoué:', e);   // ← temporaire
}
      try {
        await enregistrerPriseLocale({
          traitementId: dose.traitementId,
          datePrevue: dose.date.toISOString(),
          statut,
          ...(statut === 'REPORTE'
            ? { reporteJusqua: new Date(Date.now() + delaiReport * 60000).toISOString() }
            : {}),
        });
        await chargerServeur(patient);
      } catch (e) {
        setMessage(e instanceof ApiError ? e.message : 'Enregistrement impossible, réessayez.');
      } finally {
        setEnCours(null);
        setNow(new Date());
      }
    },
    [agir, chargerServeur, delaiReport, patient],
  );
  console.log('SUIVI', {
    nbTraitements: traitements.length,
    date: date.toString(),
    nbDoses: doses.length,
    patient: patient?.id,
    mode,
  });

  return {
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
  };
}