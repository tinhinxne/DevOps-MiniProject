// import * as SecureStore from 'expo-secure-store';
import * as SecureStore from '@/utils/secureStore';
import { syncAll, viderBaseLocale } from '@/db/sync';

const API_URL = process.env.EXPO_PUBLIC_API_URL;

export type Mode = 'patient' | 'aidant';
const toRole = (m: Mode) => (m === 'patient' ? 'PATIENT' : 'AIDANT');

// --- Patients suivis ---
export type Lien = 'PARENT' | 'CONJOINT' | 'ENFANT' | 'AMI' | 'AUTRE';
export const LIENS: { value: Lien; label: string }[] = [
  { value: 'PARENT', label: 'Parent' },
  { value: 'CONJOINT', label: 'Conjoint(e)' },
  { value: 'ENFANT', label: 'Enfant' },
  { value: 'AMI', label: 'Ami(e)' },
  { value: 'AUTRE', label: 'Autre' },
];
export type NewPatient = { nom: string; prenom: string; lien: Lien; lien_precision?: string };
export type Patient = NewPatient & { id: string };
export type SelectedPatient = { id: string; nom: string; prenom: string };

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function apiFetch(path: string, options: RequestInit = {}) {
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      headers: { 'Content-Type': 'application/json' },
      ...options,
    });
  } catch {
    throw new ApiError('Pas de connexion Internet. Vérifiez votre Wi-Fi ou vos données mobiles, puis réessayez.', 0, 'RESEAU');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status >= 500 || !data.error ? 'Une erreur est survenue. Réessayez dans un moment.' : data.error, res.status, data.code);
  return data;
}

