import { pbkdf2 } from '@noble/hashes/pbkdf2.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';

import { DomainError } from '../../core/domain/errors';
import type { KeyStorePort, RandomBytesPort } from './encryptionKeyManager';

export const APP_LOCK_PIN_STORAGE_KEY = 'shiftwallet_app_lock_pin_v1';
const PIN_KDF_ITERATIONS = 50_000;

export interface BiometricPort {
  hasHardware(): Promise<boolean>;
  isEnrolled(): Promise<boolean>;
  authenticate(promptMessage: string): Promise<boolean>;
}

interface StoredPinRecord {
  readonly v: 1;
  readonly iterations: number;
  readonly saltHex: string;
  readonly hashHex: string;
  readonly biometricEnabled: boolean;
}

function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Biometric / PIN App Lock service (S01).
 *
 * Security boundary (Master Spec §10 S01):
 * - Protects an unlocked device from casual access.
 * - NEVER presented as database encryption (database at-rest encryption is enforced
 *   independently by SQLCipher + Android Keystore).
 * - Stores only a salted PBKDF2-HMAC-SHA256 digest of the PIN in SecureStore, never plaintext.
 */
export class AppLockService {
  constructor(
    private readonly keyStore: KeyStorePort,
    private readonly randomBytes: RandomBytesPort,
    private readonly biometrics?: BiometricPort,
  ) {}

  async isLockEnabled(): Promise<boolean> {
    const raw = await this.keyStore.getItem(APP_LOCK_PIN_STORAGE_KEY);
    return raw !== null && raw.length > 0;
  }

  async isBiometricEnabled(): Promise<boolean> {
    const rec = await this.readRecord();
    return rec?.biometricEnabled === true;
  }

  async setPin(pin: string, enableBiometrics = false): Promise<void> {
    if (!/^[0-9]{4,12}$/.test(pin)) {
      throw new DomainError('INVALID_PIN', 'PIN must be 4 to 12 digits');
    }
    const salt = await this.randomBytes.getRandomBytes(16);
    const derived = pbkdf2(sha256, utf8ToBytes(pin), salt, {
      c: PIN_KDF_ITERATIONS,
      dkLen: 32,
    });
    const record: StoredPinRecord = {
      v: 1,
      iterations: PIN_KDF_ITERATIONS,
      saltHex: bytesToHex(salt),
      hashHex: bytesToHex(derived),
      biometricEnabled: enableBiometrics,
    };
    await this.keyStore.setItem(APP_LOCK_PIN_STORAGE_KEY, JSON.stringify(record));
  }

  async verifyPin(pin: string): Promise<boolean> {
    const record = await this.readRecord();
    if (!record) return true;
    try {
      const salt = hexToBytes(record.saltHex);
      const derived = pbkdf2(sha256, utf8ToBytes(pin), salt, {
        c: record.iterations,
        dkLen: 32,
      });
      return constantTimeEqualHex(bytesToHex(derived), record.hashHex);
    } catch {
      return false;
    }
  }

  async disableLock(currentPin: string): Promise<boolean> {
    const ok = await this.verifyPin(currentPin);
    if (!ok) return false;
    await this.keyStore.deleteItem(APP_LOCK_PIN_STORAGE_KEY);
    return true;
  }

  async authenticateBiometric(promptMessage: string): Promise<boolean> {
    if (!this.biometrics) return false;
    const enabled = await this.isBiometricEnabled();
    if (!enabled) return false;
    const hasHw = await this.biometrics.hasHardware();
    const enrolled = await this.biometrics.isEnrolled();
    if (!hasHw || !enrolled) return false;
    return this.biometrics.authenticate(promptMessage);
  }

  private async readRecord(): Promise<StoredPinRecord | null> {
    const raw = await this.keyStore.getItem(APP_LOCK_PIN_STORAGE_KEY);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as StoredPinRecord;
      if (parsed.v !== 1 || !parsed.saltHex || !parsed.hashHex) return null;
      return parsed;
    } catch {
      return null;
    }
  }
}
