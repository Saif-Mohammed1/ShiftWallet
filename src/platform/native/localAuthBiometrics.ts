import * as LocalAuthentication from 'expo-local-authentication';

import type { BiometricPort } from '../../services/security/appLockService';

export const nativeBiometricPort: BiometricPort = {
  async hasHardware(): Promise<boolean> {
    return LocalAuthentication.hasHardwareAsync();
  },
  async isEnrolled(): Promise<boolean> {
    return LocalAuthentication.isEnrolledAsync();
  },
  async authenticate(promptMessage: string): Promise<boolean> {
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage,
      cancelLabel: 'إلغاء',
      fallbackLabel: 'استخدام PIN',
    });
    return result.success;
  },
};
