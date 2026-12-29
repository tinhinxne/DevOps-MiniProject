import { getMyProfile, getProfilePhoto } from '@/utils/api';
import type { UsageMode, UserProfile } from '../types';
import { getAidants } from '@/utils/compte';

export async function getProfile(): Promise<UserProfile> {
  const p = await getMyProfile();
const premier = (await getAidants().catch(() => null))?.aidants[0];
  const photo = await getProfilePhoto().catch(() => null);
  return {
    photo,
    firstName: p.prenom,
    lastName: p.nom && p.nom !== p.prenom ? p.nom : '',
    email: p.email,
    roles: p.roles.map((r): UsageMode => (r === 'AIDANT' ? 'aidant' : 'patient')),
    caregiver: premier ? { name: premier.prenom, email: '' } : undefined,
  };
}