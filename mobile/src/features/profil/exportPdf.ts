import { formatDate, formatTime } from '@/utils/datetime';

// Export « Mes données » en PDF lisible : la réponse de GET /profile/export est transformée en page HTML
// (libellés en français, dates locales, plus d'identifiants), puis convertie en PDF par expo-print.

type Obj = Record<string, any>;

const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

const NON_RENSEIGNE = '<span class="vide">Non renseigné</span>';
const val = (v: unknown) => (v === null || v === undefined || v === '' ? NON_RENSEIGNE : esc(v));

const dateHeure = (iso?: string | null) => {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : `${formatDate(d)} à ${formatTime(d)}`;
};
const dateSeule = (iso?: string | null) => {
  if (!iso) return null;
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00` : iso); // AAAA-MM-JJ : midi pour éviter un décalage de fuseau
  return Number.isNaN(d.getTime()) ? null : formatDate(d);
};

const humaniser = (s: string) => {
  const t = s.toLowerCase().replace(/_/g, ' ');
  return t.charAt(0).toUpperCase() + t.slice(1);
};
const libelle = (table: Record<string, string>, code?: string | null) =>
  code ? table[code] ?? humaniser(code) : '—';

const STATUT_PRISE = { PRIS: 'Pris', OUBLIE: 'Oublié', REPORTE: 'Reporté', EN_ATTENTE: 'En attente' };
const MOMENT = {
  REVEIL: 'Au réveil', PETIT_DEJ: 'Petit-déjeuner', DEJEUNER: 'Déjeuner',
  DINER: 'Dîner', COUCHER: 'Au coucher', PERSO: 'Heure personnalisée',
};
const TYPE_RAPPEL = { NOTIFICATION: 'Notification', ALARME: 'Alarme', VIBRATION: 'Vibration' };
const SOURCE = { MANUEL: 'Saisie manuelle', ORDONNANCE: 'Depuis une ordonnance' };
const CANAL = { EMAIL: 'E-mail', WHATSAPP: 'WhatsApp' };
const STATUT_PROCHE = { EN_ATTENTE: 'Invitation en attente', ACCEPTE: 'Accepté', ACCEPTEE: 'Accepté', REFUSE: 'Refusé', REFUSEE: 'Refusé' };
const LIEN = { PARENT: 'Parent', CONJOINT: 'Conjoint(e)', ENFANT: 'Enfant', AMI: 'Ami(e)', AUTRE: 'Autre' };
const TYPE_NOTE = { QUESTION: 'Question pour le médecin', MEMO: 'Mémo' };
const TYPE_NOTIF = { RAPPEL: 'Rappel', OUBLI: 'Oubli', STOCK_FAIBLE: 'Stock faible', INTERACTION: 'Interaction' };
const ESPACE = { PATIENT: 'Patient', AIDANT: 'Aidant' };

const oui = (b: unknown) => (b ? 'Oui' : 'Non');

const ligne = (label: string, valeur: string) =>
  `<tr><td class="k">${esc(label)}</td><td>${valeur}</td></tr>`;
const tableauInfos = (lignes: string[]) => `<table class="infos">${lignes.join('')}</table>`;

const tableau = (entetes: string[], rows: string[][]) =>
  `<table class="liste"><thead><tr>${entetes.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows
    .map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`)
    .join('')}</tbody></table>`;

const vide = (texte: string) => `<p class="vide">${esc(texte)}</p>`;

function sectionPatient(p: Obj, titre: string): string {
  const traitements: Obj[] = p.traitements ?? [];
  const nomTraitement = (id: string) => {
    const t = traitements.find((x) => x.id === id);
    return t ? `${t.medicament}${t.dosage ? ` ${t.dosage}` : ''}` : 'Traitement supprimé';
  };
  const medecinNom = (id?: string | null) => (p.medecins ?? []).find((m: Obj) => m.id === id)?.nom;
  const h = p.habitudes_repas ?? {};

  const blocTraitements = traitements.length
    ? traitements
        .map((t) => {
          const rappels: Obj[] = t.rappels ?? [];
          return `<div class="carte">
            <div class="carte-titre">${esc(t.medicament)}${t.dosage ? ` ${esc(t.dosage)}` : ''}</div>
            ${tableauInfos([
              ligne('Substance (DCI)', val(t.dci)),
              ligne('Forme', val(t.forme)),
              ligne('Fréquence', val(t.frequence)),
              ligne('Durée', t.duree_jours ? `${esc(t.duree_jours)} jour${t.duree_jours > 1 ? 's' : ''}` : NON_RENSEIGNE),
              ligne('Début', val(dateSeule(t.date_debut))),
              ligne('Quantité par prise', val(t.quantite_par_prise)),
              ligne('Stock restant', t.stock_restant === null ? NON_RENSEIGNE : `${esc(t.stock_restant)} (alerte sous ${esc(t.seuil_stock_faible)})`),
              ligne('Origine', esc(libelle(SOURCE, t.source))),
              ligne('Instruction', val(t.instruction)),
            ])}
            ${
              rappels.length
                ? tableau(
                    ['Moment', 'Heure', 'Type de rappel', 'Actif'],
                    rappels.map((r) => [esc(libelle(MOMENT, r.moment)), esc(r.heure), esc(libelle(TYPE_RAPPEL, r.type)), oui(r.actif)]),
                  )
                : vide('Aucun rappel programmé.')
            }
          </div>`;
        })
        .join('')
    : vide('Aucun traitement enregistré.');

  const prises: Obj[] = [...(p.prises ?? [])].sort((a, b) => String(b.date_prevue).localeCompare(String(a.date_prevue)));
  const nbPris = prises.filter((x) => x.statut === 'PRIS').length;
  const nbOublie = prises.filter((x) => x.statut === 'OUBLIE').length;

  return `<h2>${esc(titre)}</h2>

  <h3>Informations personnelles</h3>
  ${tableauInfos([
    ligne('Prénom', val(p.prenom)),
    ligne('Nom', val(p.nom)),
    ligne('Date de naissance', dateSeule(p.date_naissance) ? esc(dateSeule(p.date_naissance)) : NON_RENSEIGNE),
    ligne('Maladies chroniques', val(p.maladies_chroniques)),
    ligne('Allergies', val(p.allergies)),
    ligne('Téléphone', val(p.telephone)),
    ligne('Adresse', val(p.adresse)),
    ligne('Fiche créée le', esc(dateHeure(p.created_at))),
  ])}

  <h3>Habitudes de repas</h3>
  ${tableauInfos([
    ligne('Réveil', val(h.reveil)),
    ligne('Petit-déjeuner', val(h.petit_dejeuner)),
    ligne('Déjeuner', val(h.dejeuner)),
    ligne('Dîner', val(h.diner)),
    ligne('Coucher', val(h.coucher)),
  ])}

  <h3>Médecins</h3>
  ${
    (p.medecins ?? []).length
      ? tableau(['Nom', 'Spécialité', 'Téléphone', 'Adresse'], p.medecins.map((m: Obj) => [esc(m.nom), val(m.specialite), val(m.telephone), val(m.adresse)]))
      : vide('Aucun médecin enregistré.')
  }

  <h3>Ordonnances</h3>
  ${
    (p.ordonnances ?? []).length
      ? tableau(
          ['Titre', 'Médecin', 'Émise le', 'Expire le', 'Photo'],
          p.ordonnances.map((o: Obj) => [
            val(o.titre), val(medecinNom(o.medecin_id)),
            val(dateSeule(o.date_emission)), val(dateSeule(o.date_expiration)), oui(o.a_une_photo),
          ]),
        )
      : vide('Aucune ordonnance enregistrée.')
  }

  <h3>Traitements</h3>
  ${blocTraitements}

  <h3>Historique des prises</h3>
  ${
    prises.length
      ? `<p class="resume">${prises.length} prise${prises.length > 1 ? 's' : ''} · ${nbPris} pris · ${nbOublie} oublié${nbOublie > 1 ? 's' : ''}</p>` +
        tableau(
          ['Médicament', 'Prévue le', 'Statut', 'Confirmée le'],
          prises.map((x) => [
            esc(nomTraitement(x.traitement_id)),
            esc(dateHeure(x.date_prevue)),
            `<b class="st-${esc(String(x.statut).toLowerCase())}">${esc(libelle(STATUT_PRISE, x.statut))}</b>${
              x.statut === 'REPORTE' && x.reporte_jusqua ? `<br><span class="vide">jusqu’à ${esc(dateHeure(x.reporte_jusqua))}</span>` : ''
            }`,
            x.date_confirmation ? esc(dateHeure(x.date_confirmation)) : '—',
          ]),
        )
      : vide('Aucune prise enregistrée.')
  }

  <h3>Rendez-vous</h3>
  ${
    (p.rendez_vous ?? []).length
      ? tableau(
          ['Date', 'Médecin', 'Lieu', 'Notes', 'Rappel'],
          p.rendez_vous.map((r: Obj) => [esc(dateHeure(r.date_rdv)), val(medecinNom(r.medecin_id)), val(r.lieu), val(r.notes), oui(r.rappel_actif)]),
        )
      : vide('Aucun rendez-vous.')
  }

  <h3>Notes</h3>
  ${
    (p.notes ?? []).length
      ? tableau(['Date', 'Type', 'Contenu'], p.notes.map((n: Obj) => [esc(dateHeure(n.date_creation)), esc(libelle(TYPE_NOTE, n.type)), esc(n.contenu)]))
      : vide('Aucune note.')
  }

  <h3>Notifications reçues</h3>
  ${
    (p.notifications ?? []).length
      ? tableau(['Date', 'Type', 'Message'], p.notifications.map((n: Obj) => [esc(dateHeure(n.date_envoi)), esc(libelle(TYPE_NOTIF, n.type)), esc(n.message)]))
      : vide('Aucune notification.')
  }

  <h3>Proches prévenus</h3>
  ${
    (p.proches_prevenus ?? []).length
      ? tableau(
          ['Prénom', 'Relation', 'Contact', 'Canal', 'Statut'],
          p.proches_prevenus.map((x: Obj) => [
            esc(x.prenom), esc(libelle(LIEN, x.relation) === '—' ? x.relation ?? '—' : libelle(LIEN, x.relation)),
            esc(x.contact), esc(libelle(CANAL, x.canal)), esc(libelle(STATUT_PROCHE, x.statut)),
          ]),
        )
      : vide('Aucun proche prévenu.')
  }`;
}

// Page HTML complète, convertie en PDF par expo-print.
export function exportDonneesHtml(data: Obj): string {
  const compte: Obj = data.compte ?? {};
  const notif: Obj | null = data.parametres_notifications ?? null;
  const espaces: Obj[] = data.espaces ?? [];

  const sections: string[] = [];
  if (data.espace === 'AIDANT') {
    const personnes: Obj[] = data.personnes_accompagnees ?? [];
    sections.push(
      personnes.length
        ? personnes
            .map((p) => sectionPatient(p, `Personne accompagnée : ${[p.prenom, p.nom !== p.prenom ? p.nom : ''].filter(Boolean).join(' ')} (${libelle(LIEN, p.lien)})`))
            .join('<div class="saut"></div>')
        : `<h2>Personnes accompagnées</h2>${vide('Vous n’accompagnez encore personne.')}`,
    );
  } else {
    sections.push(data.patient ? sectionPatient(data.patient, 'Mon espace patient') : `<h2>Mon espace patient</h2>${vide('Aucune fiche patient.')}`);
  }

  return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8" />
<style>
  body { font-family: -apple-system, Helvetica, Arial, sans-serif; color:#0F172A; padding:28px; font-size:12px; }
  h1 { font-size:22px; margin:0 0 4px; } h1 span { color:#0B8DC4; }
  h2 { font-size:16px; margin:26px 0 6px; padding-bottom:6px; border-bottom:2px solid #0B8DC4; }
  h3 { font-size:13px; margin:18px 0 6px; color:#0B8DC4; page-break-after:avoid; }
  .muted, .vide { color:#64748B; font-size:10px; } .resume { color:#475569; margin:0 0 6px; }
  table { width:100%; border-collapse:collapse; } tr { page-break-inside:avoid; }
  .infos td { padding:4px 0; vertical-align:top; } .infos td.k { width:38%; color:#64748B; }
  .liste th { text-align:left; background:#F1F5F9; padding:6px; font-size:10px; color:#475569; }
  .liste td { padding:6px; border-bottom:1px solid #E2E8F0; vertical-align:top; }
  .carte { border:1px solid #E2E8F0; border-radius:8px; padding:10px; margin-bottom:10px; page-break-inside:avoid; }
  .carte-titre { font-size:13px; font-weight:700; margin-bottom:6px; }
  .st-pris { color:#1F7A4D; } .st-oublie { color:#B91C1C; } .st-reporte { color:#B45309; } .st-en_attente { color:#64748B; }
  .saut { page-break-after:always; }
  .foot { margin-top:28px; padding-top:10px; border-top:1px solid #CBD5E1; color:#94A3B8; font-size:9px; }
</style></head><body>
  <h1>1 sur 1<span> Ma santé</span></h1>
  <div class="muted">Export de mes données · généré le ${esc(dateHeure(data.exporte_le))} · espace ${esc(libelle(ESPACE, data.espace))}</div>

  <h2>Mon compte</h2>
  ${tableauInfos([
    ligne('Nom d’utilisateur', val(compte.nom_util)),
    ligne('Prénom', val(compte.prenom)),
    ligne('E-mail', val(compte.email)),
    ligne('Compte créé le', esc(dateHeure(compte.created_at))),
    ligne('Espaces', espaces.length ? espaces.map((e) => esc(libelle(ESPACE, e.role))).join(', ') : '—'),
  ])}

  <h3>Paramètres de notifications</h3>
  ${
    notif
      ? tableauInfos([
          ligne('Rappels de prise', oui(notif.rappels_prise)),
          ligne('Son et vibration', oui(notif.son_vibration)),
          ligne('Résumé quotidien', oui(notif.resume_quotidien)),
          ligne('Délai entre deux relances', `${esc(notif.delai_relance_min)} min`),
          ligne('Nombre de rappels', esc(notif.nombre_rappels)),
          ligne('Alerte aux proches après', notif.seuil_oublis ? `${esc(notif.seuil_oublis)} oublis` : 'Désactivée'),
          ligne('Partage avec les proches', oui(notif.partage_proches)),
        ])
      : vide('Aucun paramètre enregistré.')
  }

  ${sections.join('')}

  <div class="foot">Document personnel contenant des données de santé : ne le partagez qu’avec des personnes de confiance.</div>
</body></html>`;
}