async function authHeaders() {
  const token = await SecureStore.getItemAsync('token');
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${token ?? ''}` };
}

type AuthResponse = {
  token: string;
  user: { id: string; nom_util: string; prenom: string; email: string };
  role?: string;
  roles?: string[];
  patientId?: string; // renseigné pour l'espace PATIENT
  patients?: Patient[];
};

// --- Patient choisi, mémorisé sur le téléphone ---
const SELECTED_KEY = 'selected_patient';

export async function getSelectedPatient(): Promise<SelectedPatient | null> {
  const raw = await SecureStore.getItemAsync(SELECTED_KEY);
  return raw ? (JSON.parse(raw) as SelectedPatient) : null;
}
export const setSelectedPatient = (p: SelectedPatient) =>
  SecureStore.setItemAsync(SELECTED_KEY, JSON.stringify(p));
export const clearSelectedPatient = () => SecureStore.deleteItemAsync(SELECTED_KEY);

// --- Session : qui est connecté sur ce téléphone (id + espace actif) ---
export type Session = { userId: string; role: 'PATIENT' | 'AIDANT' };
const SESSION_KEY = 'session';

export const saveSession = (s: Session) =>
  SecureStore.setItemAsync(SESSION_KEY, JSON.stringify(s));

export async function getSession(): Promise<Session | null> {
  const raw = await SecureStore.getItemAsync(SESSION_KEY);
  return raw ? (JSON.parse(raw) as Session) : null;
}

// Déconnexion : efface le token, la session et le patient choisi.
// (Le compte mémorisé « se souvenir de moi » reste : il ne contient que l'identifiant.)
export async function logout() {
  await viderBaseLocale();
  await SecureStore.deleteItemAsync('token');
  await SecureStore.deleteItemAsync(SESSION_KEY);
  await clearSelectedPatient();
}

// Après une connexion : un PATIENT est son propre patient (sélection automatique).
// Un AIDANT choisit lui-même le patient suivi (écran de sélection).
async function initSelectedPatient(data: AuthResponse) {
  await clearSelectedPatient();
  await saveSession({
    userId: data.user.id,
    role: data.role === 'AIDANT' ? 'AIDANT' : 'PATIENT',
  });
  if (data.role === 'PATIENT' && data.patientId) {
    await setSelectedPatient({ id: data.patientId, nom: '', prenom: data.user.prenom });
  }
}

export async function login(identifiant: string, password: string, mode: Mode) {
  const data: AuthResponse = await apiFetch('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ identifiant, password, role: toRole(mode) }),
  });
  await SecureStore.setItemAsync('token', data.token);
  await setMode(mode);
  await initSelectedPatient(data);
  void syncAll();
  return data;
}

// E-mail déjà connu + bon mot de passe -> ajoute juste l'espace manquant.
export async function register(
  nom_util: string,
  prenom: string,
  email: string,
  password: string,
  mode: Mode,
  patients?: NewPatient[]
) {
  const data: AuthResponse = await apiFetch('/auth/register', {
    method: 'POST',
    body: JSON.stringify({
      nom_util,
      prenom,
      email,
      password,
      role: toRole(mode),
      patients: mode === 'aidant' ? patients : undefined,
    }),
  });
  await SecureStore.setItemAsync('token', data.token);
  await setMode(mode);
  await initSelectedPatient(data);
  void syncAll();
  return data;
}

// Compte déjà connecté sur ce téléphone : ajoute l'espace via le token, sans mot de passe.
export async function addSpace(mode: Mode, patients?: NewPatient[]) {
  const data: AuthResponse = await apiFetch('/auth/add-role', {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify({
      role: toRole(mode),
      patients: mode === 'aidant' ? patients : undefined,
    }),
  });
  await SecureStore.setItemAsync('token', data.token);
  await setMode(mode);
  await initSelectedPatient(data);
  void syncAll();
  return data;
}

// Change d'espace (PATIENT <-> AIDANT) : le serveur renvoie un token avec le nouveau rôle.
export async function switchSpace(mode: Mode) {
  const data: AuthResponse = await apiFetch('/auth/switch-role', {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify({ role: toRole(mode) }),
  });
  await SecureStore.setItemAsync('token', data.token);
  await setMode(mode);
  await initSelectedPatient(data);
  return data;
}

// --- Patients suivis (espace proche) ---
export async function getPatientsSuivis(): Promise<Patient[]> {
  const data = await apiFetch('/patients/suivis', { headers: await authHeaders() });
  void syncAll();
  return data.patients;
}

export async function addPatientsSuivis(patients: NewPatient[]): Promise<Patient[]> {
  const data = await apiFetch('/patients/suivis', {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify({ patients }),
  });
  return data.patients;
}

// --- Compte mémorisé sur le téléphone (identifiant seulement, jamais le mot de passe) ---
export type SavedAccount = { email: string; prenom?: string; nom_util?: string };
const SAVED_KEY = 'saved_account';

export async function getSavedAccount(): Promise<SavedAccount | null> {
  const raw = await SecureStore.getItemAsync(SAVED_KEY);
  return raw ? (JSON.parse(raw) as SavedAccount) : null;
}
export const saveAccount = (a: SavedAccount) =>
  SecureStore.setItemAsync(SAVED_KEY, JSON.stringify(a));
export const forgetAccount = () => SecureStore.deleteItemAsync(SAVED_KEY);

// --- Patient courant (celui choisi sur le téléphone) ---
async function patientCourantId(): Promise<string> {
  const p = await getSelectedPatient();
  if (!p) throw new ApiError('Aucun patient sélectionné.', 0, 'PATIENT_MANQUANT');
  return p.id;
}

// --- Ordonnances ---
export type OrdonnanceApi = {
  id: string;
  patientId: string;
  dateEmission: string | null;
  dateExpiration: string | null;
  photoUrl: string;
  nbMedicaments?: number;
  titre?: string | null;
  note?: string | null;
    medecinId?: string | null;
  medecinNom?: string | null;
};

// dateEmission / dateExpiration au format AAAA-MM-JJ
export async function creerOrdonnance(body: {
  imageBase64: string;
  dateEmission?: string;
  dateExpiration?: string;
  patientId?: string;
  titre?: string;
  note?: string;
  medecinId: string;
  id?: string;
}): Promise<OrdonnanceApi> {
  const data = await apiFetch('/ordonnances', {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify({ ...body, patientId: body.patientId ?? (await patientCourantId()) }),
  });
  return data.ordonnance;
}

// Liste des ordonnances d'un patient (GET)
export async function listerOrdonnances(patientId?: string): Promise<OrdonnanceApi[]> {
  const id = patientId ?? (await patientCourantId());
  const data = await apiFetch(`/ordonnances?patientId=${encodeURIComponent(id)}`, {
    headers: await authHeaders(),
  });
  return data.ordonnances;
}

export type TraitementApi = {
  id: string;
  ordonnanceId: string | null;
  nom: string;
  dosage: string | null;
  frequence: string | null;
  dureeJours: number | null;
  dateDebut: string;
  instructions: string | null;
  quantite: number;
  stockRestant?: number;
  seuilStockFaible: number;
  rappels: { moment: string; heure: string }[];
};

export async function listerTraitements(patientId?: string): Promise<TraitementApi[]> {
  const id = patientId ?? (await patientCourantId());
  const data = await apiFetch(`/traitements?patientId=${encodeURIComponent(id)}`, {
    headers: await authHeaders(),
  });
  return data.traitements;
}

// Traitements de ma fiche + de tous mes patients suivis (sert aux rappels du téléphone)
export type TraitementRappelApi = TraitementApi & {
  patientId: string;
  patientPrenom: string;
  patientNom: string;
  estMoi: boolean;
};

export async function listerTraitementsRappels(): Promise<TraitementRappelApi[]> {
  const data = await apiFetch('/traitements/rappels', { headers: await authHeaders() });
  return data.traitements;
}

// --- Traitements ---
export async function creerTraitement(body: Record<string, unknown>) {
  const data = await apiFetch('/traitements', {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify({ ...body, patientId: body.patientId ?? (await patientCourantId()) }),
  });
  return data.traitement;
}

export async function renouvelerOrdonnance(id: string, dateExpiration: string) {
  const token = await SecureStore.getItemAsync('token');
  const res = await fetch(`${API_URL}/ordonnances/${id}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token ?? ''}`,
    },
    body: JSON.stringify({ dateExpiration }),
  });
  if (!res.ok) throw new Error('Renouvellement impossible.');
  return res.json();
}

// --- Profil (infos personnelles) ---
export type ProfileData = {
  id: string;
  nom_util: string;
  prenom: string;
  nom: string | null;
  email: string;
  telephone: string | null;
  date_naissance: string | null; // AAAA-MM-JJ
  roles: ('PATIENT' | 'AIDANT')[];
};

export type ProfileUpdate = {
  nom_util?: string;
  prenom: string;
  nom?: string;
  email: string;
  telephone: string | null;
  date_naissance: string | null;
};

export async function getMyProfile(): Promise<ProfileData> {
  const data = await apiFetch('/profile', { headers: await authHeaders() });
  return data.profile;
}

export async function updateMyProfile(body: ProfileUpdate): Promise<ProfileData> {
  const data = await apiFetch('/profile', {
    method: 'PUT',
    headers: await authHeaders(),
    body: JSON.stringify(body),
  });
  return data.profile;
}

// --- Mode courant (patient / aidant), mémorisé sur le téléphone ---
const MODE_KEY = 'mode';

export async function getMode(): Promise<Mode> {
  const m = await SecureStore.getItemAsync(MODE_KEY);
  return m === 'aidant' ? 'aidant' : 'patient';
}
export const setMode = (m: Mode) => SecureStore.setItemAsync(MODE_KEY, m);

// --- Invitation d'un aidant (e-mail ou WhatsApp) ---
export type InviteCanal = 'EMAIL' | 'WHATSAPP';

export type NewInvitation = {
  prenom: string;
  contact: string; // e-mail, ou numéro au format international sans « + » (213541648814)
  canal: InviteCanal;
  lien: string; // Sœur, Parent, Ami(e) ou texte libre
  seuil_oublis: number; // nombre d'oublis consécutifs avant l'alerte
};

export type InvitationResult = {
  canal: InviteCanal;
  invite_url?: string; // lien d'invitation, renvoyé par le back (utilisé pour WhatsApp)
};

export async function inviteAidant(body: NewInvitation): Promise<InvitationResult> {
  const data = await apiFetch('/aidants/invitations', {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify(body),
  });
  return data.invitation;
}

// --- Profil médical (patient ou personne suivie) ---
export type Medecin = { id: string; nom: string; specialite: string | null };

export type HabitudesRepas = {
  reveil: string | null;
  petit_dejeuner: string | null;
  dejeuner: string | null;
  diner: string | null;
  coucher: string | null;
};

export type MedicalProfile = {
  person: { prenom: string; nom: string };
  maladies_chroniques: string | null;
  allergies: string | null;
  habitudes: HabitudesRepas;
  medecins: Medecin[];
};

export type MedicalUpdate = {
  maladies_chroniques: string | null;
  allergies: string | null;
  habitudes: HabitudesRepas;
};

// personId absent = son propre profil ; présent = une personne accompagnée
const personQuery = (personId?: string) =>
  personId ? `?personId=${encodeURIComponent(personId)}` : '';

export async function getMedical(personId?: string): Promise<MedicalProfile> {
  const data = await apiFetch(`/medical${personQuery(personId)}`, { headers: await authHeaders() });
  return data.profile;
}

export async function saveMedical(body: MedicalUpdate, personId?: string): Promise<void> {
  await apiFetch(`/medical${personQuery(personId)}`, {
    method: 'PUT',
    headers: await authHeaders(),
    body: JSON.stringify(body),
  });
}

export async function addMedecin(
  nom: string,
  specialite: string,
  personId?: string
): Promise<Medecin> {
  const data = await apiFetch(`/medical/medecins${personQuery(personId)}`, {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify({ nom, specialite }),
  });
  return data.medecin;
}

export async function removeMedecin(id: string, personId?: string): Promise<void> {
  await apiFetch(`/medical/medecins/${encodeURIComponent(id)}${personQuery(personId)}`, {
    method: 'DELETE',
    headers: await authHeaders(),
  });
}

// personId seulement en mode aidant (sinon 403 : sa propre fiche n'est pas dans accompagnement)
async function personIdCourant(): Promise<string | undefined> {
  if ((await getMode()) !== 'aidant') return undefined;
  return (await getSelectedPatient())?.id;
}

export async function listerMedecins(): Promise<Medecin[]> {
  return (await getMedical(await personIdCourant())).medecins;
}



// Heures de repas du patient courant (« Mes habitudes »)
export async function listerHabitudes(): Promise<HabitudesRepas> {
  return (await getMedical(await personIdCourant())).habitudes;
}




export async function creerMedecin(nom: string, specialite: string): Promise<Medecin> {
  return addMedecin(nom, specialite, await personIdCourant());
}


export async function modifierTraitement(id: string, body: Record<string, unknown>) {
  const data = await apiFetch(`/traitements/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: await authHeaders(),
    body: JSON.stringify(body),
  });
  return data.traitement;
}

