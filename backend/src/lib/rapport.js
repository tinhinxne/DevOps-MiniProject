// Rapport médical d'observance (GET /medical/rapport) : ce que le patient ou l'aidant montre au médecin.
// Les doses sont calculées comme dans GET /prises/historique (un jour de traitement x un rappel = une dose),
// puis comparées aux prises enregistrées. Mêmes constantes que routes/prises.js : à garder identiques.
const FUSEAU_RAPPELS = 'Africa/Algiers';
const DELAI_GRACE_MIN = 120;
const JOURS_DEFAUT = 30;
const JOURS_MAX = 90;
const NB_SEMAINES_MAX = 4;
const MS_JOUR = 24 * 3600 * 1000;

// Une ligne par dose prévue sur la période, avec son état final :
//  PRIS / OUBLIE = état enregistré ; REPORTE = report encore en cours ;
//  EN_ATTENTE = dose récente (délai de grâce) ; sans réponse après le délai de grâce = OUBLIE.
async function lireDoses(db, patientId, fin, jours) {
  const { rows } = await db.query(
    `WITH doses AS (
       SELECT t.id AS traitement_id,
              ((j::date + r.heure) AT TIME ZONE $4) AS date_prevue
         FROM traitement t
         JOIN rappel r ON r.traitement_id = t.id
        CROSS JOIN LATERAL generate_series(
                t.date_debut::timestamp,
                (t.date_debut + (COALESCE(t.duree_jours, 1) - 1))::timestamp,
                interval '1 day') AS j
            WHERE t.patient_id = $1
          AND (j::date - t.date_debut) % (CASE t.frequence
                WHEN '1 jour sur 2' THEN 2
                WHEN 'Chaque semaine' THEN 7
                ELSE 1
              END) = 0
     )
     SELECT d.traitement_id, m.nom_commercial AS nom, COALESCE(t.dosage, m.dosage) AS dosage,
            t.stock_restant, t.seuil_stock_faible, d.date_prevue,
            CASE
              WHEN p.statut IN ('PRIS', 'OUBLIE') THEN p.statut::text
              WHEN GREATEST(d.date_prevue, COALESCE(p.reporte_jusqua, d.date_prevue))
                     > $2::timestamptz - make_interval(mins => $5)
                THEN CASE WHEN p.statut = 'REPORTE' THEN 'REPORTE' ELSE 'EN_ATTENTE' END
              ELSE 'OUBLIE'
            END AS statut
       FROM doses d
       JOIN traitement t ON t.id = d.traitement_id
       JOIN medicament m ON m.id = t.medicament_id
       LEFT JOIN prise p
              ON p.traitement_id = d.traitement_id AND p.date_prevue = d.date_prevue
      WHERE d.date_prevue >= $2::timestamptz - make_interval(days => $3)
        AND (d.date_prevue < $2::timestamptz OR p.statut IN ('PRIS', 'OUBLIE', 'REPORTE'))
      ORDER BY d.date_prevue, m.nom_commercial`,
    [patientId, fin.toISOString(), jours, FUSEAU_RAPPELS, DELAI_GRACE_MIN],
  );
  return rows;
}

// observance = PRIS / (PRIS + OUBLIE), en % (null s'il n'y a rien à comparer)
const taux = (pris, oublis) => (pris + oublis > 0 ? Math.round((100 * pris) / (pris + oublis)) : null);
const plur = (n, singulier, pluriel = `${singulier}s`) => (n > 1 ? pluriel : singulier);

function compter(doses) {
  const c = { pris: 0, oublis: 0, reportes: 0, enAttente: 0 };
  for (const d of doses) {
    if (d.statut === 'PRIS') c.pris += 1;
    else if (d.statut === 'OUBLIE') c.oublis += 1;
    else if (d.statut === 'REPORTE') c.reportes += 1;
    else c.enAttente += 1;
  }
  return { ...c, prevues: doses.length, tauxObservance: taux(c.pris, c.oublis) };
}

