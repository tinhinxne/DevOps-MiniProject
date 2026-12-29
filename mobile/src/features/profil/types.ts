import type { Ionicons } from '@expo/vector-icons';
import type { ComponentProps } from 'react';

export type IconName = ComponentProps<typeof Ionicons>['name'];
export type Doctor = { id: string; name: string; specialty: string };
export type UsageMode = 'patient' | 'aidant';

export type Caregiver = {
  name: string;
  email: string;
};

export type UserProfile = {
  firstName: string;
  lastName: string;
  email: string;
  photo?: string | null;
  caregiver?: Caregiver;
  roles?: UsageMode[];
};