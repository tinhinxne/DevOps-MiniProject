import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { BrandHeader, Button, Input, ModeCard } from '../../components';
import { KeyboardScreen } from '../../components/KeyboardScreen';
import { colors, fontSize, radius, spacing } from '../../theme';
import {
  addSpace,
  getSavedAccount,
  LIENS,
  register,
  saveAccount,
  type Mode,
  type NewPatient,
  type SavedAccount,
} from '../../utils/api';

import { filtrerLettres, validerEmail, validerNom, validerPseudo } from '../../utils/validation';

export function RegisterScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ mode?: string }>();

  const [mode, setMode] = useState<Mode>(() =>
    params.mode === 'patient' || params.mode === 'aidant' ? params.mode : 'aidant'
  );
  const [prenom, setPrenom] = useState('');
  const [nomUtil, setNomUtil] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [patients, setPatients] = useState<NewPatient[]>([
    { nom: '', prenom: '', lien: 'PARENT' },
  ]);

  const updatePatient = (i: number, patch: Partial<NewPatient>) =>
    setPatients((list) => list.map((p, idx) => (idx === i ? { ...p, ...patch } : p)));
  const addPatientRow = () =>
    setPatients((list) => [...list, { nom: '', prenom: '', lien: 'PARENT' }]);
  const removePatientRow = (i: number) =>
    setPatients((list) => list.filter((_, idx) => idx !== i));

  // Compte déjà mémorisé sur ce téléphone -> proposé pour ajouter un 2e espace
  const [saved, setSaved] = useState<SavedAccount | null>(null);
  const [useSaved, setUseSaved] = useState(false);
  const [needPassword, setNeedPassword] = useState(false); // token expiré -> mot de passe demandé
  const quick = useSaved && !!saved && !needPassword;

  useEffect(() => {
    getSavedAccount().then((acc) => {
      if (acc) {
        setSaved(acc);
        setUseSaved(true);
      }
    });
  }, []);

  const handleRegister = async () => {
    if (loading) return;
    setError('');

    let suivis: NewPatient[] | undefined;
    if (mode === 'aidant') {
      suivis = patients
        .map((p) => ({ ...p, nom: p.nom.trim(), prenom: p.prenom.trim() }))
        .filter((p) => p.nom || p.prenom);
      if (suivis.length === 0 || suivis.some((p) => !p.nom || !p.prenom)) {
     setError('Ajoutez au moins un patient suivi (nom et prénom).');
        return;
      }
      for (const p of suivis) {
        const erreurPatient =
          validerNom(p.prenom, 'Prénom du patient') || validerNom(p.nom, 'Nom du patient');
        if (erreurPatient) {
          setError(erreurPatient);
          return;
        }
      }

    }

    if (quick) {
      setLoading(true);
      try {
        const data = await addSpace(mode, suivis);
        await saveAccount({
          email: data.user.email,
          prenom: data.user.prenom,
          nom_util: data.user.nom_util,
        });
        router.replace(mode === 'aidant' ? '/patient-suivi' : '/(tabs)');
      } catch (e: any) {
        if (e.code === 'TOKEN_INVALIDE') {
          setNeedPassword(true);
          setError('Session expirée : entrez votre mot de passe.');
        } else {
          setError(e.message || 'Impossible de contacter le serveur.');
        }
      } finally {
        setLoading(false);
      }
      return;
    }

    if (useSaved && saved) {
      if (!password) {
        setError('Entrez le mot de passe de ce compte.');
        return;
      }
    } else {
      if (!prenom.trim() || !nomUtil.trim() || !email.trim() || !password) {
     setError('Tous les champs sont obligatoires.');
        return;
      }
      const erreur = validerNom(prenom, 'Prénom') || validerPseudo(nomUtil) || validerEmail(email);
      if (erreur) {
        setError(erreur);
        return;
      }

      if (password.length < 8) {
        setError('Le mot de passe doit contenir 8 caractères minimum.');
        return;
      }
    }

    setLoading(true);
    try {
      const data =
        useSaved && saved
          ? await register('', saved.prenom ?? '', saved.email, password, mode, suivis)
          : await register(nomUtil.trim(), prenom.trim(), email.trim(), password, mode, suivis);
      await saveAccount({
        email: data.user.email,
        prenom: data.user.prenom,
        nom_util: data.user.nom_util,
      });

      // Proche -> choix des patients suivis (skippable) ; Ma santé -> accueil
      router.replace(mode === 'aidant' ? '/patient-suivi' : '/(tabs)');
    } catch (e: any) {
      setError(e.message || 'Impossible de contacter le serveur.');
    } finally {
      setLoading(false);
    }
  };

  const personIcon = <Ionicons name="person-outline" size={20} color={colors.textMuted} />;

  return (
    <KeyboardScreen>
      <BrandHeader />

      <View style={styles.titleRow}>
        <View style={styles.iconCircle}>
          <Ionicons name="person-outline" size={24} color={colors.brand} />
        </View>
        <Text style={styles.title}>
          Créer votre <Text style={styles.titleAccent}>compte</Text>
        </Text>
      </View>

      <Text style={styles.subtitle}>Choisissez comment vous souhaitez utiliser Maw3idi.</Text>

      <Text style={styles.sectionLabel}>{"J'utilise Maw3idi pour"}</Text>
      <View style={styles.modeRow}>
        <ModeCard
          title="Ma santé"
          subtitle="Suivre mes propres prises"
          icon="pill"
          accent={colors.brand}
          selected={mode === 'patient'}
          onPress={() => setMode('patient')}
        />
        <ModeCard
          title="Un proche"
          subtitle="Accompagner un proche"
          icon="heart-outline"
          accent={colors.modeSelected}
          selected={mode === 'aidant'}
          onPress={() => setMode('aidant')}
        />
      </View>

      {saved && (
        <View style={styles.savedBox}>
          <Text style={styles.savedText}>
            {useSaved
              ? `Continuer avec le compte @${saved.nom_util ?? saved.email}`
              : 'Un compte est mémorisé sur ce téléphone'}
          </Text>
          <Pressable onPress={() => setUseSaved((v) => !v)} hitSlop={8}>
            <Text style={styles.savedLink}>
              {useSaved ? 'Utiliser un autre compte' : 'Utiliser ce compte'}
            </Text>
          </Pressable>
        </View>
      )}

      <View style={styles.form}>
        {!(useSaved && saved) && (
          <>
            <Input
              label="Prénom"
              labelColor={colors.textSoft}
              value={prenom}
               onChangeText={(t: string) => setPrenom(filtrerLettres(t))}
              placeholder="Votre prénom"
              leftIcon={personIcon}
            />
            <Input
              label="Nom d'utilisateur"
              labelColor={colors.textSoft}
              value={nomUtil}
              onChangeText={setNomUtil}
              placeholder="Choisissez un nom d'utilisateur"
              autoCapitalize="none"
              autoCorrect={false}
              leftIcon={personIcon}
            />
            <Input
              label="Adresse e-mail"
              labelColor={colors.textSoft}
              value={email}
              onChangeText={setEmail}
              placeholder="nom@exemple.fr"
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              leftIcon={<Ionicons name="mail-outline" size={20} color={colors.textMuted} />}
            />
          </>
        )}

        {!quick && (
          <Input
            label="Mot de passe"
            labelColor={colors.textSoft}
            value={password}
            onChangeText={setPassword}
            placeholder={useSaved && saved ? 'Mot de passe de ce compte' : '8 caractères minimum'}
            secureTextEntry={!showPassword}
            autoCapitalize="none"
            leftIcon={<Ionicons name="lock-closed-outline" size={20} color={colors.textMuted} />}
            rightIcon={
              <Pressable
                onPress={() => setShowPassword((v) => !v)}
                hitSlop={8}
                accessibilityLabel={
                  showPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'
                }>
                <Ionicons
                  name={showPassword ? 'eye-off-outline' : 'eye-outline'}
                  size={20}
                  color={colors.textMuted}
                />
              </Pressable>
            }
          />
        )}
      </View>

      {mode === 'aidant' && (
        <View style={styles.form}>
          <Text style={styles.sectionLabel}>Patients que vous suivez</Text>
          {patients.map((p, i) => (
            <View key={i} style={styles.patientBox}>
              <Input
                label="Prénom du patient"
                labelColor={colors.textSoft}
                value={p.prenom}
                // onChangeText={(t: string) => updatePatient(i, { prenom: t })}
               onChangeText={(t: string) => updatePatient(i, { prenom: filtrerLettres(t) })}
                placeholder="Prénom"
                leftIcon={personIcon}
              />
              <Input
                label="Nom du patient"
                labelColor={colors.textSoft}
                value={p.nom}
                // onChangeText={(t: string) => updatePatient(i, { nom: t })}
              onChangeText={(t: string) => updatePatient(i, { nom: filtrerLettres(t) })}
                placeholder="Nom"
                leftIcon={personIcon}
              />
              <View style={styles.chipsRow}>
                {LIENS.map((l) => (
                  <Pressable
                    key={l.value}
                    onPress={() => updatePatient(i, { lien: l.value })}
                    style={[styles.chip, p.lien === l.value && styles.chipActive]}>
                    <Text style={[styles.chipText, p.lien === l.value && styles.chipTextActive]}>
                      {l.label}
                    </Text>
                  </Pressable>
                ))}
              </View>
              {patients.length > 1 && (
                <Pressable onPress={() => removePatientRow(i)} hitSlop={8}>
                  <Text style={styles.removeText}>Retirer ce patient</Text>
                </Pressable>
              )}
            </View>
          ))}
          <Pressable onPress={addPatientRow} hitSlop={8}>
            <Text style={styles.savedLink}>+ Ajouter un autre patient</Text>
          </Pressable>
        </View>
      )}

      {error ? <Text style={styles.error}>{error}</Text> : null}

      <Button
        title={loading ? 'Création...' : quick ? 'Continuer' : 'Créer mon compte'}
        variant="brand"
        onPress={handleRegister}
        disabled={loading}
        rightIcon={<Ionicons name="chevron-forward" size={18} color={colors.white} />}
      />

      <View style={styles.divider}>
        <View style={styles.line} />
        <Text style={styles.dividerText}>OU</Text>
        <View style={styles.line} />
      </View>

      <Button
        title="Déjà un compte ? Se connecter"
        variant="light"
        onPress={() => router.replace('/login')}
      />

      <Text style={styles.footer}>Vos données de santé sont chiffrées et protégées.</Text>
    </KeyboardScreen>
  );
}

