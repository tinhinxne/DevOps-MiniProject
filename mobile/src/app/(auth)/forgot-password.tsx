import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { BrandHeader, Button, Input } from '../../components';
import { KeyboardScreen } from '../../components/KeyboardScreen';
import { colors, fontSize, spacing } from '../../theme';
import { forgotPassword, resetPassword } from '../../utils/api';

export default function ForgotPasswordScreen() {
  const router = useRouter();
  const [step, setStep] = useState<1 | 2>(1);
  const [identifiant, setIdentifiant] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  const envoyerCode = async () => {
    if (loading) return;
    setError('');
    if (!identifiant.trim()) {
      setError('Saisissez votre e-mail ou votre nom d’utilisateur.');
      return;
    }
    setLoading(true);
    try {
      await forgotPassword(identifiant.trim());
      setInfo('Si ce compte existe, un code vous a été envoyé par e-mail (valable 15 min).');
      setStep(2);
    } catch (e: any) {
      setError(e.message || 'Envoi impossible.');
    } finally {
      setLoading(false);
    }
  };

  const changerMotDePasse = async () => {
    if (loading) return;
    setError('');
    if (!code.trim() || password.length < 8) {
      setError('Code requis et mot de passe de 8 caractères minimum.');
      return;
    }
    setLoading(true);
    try {
      await resetPassword(identifiant.trim(), code.trim(), password);
      router.replace('/login');
    } catch (e: any) {
      setError(e.message || 'Réinitialisation impossible.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardScreen>
      <BrandHeader />
      <Text style={styles.title}>Mot de passe oublié</Text>

      {step === 1 ? (
        <>
          <Text style={styles.sub}>Nous vous enverrons un code par e-mail.</Text>
          <Input
            label="E-mail ou nom d'utilisateur"
            labelColor={colors.textSoft}
            value={identifiant}
            onChangeText={setIdentifiant}
            placeholder="nom@exemple.fr"
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
          />
          {error ? <Text style={styles.error}>{error}</Text> : null}
          <Button
            title={loading ? 'Envoi...' : 'Envoyer le code'}
            variant="brand"
            onPress={envoyerCode}
            disabled={loading}
          />
        </>
      ) : (
        <>
          {info ? <Text style={styles.sub}>{info}</Text> : null}
          <Input
            label="Code reçu par e-mail"
            labelColor={colors.textSoft}
            value={code}
            onChangeText={setCode}
            placeholder="123456"
            keyboardType="number-pad"
            autoCapitalize="none"
          />
          <Input
            label="Nouveau mot de passe"
            labelColor={colors.textSoft}
            value={password}
            onChangeText={setPassword}
            placeholder="8 caractères minimum"
            secureTextEntry
            autoCapitalize="none"
          />
          {error ? <Text style={styles.error}>{error}</Text> : null}
          <Button
            title={loading ? 'Validation...' : 'Changer le mot de passe'}
            variant="brand"
            onPress={changerMotDePasse}
            disabled={loading}
          />
        </>
      )}

      <Button title="Retour à la connexion" variant="light" onPress={() => router.replace('/login')} />
    </KeyboardScreen>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: fontSize.xl, fontWeight: '700', color: colors.text, marginTop: spacing.sm },
  sub: { fontSize: fontSize.md, color: colors.textSoft },
  error: { color: 'red', fontSize: fontSize.sm, textAlign: 'center' },
});