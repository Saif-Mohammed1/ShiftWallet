import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';

import type { KeyStorePort, RandomBytesPort } from '../../services/security/encryptionKeyManager';

/**
 * Android Keystore / iOS Keychain adapter via `expo-secure-store`.
 * Keys are bound to this device only (`WHEN_UNLOCKED_THIS_DEVICE_ONLY`) so they are
 * never synced to cloud backups.
 */
export const nativeKeyStore: KeyStorePort = {
  async getItem(key: string): Promise<string | null> {
    return SecureStore.getItemAsync(key, {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
  },
  async setItem(key: string, value: string): Promise<void> {
    await SecureStore.setItemAsync(key, value, {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
  },
  async deleteItem(key: string): Promise<void> {
    await SecureStore.deleteItemAsync(key, {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
  },
};

export const nativeRandomBytes: RandomBytesPort = {
  async getRandomBytes(byteLength: number): Promise<Uint8Array> {
    return Crypto.getRandomBytesAsync(byteLength);
  },
};
