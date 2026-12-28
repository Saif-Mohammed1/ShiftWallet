import { DomainError } from '../errors';
import { addDaysToLocalDate, diffDaysLocalDate, parseLocalDate } from './shiftTime';

/**
 * Pure Repeating Rotation Pattern Generator (W05, T26, T27).
 *
 * Guarantees:
 * - Deterministic occurrence mapping from `anchorDate` so regenerating any range always
 *   produces the exact same `occurrenceKey = "${patternId}:${localDate}"`.
 * - Supports standard presets (`4-on-4-off`, `2-2-3`) and arbitrary custom sequences
 *   where each slot is either a `templateId` or `null` (rest/off day).
 * - Supports temporary override patterns (`isTemporary = true`, `startDate..endDate`):
 *   dates prior to the temporary pattern remain untouched, dates inside use the temporary
 *   pattern, and dates after `endDate` resume the base pattern per its original `anchorDate` (T27).
 */

export interface RotationSlot {
  readonly templateId: string | null;
}

export interface RotationPatternSpec {
  readonly id: string;
  readonly anchorDate: string;
  readonly startDate: string;
  readonly endDate: string | null;
  readonly isTemporary: boolean;
  readonly sequence: readonly RotationSlot[];
}

export interface GeneratedOccurrence {
  readonly localDate: string;
  readonly patternId: string;
  readonly occurrenceKey: string;
  readonly templateId: string | null;
  readonly isFromTemporaryOverride: boolean;
}

export function validateRotationPattern(spec: RotationPatternSpec): void {
  parseLocalDate(spec.anchorDate);
  parseLocalDate(spec.startDate);
  if (spec.endDate !== null) {
    parseLocalDate(spec.endDate);
    if (diffDaysLocalDate(spec.startDate, spec.endDate) < 0) {
      throw new DomainError('ROTATION_INVALID', 'Rotation endDate cannot precede startDate');
    }
  }
  if (!Array.isArray(spec.sequence) || spec.sequence.length === 0) {
    throw new DomainError('ROTATION_INVALID', 'Rotation sequence must contain at least 1 day');
  }
}

function slotForDate(spec: RotationPatternSpec, localDate: string): RotationSlot | null {
  if (diffDaysLocalDate(spec.startDate, localDate) < 0) return null;
  if (spec.endDate !== null && diffDaysLocalDate(localDate, spec.endDate) < 0) return null;

  const offset = diffDaysLocalDate(spec.anchorDate, localDate);
  const len = spec.sequence.length;
  const idx = ((offset % len) + len) % len;
  return spec.sequence[idx]!;
}

/**
 * Generates deterministic day-by-day occurrences across `[rangeStart, rangeEnd]` inclusive.
 * If one or more temporary patterns cover a date, the most recent temporary override takes
 * precedence for that date; once the temporary pattern ends, the base pattern resumes using
 * its original `anchorDate` (T27).
 */
export function generateRotationOccurrences(params: {
  readonly basePattern: RotationPatternSpec;
  readonly temporaryOverrides?: readonly RotationPatternSpec[];
  readonly rangeStart: string;
  readonly rangeEnd: string;
}): readonly GeneratedOccurrence[] {
  validateRotationPattern(params.basePattern);
  parseLocalDate(params.rangeStart);
  parseLocalDate(params.rangeEnd);
  const totalDays = diffDaysLocalDate(params.rangeStart, params.rangeEnd);
  if (totalDays < 0) {
    throw new DomainError('INVALID_DATE_RANGE', 'Rotation rangeEnd must be >= rangeStart');
  }
  if (totalDays > 3660) {
    throw new DomainError('INVALID_DATE_RANGE', 'Rotation generation range cannot exceed 10 years');
  }

  const overrides = params.temporaryOverrides ?? [];
  for (const ov of overrides) {
    validateRotationPattern(ov);
  }

  const results: GeneratedOccurrence[] = [];
  for (let d = 0; d <= totalDays; d += 1) {
    const localDate = addDaysToLocalDate(params.rangeStart, d);

    let chosenPattern: RotationPatternSpec | null = null;
    let chosenSlot: RotationSlot | null = null;
    let isFromTemporaryOverride = false;

    // Last matching temporary override wins for the bounded override window.
    for (let i = overrides.length - 1; i >= 0; i -= 1) {
      const ov = overrides[i]!;
      const slot = slotForDate(ov, localDate);
      if (slot !== null) {
        chosenPattern = ov;
        chosenSlot = slot;
        isFromTemporaryOverride = true;
        break;
      }
    }

    if (chosenSlot === null) {
      const baseSlot = slotForDate(params.basePattern, localDate);
      if (baseSlot !== null) {
        chosenPattern = params.basePattern;
        chosenSlot = baseSlot;
      }
    }

    if (chosenPattern && chosenSlot) {
      results.push({
        localDate,
        patternId: chosenPattern.id,
        occurrenceKey: `${chosenPattern.id}:${localDate}`,
        templateId: chosenSlot.templateId,
        isFromTemporaryOverride,
      });
    }
  }

  return results;
}

/** Helper builder for common 4-on-4-off rotation sequence. */
export function buildFourOnFourOffSequence(workTemplateId: string): readonly RotationSlot[] {
  return [
    { templateId: workTemplateId },
    { templateId: workTemplateId },
    { templateId: workTemplateId },
    { templateId: workTemplateId },
    { templateId: null },
    { templateId: null },
    { templateId: null },
    { templateId: null },
  ];
}

/** Helper builder for standard 2-2-3 (Pitman) 14-day rotation sequence. */
export function buildTwoTwoThreeSequence(workTemplateId: string): readonly RotationSlot[] {
  const on = { templateId: workTemplateId };
  const off = { templateId: null };
  return [on, on, off, off, on, on, on, off, off, on, on, off, off, off];
}
