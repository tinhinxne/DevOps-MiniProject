//import * as SecureStore from 'expo-secure-store';
import * as SecureStore from '@/utils/secureStore';

const KEY = 'auth_token';
export const getToken = () => SecureStore.getItemAsync(KEY);
export const saveToken = (t: string) => SecureStore.setItemAsync(KEY, t);
export const clearToken = () => SecureStore.deleteItemAsync(KEY);