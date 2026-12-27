/**
 * Stable ID generator port. Never derives identity from wall-clock milliseconds
 * alone (Engineering Lesson 14 / B-106).
 */
export interface IdGenerator {
  next(prefix?: string): string;
}

/**
 * Deterministic sequence generator for synthetic tests and fixtures.
 */
export class SequentialIdGenerator implements IdGenerator {
  private counter = 0;

  constructor(private readonly namespace = 'test') {}

  next(prefix = 'id'): string {
    this.counter += 1;
    const padded = String(this.counter).padStart(6, '0');
    return `${prefix}_${this.namespace}_${padded}`;
  }
}

/**
 * Runtime UUID v4 generator using Web Crypto when available, falling back to
 * monotonic counter + entropy only when crypto is unavailable in a minimal test host.
 */
export class UuidGenerator implements IdGenerator {
  private fallbackCounter = 0;

  next(prefix?: string): string {
    const uuid = this.generateUuid();
    return prefix ? `${prefix}_${uuid}` : uuid;
  }

  private generateUuid(): string {
    const cryptoObj = globalThis.crypto;
    if (cryptoObj && typeof cryptoObj.randomUUID === 'function') {
      return cryptoObj.randomUUID();
    }
    const bytes = new Uint8Array(16);
    if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
      cryptoObj.getRandomValues(bytes);
    } else {
      this.fallbackCounter += 1;
      for (let i = 0; i < 16; i += 1) {
        bytes[i] = Math.floor(Math.random() * 256) ^ ((this.fallbackCounter >> (i % 4)) & 0xff);
      }
    }
    bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
    bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
}