export async function supprimerTraitement(id: string): Promise<void> {
  await apiFetch(`/traitements/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: await authHeaders(),
  });
}


export type RendezVousApi = {
  id: string;
  patientId: string;
  dateRdv: string; // date ISO
  medecin: string | null;
  specialite: string | null;
  rappel: string | null; // texte lisible, écrit par le serveur
  rappelJour: 'MEME_JOUR' | '1J' | '2J' | null;
  rappelHeure: string | null; // 'HH:MM'
  rappelLe: string | null; // date ISO du rappel
  lieu: string | null;
};

export async function listerRendezVous(patientId?: string): Promise<RendezVousApi[]> {
  const id = patientId ?? (await patientCourantId());
  const data = await apiFetch(`/rendez-vous?patientId=${encodeURIComponent(id)}`, {
    headers: await authHeaders(),
  });
  return data.rendezVous;
}

// Pour le dashboard (on l'utilisera à l'étape suivante)
export async function prochainRendezVous(patientId?: string): Promise<RendezVousApi | null> {
  const id = patientId ?? (await patientCourantId());
  const data = await apiFetch(`/rendez-vous/prochain?patientId=${encodeURIComponent(id)}`, {
    headers: await authHeaders(),
  });
  return data.rendezVous;
}

export async function creerRendezVous(body: {
  id?: string; // généré par l'appli pour la création hors ligne
  dateRdv: string;
  medecin: string;
  specialite?: string;
  lieu?: string;
  rappelJour?: 'MEME_JOUR' | '1J' | '2J';
  rappelHeure?: string; // 'HH:MM'
  rappelLe?: string; // date ISO du rappel, calculée par l'appli
  patientId?: string;
}): Promise<RendezVousApi> {
  const data = await apiFetch('/rendez-vous', {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify({ ...body, patientId: body.patientId ?? (await patientCourantId()) }),
  });
  return data.rendezVous;
}



// --- Notes et questions ---
export type NoteApi = {
  id: string;
  patientId: string;
  rendezVousId: string | null;
  type: 'QUESTION' | 'MEMO';
  contenu: string;
  fait: boolean;
  dateCreation: string; // date ISO
};

export async function listerNotes(patientId?: string): Promise<NoteApi[]> {
  const id = patientId ?? (await patientCourantId());
  const data = await apiFetch(`/notes?patientId=${encodeURIComponent(id)}`, {
    headers: await authHeaders(),
  });
  return data.notes;
}

export async function creerNote(body: {
  id?: string; 
  type: 'QUESTION' | 'MEMO';
  contenu: string;
  rendezVousId?: string;
  patientId?: string;
}): Promise<NoteApi> {
  const data = await apiFetch('/notes', {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify({ ...body, patientId: body.patientId ?? (await patientCourantId()) }),
  });
  return data.note;
}

export async function cocherNote(id: string, fait: boolean): Promise<NoteApi> {
  const data = await apiFetch(`/notes/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: await authHeaders(),
    body: JSON.stringify({ fait }),
  });
  return data.note;
}

