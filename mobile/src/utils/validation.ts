// Règles de validation partagées par les formulaires du profil

// Lettres latines (avec accents) + lettres arabes
const L = "A-Za-zÀ-ÖØ-öø-ÿŒœ\\u0600-\\u06FF";

// Prénom / nom / lien : des lettres, éventuellement séparées par un espace, un tiret ou une apostrophe
const NOM_RE = new RegExp(`^[${L}]+(?:[ '’-][${L}]+)*$`);
// Texte libre (allergies, maladies, spécialité…) : lettres, espaces et , . ' ’ - ( )
const TEXTE_RE = new RegExp(`^[${L} ,.'’()-]+$`);
const TEXTE_LETTRE_RE = new RegExp(`[${L}]`);

// Pendant la saisie : on supprime chiffres et symboles
export const filtrerLettres = (raw: string) =>
  raw.replace(new RegExp(`[^${L} '’-]`, "g"), "").replace(/\s{2,}/g, " ");
export const filtrerTexte = (raw: string) =>
  raw.replace(new RegExp(`[^${L} ,.'’()-]`, "g"), "").replace(/\s{2,}/g, " ");

// Renvoie un message d'erreur, ou null si c'est valide
export function validerNom(valeur: string, champ: string): string | null {
  const v = valeur.trim();
  if (!v) return `${champ} : champ obligatoire.`;
  if (v.length < 2) return `${champ} : 2 caractères minimum.`;
  if (v.length > 50) return `${champ} : 50 caractères maximum.`;
  if (!NOM_RE.test(v)) return `${champ} : uniquement des lettres (ni chiffres ni symboles).`;
  return null;
}

export function validerTexte(valeur: string, champ: string, obligatoire = false): string | null {
  const v = valeur.trim();
  if (!v) return obligatoire ? `${champ} : champ obligatoire.` : null;
  if (v.length > 200) return `${champ} : 200 caractères maximum.`;
  if (!TEXTE_RE.test(v) || !TEXTE_LETTRE_RE.test(v)) {
    return `${champ} : uniquement des lettres (ni chiffres ni symboles).`;
  }
  return null;
}

// Texte médical (autres maladies, allergies) : comme le texte libre, mais les chiffres
// sont permis, ainsi que « / » et « + » (ex. « Diabète type 2 », « Vitamine B12 », « COVID-19 »)
const TEXTE_MEDICAL_RE = new RegExp(`^[${L}0-9 ,.'’()/+-]+$`);

export const filtrerTexteMedical = (raw: string) =>
  raw.replace(new RegExp(`[^${L}0-9 ,.'’()/+-]`, "g"), "").replace(/\s{2,}/g, " ");

export function validerTexteMedical(valeur: string, champ: string): string | null {
  const v = valeur.trim();
  if (!v) return null;
  if (v.length > 200) return `${champ} : 200 caractères maximum.`;
  if (!TEXTE_MEDICAL_RE.test(v) || !TEXTE_LETTRE_RE.test(v)) {
    return `${champ} : lettres et chiffres uniquement (ex. Diabète type 2).`;
  }
  return null;
}


// Pseudo : 3 à 20 caractères, au moins une lettre, un chiffre et un symbole (. _ -)
export function validerPseudo(valeur: string): string | null {
  const v = valeur.trim();
  if (!v) return null;
  if (v.length < 3 || v.length > 20) return 'Pseudo : 3 à 20 caractères.';
  if (!/[A-Za-z]/.test(v) || !/\d/.test(v) || !/[._-]/.test(v)) {
    return 'Pseudo : au moins une lettre, un chiffre et un symbole (. _ -), ex. amina_93.';
  }
  return null;
}

const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;

export function validerEmail(valeur: string): string | null {
  const v = valeur.trim();
  if (!v) return 'Adresse e-mail : champ obligatoire.';
  if (v.length > 254 || v.includes('..') || !EMAIL_RE.test(v)) {
    return 'Adresse e-mail invalide (ex. nom@exemple.com).';
  }
  return null;
}

// Téléphone algérien :
//   mobile 05 / 06 / 07 + 8 chiffres  (ex. 0555 12 34 56)
//   fixe   02 / 03 / 04 + 7 chiffres  (ex. 021 23 45 67)
//   accepte aussi +213 ou 00213 à la place du 0
const TEL_DZ_RE = /^(?:\+213|00213|0)([567]\d{8}|[234]\d{7})$/;

export const filtrerTelephone = (raw: string) => {
  const plus = raw.trim().startsWith('+') ? '+' : '';
  return plus + raw.replace(/[^\d ]/g, '').slice(0, 17);
};

export function validerTelephone(valeur: string, obligatoire = false): string | null {
  const v = valeur.replace(/[\s.-]/g, '');
  if (!v) return obligatoire ? 'Téléphone : champ obligatoire.' : null;
  if (!TEL_DZ_RE.test(v)) {
    return 'Numéro invalide : mobile 05/06/07 + 8 chiffres, fixe 02/03/04 + 7 chiffres (ou +213).';
  }
  return null;
}

// Format enregistré : +213XXXXXXXXX (sans le 0)
export function normaliserTelephone(valeur: string): string {
  const m = valeur.replace(/[\s.-]/g, '').match(TEL_DZ_RE);
  return m ? `+213${m[1]}` : valeur.trim();
}

// Date JJ/MM/AAAA : doit exister, ne pas être dans le futur ni avant 1900
export function validerDateNaissance(valeur: string): string | null {
  if (!valeur) return null;
  const m = valeur.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!m) return 'Date de naissance incomplète (JJ/MM/AAAA).';
  const [j, mo, a] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const d = new Date(a, mo - 1, j);
  if (d.getFullYear() !== a || d.getMonth() !== mo - 1 || d.getDate() !== j) {
    return "Cette date n'existe pas.";
  }
  if (a < 1900) return 'Date de naissance trop ancienne.';
  const aujourdhui = new Date();
  aujourdhui.setHours(0, 0, 0, 0);
  if (d > aujourdhui) return 'La date de naissance ne peut pas être dans le futur.';
  return null;
}