function resumeTexte(tauxObservance) {
  if (tauxObservance === null) return 'Aucune prise à évaluer sur la période.';
  if (tauxObservance >= 90) return 'Bonne observance globale.';
  if (tauxObservance >= 75) return 'Observance correcte, avec quelques oublis.';
  return 'Observance insuffisante : à aborder avec le médecin.';
}

// Fonction pure (sans accès base) : facile à tester.
function construireRapport({ patient, medecins, doses, fin, jours }) {
  const finMs = fin.getTime();
  const debutMs = finMs - jours * MS_JOUR;

  const parTraitement = new Map();
  for (const d of doses) {
    if (!parTraitement.has(d.traitement_id)) parTraitement.set(d.traitement_id, []);
    parTraitement.get(d.traitement_id).push(d);
  }
  const traitements = [...parTraitement.entries()]
    .map(([id, ds]) => ({
      id,
      nom: ds[0].nom,
      dosage: ds[0].dosage ?? null,
      stockRestant: ds[0].stock_restant ?? null,
      seuilStockFaible: ds[0].seuil_stock_faible ?? null,
      ...compter(ds),
    }))
    .sort((a, b) => b.oublis - a.oublis || a.nom.localeCompare(b.nom, 'fr'));

  // Évolution : au plus 4 blocs de 7 jours, du plus ancien au plus récent, le dernier finissant maintenant
  const nbSemaines = Math.min(NB_SEMAINES_MAX, Math.floor(jours / 7));
  const semaines = [];
  for (let k = 0; k < nbSemaines; k += 1) {
    const dMs = finMs - (nbSemaines - k) * 7 * MS_JOUR;
    const fMs = dMs + 7 * MS_JOUR;
    const c = compter(doses.filter((d) => {
      const t = new Date(d.date_prevue).getTime();
      return t >= dMs && t < fMs;
    }));
    semaines.push({
      debut: new Date(dMs).toISOString(),
      fin: new Date(fMs).toISOString(),
      pris: c.pris,
      oublis: c.oublis,
      tauxObservance: c.tauxObservance,
    });
  }

  const pointsAttention = [];
  for (const t of traitements.filter((x) => x.oublis > 0).slice(0, 5)) {
    pointsAttention.push(
      `${t.nom}${t.dosage ? ` ${t.dosage}` : ''} : ${t.oublis} `
      + `${plur(t.oublis, 'prise oubliée', 'prises oubliées')} `
      + `sur ${t.pris + t.oublis} (observance ${t.tauxObservance} %).`,
    );
  }
  for (const t of traitements) {
    if (t.stockRestant !== null && t.seuilStockFaible !== null && t.stockRestant <= t.seuilStockFaible) {
      pointsAttention.push(`Stock faible : ${t.nom} (${t.stockRestant} ${plur(t.stockRestant, 'restant')}).`);
    }
  }

  const stats = compter(doses);
  return {
    patient: {
      id: patient.id,
      prenom: patient.prenom,
      nom: patient.nom,
      dateNaissance: patient.date_naissance ?? null,
      maladiesChroniques: patient.maladies_chroniques ?? null,
      allergies: patient.allergies ?? null,
    },
    medecins: medecins.map((m) => ({ id: m.id, nom: m.nom, specialite: m.specialite ?? null })),
    periode: { jours, debut: new Date(debutMs).toISOString(), fin: fin.toISOString() },
    genereLe: fin.toISOString(),
    stats,
    resume: resumeTexte(stats.tauxObservance),
    // le stock sert aux points d'attention ci-dessus, il n'est pas exposé tel quel
    traitements: traitements.map((t) => {
      const sortie = { ...t };
      delete sortie.stockRestant;
      delete sortie.seuilStockFaible;
      return sortie;
    }),
    semaines,
    pointsAttention,
  };
}

module.exports = { JOURS_DEFAUT, JOURS_MAX, lireDoses, construireRapport, taux };