export async function supprimerNote(id: string): Promise<void> {
  await apiFetch(`/notes/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: await authHeaders(),
  });
}


// --- Mot de passe oublié ---
export async function forgotPassword(identifiant: string) {
  return apiFetch('/auth/forgot-password', {
    method: 'POST',
    body: JSON.stringify({ identifiant }),
  });
}

export async function resetPassword(identifiant: string, code: string, password: string) {
  return apiFetch('/auth/reset-password', {
    method: 'POST',
    body: JSON.stringify({ identifiant, code, password }),
  });
}
export async function getPartage(): Promise<boolean> {
  return (await apiFetch('/aidants/partage', { headers: await authHeaders() })).partage;
}
export async function setPartage(partage: boolean): Promise<void> {
  await apiFetch('/aidants/partage', {
    method: 'PUT', headers: await authHeaders(), body: JSON.stringify({ partage }),
  });
}
export async function posterMessageAidant(id: string, contenu: string): Promise<void> {
  await apiFetch('/aidants/messages', {
    method: 'POST', headers: await authHeaders(), body: JSON.stringify({ id, contenu }),
  });
}

export async function getProfilePhoto(): Promise<string | null> {
  const data = await apiFetch('/profile/photo', { headers: await authHeaders() });
  return data.photo;
}

export async function updateProfilePhoto(photo: string | null): Promise<void> {
  await apiFetch('/profile/photo', {
    method: 'PUT',
    headers: await authHeaders(),
    body: JSON.stringify({ photo }),
  });
}
