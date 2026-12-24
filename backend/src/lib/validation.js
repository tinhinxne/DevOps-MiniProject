// Règles de validation côté serveur (les mêmes que dans l'app mobile, utils/validation.ts).
// Chaque fonction renvoie un message d'erreur, ou null si la valeur est valide.

// Lettres latines (avec accents) + lettres arabes
const L = 'A-Za-zÀ-ÖØ-öø-ÿŒœ\\u0600-\\u06FF';

const NOM_RE = new RegExp(`^[${L}]+(?:[ '’-][${L}]+)*$`);
const TEXTE_RE = new RegExp(`^[${L} ,.'’()-]+$`);
const TEXTE_MEDICAL_RE = new RegExp(`^[${L}0-9 ,.'’()/+-]+$`);
const LETTRE_RE = new RegExp(`[${L}]`);
const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;
const TEL_DZ_RE = /^(?:\+213|00213|0)([567]\d{8}|[234]\d{7})$/;

const estTexte = (v) => typeof v === 'string';

// Prénom, nom, lien : uniquement des lettres
function validerNom(valeur, champ) {
  if (!estTexte(valeur) || !valeur.trim()) return `${champ} : champ obligatoire`;
  const v = valeur.trim();
  if (v.length < 2) return `${champ} : 2 caractères minimum`;
  if (v.length > 50) return `${champ} : 50 caractères maximum`;
  if (!NOM_RE.test(v)) return `${champ} : uniquement des lettres`;
  return null;
}

// Nom du médecin, spécialité : lettres + , . ' - ( )
function validerTexte(valeur, champ, obligatoire = false) {
  if (valeur === null || valeur === undefined || (estTexte(valeur) && !valeur.trim())) {
    return obligatoire ? `${champ} : champ obligatoire` : null;
  }
  if (!estTexte(valeur)) return `${champ} : texte attendu`;
  const v = valeur.trim();
  if (v.length > 100) return `${champ} : 100 caractères maximum`;
  if (!TEXTE_RE.test(v) || !LETTRE_RE.test(v)) return `${champ} : uniquement des lettres`;
  return null;
}

// Maladies, allergies : lettres + chiffres (ex. « Diabète type 2 »)
function validerTexteMedical(valeur, champ) {
  if (valeur === null || valeur === undefined || (estTexte(valeur) && !valeur.trim())) return null;
  if (!estTexte(valeur)) return `${champ} : texte attendu`;
  const v = valeur.trim();
  if (v.length > 1000) return `${champ} : 1000 caractères maximum`;
  if (!TEXTE_MEDICAL_RE.test(v) || !LETTRE_RE.test(v)) {
    return `${champ} : lettres et chiffres uniquement`;
  }
  return null;
}

// Pseudo : 3 à 20 caractères, au moins une lettre, un chiffre et un symbole (. _ -)
function validerPseudo(valeur) {
  if (!estTexte(valeur)) return "Nom d'utilisateur requis";
  const v = valeur.trim();
  if (!/^[A-Za-z0-9._-]{3,20}$/.test(v)) {
    return "Nom d'utilisateur : 3 à 20 caractères (lettres, chiffres, . _ -)";
  }
  if (!/[A-Za-z]/.test(v) || !/\d/.test(v) || !/[._-]/.test(v)) {
    return "Nom d'utilisateur : au moins une lettre, un chiffre et un symbole (. _ -)";
  }
  return null;
}

function validerEmail(valeur) {
  if (!estTexte(valeur) || !valeur.trim()) return 'Email requis';
  const v = valeur.trim();
  if (v.length > 254 || v.includes('..') || !EMAIL_RE.test(v)) return 'Email invalide';
  return null;
}

// Téléphone algérien (facultatif) : 05/06/07 + 8 chiffres, 02/03/04 + 7 chiffres, ou +213
function validerTelephone(valeur) {
  if (valeur === null || valeur === undefined || valeur === '') return null;
  if (!estTexte(valeur) || !TEL_DZ_RE.test(valeur.replace(/[\s.-]/g, ''))) {
    return 'Numéro de téléphone algérien invalide';
  }
  return null;
}

// Format enregistré : +213XXXXXXXXX
function normaliserTelephone(valeur) {
  if (!estTexte(valeur) || !valeur.trim()) return null;
  const m = valeur.replace(/[\s.-]/g, '').match(TEL_DZ_RE);
  return m ? `+213${m[1]}` : valeur.trim();
}

// Date de naissance AAAA-MM-JJ (facultative) : doit exister, pas dans le futur, pas avant 1900
function validerDateNaissance(valeur) {
  if (valeur === null || valeur === undefined || valeur === '') return null;
  const m = estTexte(valeur) && valeur.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return 'Date de naissance invalide (AAAA-MM-JJ)';
  const [a, mo, j] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const d = new Date(Date.UTC(a, mo - 1, j));
  if (d.getUTCFullYear() !== a || d.getUTCMonth() !== mo - 1 || d.getUTCDate() !== j) {
    return "Date de naissance : cette date n'existe pas";
  }
  if (a < 1900) return 'Date de naissance trop ancienne';
  if (valeur > new Date().toISOString().slice(0, 10)) {
    return 'La date de naissance ne peut pas être dans le futur';
  }
  return null;
}

module.exports = {
  validerNom,
  validerTexte,
  validerTexteMedical,
  validerPseudo,
  validerEmail,
  validerTelephone,
  normaliserTelephone,
  validerDateNaissance,
};