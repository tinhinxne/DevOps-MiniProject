// Version navigateur (aperçu web) : expo-secure-store n'existe pas sur le web
// (le module est vide, getItemAsync / setItemAsync plantent), donc on utilise localStorage.
// Le garde-fou « window » évite un crash pendant le rendu côté serveur d'Expo Router.
const stockage = (): Storage | null =>
  typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;

export async function getItemAsync(key: string): Promise<string | null> {
  return stockage()?.getItem(key) ?? null;
}

export async function setItemAsync(key: string, value: string): Promise<void> {
  stockage()?.setItem(key, value);
}

export async function deleteItemAsync(key: string): Promise<void> {
  stockage()?.removeItem(key);
}