const styles = StyleSheet.create({
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    marginTop: spacing.sm,
  },
  iconCircle: {
    width: 48,
    height: 48,
    borderRadius: radius.pill,
    backgroundColor: colors.tintBlue,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { flex: 1, fontSize: fontSize.xl, fontWeight: '700', color: colors.text },
  titleAccent: { color: colors.brand },
  subtitle: { fontSize: fontSize.md, color: colors.textSoft },
  sectionLabel: {
    fontSize: fontSize.sm,
    fontWeight: '600',
    color: colors.textSoft,
    marginTop: spacing.sm,
  },
  modeRow: { flexDirection: 'row', gap: spacing.md },
  savedBox: {
    gap: spacing.xs,
    padding: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: colors.tintBlue,
  },
  savedText: { fontSize: fontSize.sm, color: colors.text, fontWeight: '600' },
  savedLink: { fontSize: fontSize.sm, color: colors.brand, fontWeight: '700' },
  form: { gap: spacing.md, marginTop: spacing.sm },
  error: { color: 'red', fontSize: fontSize.sm, textAlign: 'center' },
  divider: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  line: {
    flex: 1,
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.modeBorder,
  },
  dividerText: { fontSize: fontSize.sm, color: colors.textSoft },
  footer: {
    fontSize: fontSize.sm,
    color: colors.textSoft,
    textAlign: 'center',
    marginTop: spacing.sm,
  },
  patientBox: {
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.card,
  },
  chipsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  chip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.tintBlue,
  },
  chipActive: { backgroundColor: colors.brand },
  chipText: { fontSize: 12, fontWeight: '600', color: colors.brand },
  chipTextActive: { color: colors.white },
  removeText: { fontSize: fontSize.sm, color: 'red', fontWeight: '600' },
});