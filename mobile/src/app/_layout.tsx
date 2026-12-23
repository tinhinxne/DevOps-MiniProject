import { Stack, useRootNavigationState, useRouter } from 'expo-router';
import * as Notifications from 'expo-notifications';
import { useEffect, useRef } from 'react';
import { AuthProvider } from '../features/auth/AuthContext';
import { initNotifications } from '../utils/rappels';
import { demarrerSync } from '@/db/sync';
import { ApiError, getMyProfile, getSelectedPatient, getSession } from '@/utils/api';
import * as SecureStore from '@/utils/secureStore';
import { demarrerInvitations } from '@/db/invitations';


export default function RootLayout() {
  useEffect(() => demarrerInvitations(), []);
  const router = useRouter();
  const navigationState = useRootNavigationState();
  const started = useRef(false);

  // Au démarrage uniquement : accueil si une session existe, sinon splash (aucun réseau requis)
  useEffect(() => {
    if (!navigationState?.key || started.current) return;
    started.current = true;
    (async () => {
      try {
        const token = await SecureStore.getItemAsync('token');
        const session = await getSession();
        if (!token || !session) return router.replace('/splash');

        const choisi = await getSelectedPatient();
        router.replace(session.role === 'AIDANT' && !choisi ? '/patient-suivi' : '/(tabs)');

        // En arrière-plan : seule une session refusée par le serveur renvoie au login.
        // Sans réseau (status 0), on reste sur place.
        getMyProfile().catch(async (e) => {
          if (e instanceof ApiError && e.status === 401) {
            await SecureStore.deleteItemAsync('token'); // la base locale est conservée
            router.replace('/login');
          }
        });
      } catch {
        router.replace('/splash');
      }
    })();
  }, [navigationState?.key, router]);
  useEffect(() => demarrerSync(), []);


  // Notifications : canaux Android + ouverture de la cloche au clic sur une notification
  useEffect(() => {
    initNotifications();
    const sub = Notifications.addNotificationResponseReceivedListener(() => {
      router.push('/boite-notifications' as never);
    });
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <AuthProvider>
      <Stack screenOptions={{ headerShown: false }} />
    </AuthProvider>
  );
}