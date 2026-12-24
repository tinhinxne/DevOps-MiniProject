import { formatDate, formatTime } from '@/utils/datetime';
import type { RapportMedical } from '@/utils/rapport';

export const nomComplet = (p: { prenom: string; nom: string }) =>
  p.nom && p.nom !== p.prenom ? `${p.prenom} ${p.nom}` : p.prenom;

// 15/11/2026 – 14/12/2026
export const formaterPeriode = (r: RapportMedical) =>
  `${formatDate(new Date(r.periode.debut))} – ${formatDate(new Date(r.periode.fin))}`;

// 14/12/2026 à 09:30
export const formaterGenere = (r: RapportMedical) => {
  const d = new Date(r.genereLe);
  return `${formatDate(d)} à ${formatTime(d)}`;
};

export const formaterTaux = (taux: number | null) => (taux === null ? '—' : `${taux}%`);

export const plur = (n: number, singulier: string, pluriel = `${singulier}s`) =>
  n > 1 ? pluriel : singulier;

export const detailTraitement = (t: { pris: number; oublis: number }) =>
  `${t.pris} ${plur(t.pris, 'prise')} · ${t.oublis} ${plur(t.oublis, 'oubli')}`;

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

// Page HTML du rapport, convertie en PDF par expo-print.
export function rapportHtml(r: RapportMedical): string {
  const infos = [
    r.patient.dateNaissance && `<b>Date de naissance :</b> ${esc(formatDate(new Date(r.patient.dateNaissance)))}`,
    r.patient.allergies && `<b>Allergies :</b> ${esc(r.patient.allergies)}`,
    r.patient.maladiesChroniques && `<b>Maladies chroniques :</b> ${esc(r.patient.maladiesChroniques)}`,
    r.medecins.length > 0 &&
      `<b>${plur(r.medecins.length, 'Médecin')} :</b> ${esc(
        r.medecins.map((m) => (m.specialite ? `${m.nom} (${m.specialite})` : m.nom)).join(', '),
      )}`,
  ].filter(Boolean);

  const traitements = r.traitements.length
    ? r.traitements
        .map(
          (t) => `<div class="trait">
            <div class="row"><b>${esc(t.nom)}${t.dosage ? ` ${esc(t.dosage)}` : ''}</b><b class="teal">${formaterTaux(t.tauxObservance)}</b></div>
            <div class="muted">${esc(detailTraitement(t))}</div>
            <div class="track"><div class="fill" style="width:${t.tauxObservance ?? 0}%"></div></div>
          </div>`,
        )
        .join('')
    : '<p class="muted">Aucun traitement avec des prises prévues sur la période.</p>';

  const semaines = r.semaines.length
    ? `<h2>Évolution sur les ${r.semaines.length} ${plur(r.semaines.length, 'dernière semaine', 'dernières semaines')}</h2>
       <div class="weeks">${r.semaines
         .map(
           (w, i) => `<div class="week"><div class="muted">Semaine ${i + 1}</div><b>${formaterTaux(w.tauxObservance)}</b></div>`,
         )
         .join('')}</div>`
    : '';

  const alertes = r.pointsAttention.length
    ? `<ul>${r.pointsAttention.map((a) => `<li>${esc(a)}</li>`).join('')}</ul>`
    : '<p class="muted">Aucun point d’attention sur la période.</p>';

  return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8" />
<style>
  body { font-family: -apple-system, Helvetica, Arial, sans-serif; color:#0F172A; padding:28px; font-size:12px; }
  h1 { font-size:22px; margin:0; } h1 span { color:#0B8DC4; }
  h2 { font-size:15px; margin:22px 0 10px; }
  .muted { color:#64748B; font-size:10px; } .teal { color:#0E9F8E; }
  .meta p { margin:3px 0; } hr { border:0; border-top:1px solid #CBD5E1; margin:14px 0; }
  .stats { display:flex; gap:8px; } .stat { flex:1; border:1px solid #E2E8F0; border-radius:8px; padding:10px; }
  .stat b { font-size:20px; display:block; } .note { background:#E3F4EC; color:#1F7A4D; border-radius:6px; padding:10px; margin-top:10px; }
  .trait { margin-bottom:12px; page-break-inside:avoid; } .row { display:flex; justify-content:space-between; }
  .track { height:6px; border-radius:3px; background:#E2E8F0; margin-top:5px; overflow:hidden; } .fill { height:6px; background:#0E9F8E; }
  .weeks { display:flex; gap:8px; } .week { flex:1; background:#F1F5F9; border-radius:6px; padding:8px; }
  ul { padding-left:18px; } li { margin-bottom:4px; }
  .foot { margin-top:24px; padding-top:10px; border-top:1px solid #CBD5E1; color:#94A3B8; font-size:9px; display:flex; justify-content:space-between; }
</style></head><body>
  <h1>1 sur 1<span> Ma santé</span></h1>
  <div class="muted">Réalisé par Mon1sur1</div>
  <div class="meta" style="margin-top:12px">
    <p><b>Patient :</b> ${esc(nomComplet(r.patient))}</p>
    ${infos.map((i) => `<p>${i}</p>`).join('')}
    <p><b>Période du rapport :</b> ${esc(formaterPeriode(r))}</p>
    <p><b>Généré le :</b> ${esc(formaterGenere(r))}</p>
  </div>
  <hr />
  <p class="muted">Ce rapport est généré à partir des prises enregistrées dans l’application. Il présente une synthèse de l’observance et ne remplace pas l’avis d’un professionnel de santé.</p>
  <h2>Synthèse de l’observance</h2>
  <div class="stats">
    <div class="stat"><b class="teal">${formaterTaux(r.stats.tauxObservance)}</b><span class="muted">Observance</span></div>
    <div class="stat"><b>${r.stats.pris}</b><span class="muted">Bien prises</span></div>
    <div class="stat"><b>${r.stats.oublis}</b><span class="muted">Oubliées</span></div>
    <div class="stat"><b>${r.stats.reportes}</b><span class="muted">Reportées</span></div>
  </div>
  <div class="note">${esc(r.resume)}</div>
  <h2>Détail des traitements</h2>${traitements}
  ${semaines}
  <hr />
  <h2>Points d’attention pour le médecin</h2>${alertes}
  <div class="foot"><span>Document confidentiel – Données déclarées par le patient</span><b>mon1sur1.app</b></div>
</body></html>`;
}