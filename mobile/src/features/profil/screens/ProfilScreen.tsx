import { useEffect, useState } from 'react';
import { Alert, Platform, ScrollView, StyleSheet, Switch, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { logout } from '../../../utils/api';
import { lireReglages, replanifierRdv, sauverReglages, viderRappels } from '../../../utils/rappels';
import { alerterErreur } from '@/utils/erreurs';

import { colors, spacing } from '@/theme';
import { addSpace, ApiError, switchSpace, type NewPatient } from '@/utils/api';

import { AppHeader } from '../../../components/AppHeader';
import { LogoutButton } from '../../../components/LogoutButton';
import { MenuItem } from '../../../components/MenuItem';
import { MenuSection } from '../../../components/MenuSection';
import { ModeSwitch } from '../../../components/ModeSwitch';
import { UserCard } from '../../../components/UserCard';
import FollowedOverview from '@/components/FollowedOverview';

import { AddAidantSpaceModal } from '../components/AddAidantSpaceModal';
import { profilExtras } from '../constants';
import { useMode } from '../hooks/useMode';
import { useProfile } from '../hooks/useProfile';
import type { UsageMode } from '../types';


export default function ProfilScreen() {
  const router = useRouter();
  const { profile, refresh } = useProfile();
  const { mode, setMode } = useMode();
  const [appointmentReminder, setAppointmentReminder] = useState(true);
  const [showAidantForm, setShowAidantForm] = useState(false);
  const [switching, setSwitching] = useState(false);

  const isAidant = mode === 'aidant';

  useEffect(() => {
    lireReglages().then((r) => setAppointmentReminder(r.rdv)).catch(() => {});
  }, []);

  const onToggleRdv = async (actif: boolean) => {
    setAppointmentReminder(actif);
    await sauverReglages({ ...(await lireReglages()), rdv: actif });
    await replanifierRdv();
  };

  // Crée l'espace manquant côté serveur, puis bascule dessus
  const createSpace = async (target: UsageMode, patients?: NewPatient[]) => {
    await addSpace(target, patients);
    await setMode(target);
    await refresh();
  };

  const onChangeMode = async (target: UsageMode) => {
    if (target === mode || switching || !profile) return;

    // L'espace existe déjà : simple bascule
    if (profile.roles?.includes(target)) {
      setSwitching(true);
      try {
        await switchSpace(target); // nouveau token avec le bon rôle
        await setMode(target);
        // Espace aidant : on choisit la personne suivie (le patient mémorisé a été effacé)
        if (target === 'aidant') router.push('/patient-suivi' as Href);
      } catch (e) {
        alerterErreur(e);
      } finally {
        setSwitching(false);
      }
      return;
    }

    // Espace aidant à créer : on ouvre le formulaire
    if (target === 'aidant') {
      setShowAidantForm(true);
      return;
    }

    // Espace patient à créer
    Alert.alert('Créer votre espace patient ?', 'Vous pourrez suivre vos propres médicaments.', [
      { text: 'Annuler', style: 'cancel' },
      {
        text: 'Créer',
        onPress: async () => {
          setSwitching(true);
          try {
            await createSpace('patient');
          } catch (e) {
            if (e instanceof ApiError && e.code === 'ROLE_DEJA_EXISTANT') {
              await setMode('patient');
              await refresh();
            } else {
              alerterErreur(e);
            }
          } finally {
            setSwitching(false);
          }
        },
      },
    ]);
  };

  // patient = null : « Je le ferai plus tard » (espace créé sans personne accompagnée)
  const submitAidant = async (patient: NewPatient | null) => {
    await createSpace('aidant', patient ? [patient] : undefined);
    setShowAidantForm(false);
    router.push('/patient-suivi' as Href);
  };

  // Aidant : on choisit d'abord la personne suivie, puis on ouvre l'écran voulu
  const pickPerson = (target: 'medical' | 'rapport') =>
    router.push({ pathname: '/profil-choisir-personne', params: { target } } as unknown as Href);

  const doLogout = async () => {
    await viderRappels(); // annule les notifications programmées et efface les statuts de prises
    await logout(); // efface token, session et patient choisi
    router.replace('/login' as Href); // adapte selon le fichier dans (auth)
  };

  const onLogout = () => {
    if (Platform.OS === 'web') {
      if (window.confirm('Voulez-vous vraiment vous déconnecter ?')) doLogout();
      return;
    }
    Alert.alert('Se déconnecter', 'Voulez-vous vraiment vous déconnecter ?', [
      { text: 'Annuler', style: 'cancel' },
      { text: 'Se déconnecter', style: 'destructive', onPress: doLogout },
    ]);
  };

  const reminderSwitch = (
    <Switch
      value={appointmentReminder}
      onValueChange={onToggleRdv}
      trackColor={{ false: profilExtras.switchOff, true: colors.success }}
      thumbColor="#FFFFFF"
    />
  );

  return (
    <ScrollView
      style={styles.root}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}>
      <AppHeader onPressNotifications={() => router.push('/boite-notifications' as Href)} />

      {profile ? <UserCard profile={profile} /> : null}

      <ModeSwitch value={mode} onChange={onChangeMode} />

      <MenuSection title="Mon compte">
        <MenuItem
          title="Informations personnelles"
          subtitle="Nom, date de naissance"
          icon="person-outline"
          onPress={() => router.push('/profil-informations' as Href)}
        />
        {!isAidant && (
          <MenuItem
            title="Profil médical"
            subtitle="Maladies, allergies, habitudes"
            icon="stats-chart-outline"
            onPress={() => router.push('/profil-medical' as Href)}
          />
        )}
        <MenuItem
          title="Notifications"
          subtitle="Rappels et alertes"
          icon="notifications-outline"
          onPress={() =>
            router.push({ pathname: '/profil-notifications', params: { mode } } as unknown as Href)
          }
          isLast={isAidant}
        />
        {!isAidant && (
          <MenuItem
            title="Confidentialité et sécurité"
            subtitle="Données et mot de passe"
            icon="shield-checkmark-outline"
            onPress={() => router.push('/profil-confidentialite' as Href)}
            isLast
          />
        )}
      </MenuSection>

      {isAidant ? <FollowedOverview /> : null}
      <MenuSection title="Suivi médical">
        {isAidant ? (
          <>
            <MenuItem
              title="Changer de personne"
              subtitle="Choisir qui vous accompagnez"
              icon="people-outline"
              onPress={() => router.push('/patient-suivi' as Href)}
            />
            <MenuItem
              title="Profil médical"
              subtitle="Choisir la personne suivie"
              icon="stats-chart-outline"
              onPress={() => pickPerson('medical')}
            />
            <MenuItem
              title="Rapport médical"
              subtitle="Choisir la personne, puis générer le rapport"
              icon="document-text-outline"
              onPress={() => pickPerson('rapport')}
            />
            <MenuItem
              title="Rappel rendez-vous de vos proches"
              subtitle={appointmentReminder ? 'Rappels activés pour vos proches' : 'Rappels désactivés'}
              icon="calendar-outline"
              tone="aidant"
              isLast
              trailing={reminderSwitch}
            />
          </>
        ) : (
          <>
            <MenuItem
              title="Rapport pour votre médecin"
              subtitle="Prises, oublis et observance des 30 derniers jours"
              icon="document-text-outline"
              onPress={() => router.push('/profil-rapport' as Href)}
            />
            <MenuItem
              title="Rappel rendez-vous"
              subtitle={appointmentReminder ? 'Rappel activé' : 'Rappels désactivés'}
              icon="calendar-outline"
              tone="aidant"
              isLast
              trailing={reminderSwitch}
            />
          </>
        )}
      </MenuSection>

      {!isAidant && (
        <MenuSection title="Espace aidant">
          {profile?.caregiver ? (
            <MenuItem
              title={profile.caregiver.name}
              subtitle="Reçoit vos alertes par e-mail"
              icon="heart-outline"
              tone="aidant"
              onPress={() => router.push('/profil-aidant' as Href)}
            />
          ) : null}
          <MenuItem
            title="Inviter un aidant par e-mail"
            icon="mail-outline"
            onPress={() => router.push('/profil-inviter-aidant' as Href)}
            isLast
          />
        </MenuSection>
      )}

      <View style={styles.logout}>
        <LogoutButton onPress={onLogout} />
      </View>

      <AddAidantSpaceModal
        visible={showAidantForm}
        onClose={() => setShowAidantForm(false)}
        onSubmit={submitAidant}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.authBackground },
  content: { padding: spacing.md, gap: spacing.md },
  logout: { marginTop: spacing.sm },
});