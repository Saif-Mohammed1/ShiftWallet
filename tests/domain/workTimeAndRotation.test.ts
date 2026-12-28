import { DomainError } from '../../src/core/domain/errors';
import {
  buildFourOnFourOffSequence,
  buildTwoTwoThreeSequence,
  generateRotationOccurrences,
} from '../../src/core/domain/work/rotation';
import {
  computeNightOverlapMinutes,
  computePaidMinutes,
  computeUniqueWorkedMinutes,
  detectShiftOverlaps,
  resolveLocalDateTimeInZone,
  resolveShiftInstants,
  validateShiftBreaks,
} from '../../src/core/domain/work/shiftTime';

describe('Work Time Domain — Overnight, Breaks, DST & Rotations (T23, T24, T25, T26, T27)', () => {
  it('T23: 15:00-07:00 next day + 60m unpaid break = 900m (15h) paid on normal day in Africa/Cairo', () => {
    const resolved = resolveShiftInstants({
      localDate: '2026-12-10',
      startLocalMin: 15 * 60,
      endLocalMin: 7 * 60,
      timeZone: 'Africa/Cairo',
    });
    expect(resolved.crossesMidnight).toBe(true);
    expect(resolved.endLocalDate).toBe('2026-12-11');
    expect(resolved.durationMin).toBe(960); // 16 hours elapsed
    expect(computePaidMinutes(resolved.durationMin, 60)).toBe(900); // 15 hours paid
  });

  it('T24: rejects overlapping breaks and breaks outside shift bounds; keeps paid breaks separate', () => {
    const shift = resolveShiftInstants({
      localDate: '2026-12-10',
      startLocalMin: 9 * 60,
      endLocalMin: 17 * 60,
      timeZone: 'Africa/Cairo',
    });
    const b1Start = resolveLocalDateTimeInZone('2026-12-10', 12 * 60, 'Africa/Cairo');
    const b1End = resolveLocalDateTimeInZone('2026-12-10', 13 * 60, 'Africa/Cairo');
    const b2Start = resolveLocalDateTimeInZone('2026-12-10', 12 * 60 + 30, 'Africa/Cairo');
    const b2End = resolveLocalDateTimeInZone('2026-12-10', 13 * 60 + 30, 'Africa/Cairo');

    // Overlapping breaks refused
    expect(() =>
      validateShiftBreaks(shift.startUtc, shift.endUtc, [
        { startUtc: b1Start, endUtc: b1End, isPaid: false },
        { startUtc: b2Start, endUtc: b2End, isPaid: false },
      ]),
    ).toThrow(DomainError);

    // Out-of-bounds break refused
    const outsideEnd = resolveLocalDateTimeInZone('2026-12-10', 18 * 60, 'Africa/Cairo');
    expect(() =>
      validateShiftBreaks(shift.startUtc, shift.endUtc, [
        { startUtc: b1Start, endUtc: outsideEnd, isPaid: false },
      ]),
    ).toThrow(DomainError);

    // Valid non-overlapping unpaid + paid breaks
    const b3Start = resolveLocalDateTimeInZone('2026-12-10', 15 * 60, 'Africa/Cairo');
    const b3End = resolveLocalDateTimeInZone('2026-12-10', 15 * 60 + 15, 'Africa/Cairo');
    const summary = validateShiftBreaks(shift.startUtc, shift.endUtc, [
      { startUtc: b1Start, endUtc: b1End, isPaid: false },
      { startUtc: b3Start, endUtc: b3End, isPaid: true },
    ]);
    expect(summary.unpaidBreakMin).toBe(60);
    expect(summary.paidBreakMin).toBe(15);
    expect(computePaidMinutes(shift.durationMin, summary.unpaidBreakMin)).toBe(420);
  });

  it('T25: DST spring-forward gap & fall-back repeated hour prompt ambiguity and measure true instant duration', () => {
    // America/New_York spring-forward: 2026-03-08 02:00 jumps to 03:00 (02:30 does not exist)
    let gapErr: unknown;
    try {
      resolveLocalDateTimeInZone('2026-03-08', 2 * 60 + 30, 'America/New_York', 'REJECT');
    } catch (e) {
      gapErr = e;
    }
    expect(gapErr).toBeInstanceOf(DomainError);
    expect((gapErr as DomainError).code).toBe('DST_NONEXISTENT_LOCAL_TIME');

    // Overnight 22:00 -> 06:00 across spring-forward is 7 hours (420m), NOT 8 hours (480m)
    const springOvernight = resolveShiftInstants({
      localDate: '2026-03-07',
      startLocalMin: 22 * 60,
      endLocalMin: 6 * 60,
      timeZone: 'America/New_York',
    });
    expect(springOvernight.durationMin).toBe(420);

    // America/New_York fall-back: 2026-11-01 01:30 occurs TWICE (EDT -04 and EST -05)
    let ambigErr: unknown;
    try {
      resolveLocalDateTimeInZone('2026-11-01', 1 * 60 + 30, 'America/New_York', 'REJECT');
    } catch (e) {
      ambigErr = e;
    }
    expect(ambigErr).toBeInstanceOf(DomainError);
    expect((ambigErr as DomainError).code).toBe('DST_AMBIGUOUS_LOCAL_TIME');

    const earlier = resolveLocalDateTimeInZone('2026-11-01', 1 * 60 + 30, 'America/New_York', 'EARLIER');
    const later = resolveLocalDateTimeInZone('2026-11-01', 1 * 60 + 30, 'America/New_York', 'LATER');
    expect(Date.parse(later) - Date.parse(earlier)).toBe(3_600_000);

    // Overnight 22:00 -> 06:00 across fall-back is 9 hours (540m), NOT 8 hours (480m)
    const fallOvernight = resolveShiftInstants({
      localDate: '2026-10-31',
      startLocalMin: 22 * 60,
      endLocalMin: 6 * 60,
      timeZone: 'America/New_York',
    });
    expect(fallOvernight.durationMin).toBe(540);
  });

  it('W07: detects cross-job overlap and deduplicates unique worked wall minutes without double counting', () => {
    const s1 = resolveShiftInstants({
      localDate: '2026-12-10',
      startLocalMin: 8 * 60,
      endLocalMin: 16 * 60,
      timeZone: 'Africa/Cairo',
    });
    const s2 = resolveShiftInstants({
      localDate: '2026-12-10',
      startLocalMin: 14 * 60,
      endLocalMin: 18 * 60,
      timeZone: 'Africa/Cairo',
    });
    const overlaps = detectShiftOverlaps(
      { id: 's2', jobId: 'job2', startUtc: s2.startUtc, endUtc: s2.endUtc },
      [{ id: 's1', jobId: 'job1', startUtc: s1.startUtc, endUtc: s1.endUtc }],
    );
    expect(overlaps).toHaveLength(1);
    // 08:00..16:00 + 14:00..18:00 = 08:00..18:00 = 10h = 600m unique (NOT 12h = 720m)
    expect(
      computeUniqueWorkedMinutes([
        { startUtc: s1.startUtc, endUtc: s1.endUtc },
        { startUtc: s2.startUtc, endUtc: s2.endUtc },
      ]),
    ).toBe(600);
  });

  it('computes exact night-window overlap minutes for overnight shifts (22:00-06:00)', () => {
    const s = resolveShiftInstants({
      localDate: '2026-12-10',
      startLocalMin: 15 * 60,
      endLocalMin: 7 * 60,
      timeZone: 'Africa/Cairo',
    });
    // 15:00..07:00 overlaps 22:00..06:00 for 8 full hours = 480 minutes
    expect(computeNightOverlapMinutes(s.startUtc, s.endUtc, 'Africa/Cairo', 22 * 60, 6 * 60)).toBe(480);
  });

  it('T27: temporary override rotation applies only to its bounded dates and resumes base anchor cleanly', () => {
    const base = {
      id: 'rot_base',
      anchorDate: '2026-12-01',
      startDate: '2026-12-01',
      endDate: null,
      isTemporary: false,
      sequence: buildFourOnFourOffSequence('tpl_day'),
    };
    const temp = {
      id: 'rot_temp',
      anchorDate: '2026-12-05',
      startDate: '2026-12-05',
      endDate: '2026-12-07',
      isTemporary: true,
      sequence: [{ templateId: 'tpl_night' }],
    };

    const occs = generateRotationOccurrences({
      basePattern: base,
      temporaryOverrides: [temp],
      rangeStart: '2026-12-01',
      rangeEnd: '2026-12-12',
    });
    expect(occs).toHaveLength(12);
    // Dec 1..4 = base ON (tpl_day)
    expect(occs.slice(0, 4).every((o) => o.templateId === 'tpl_day' && !o.isFromTemporaryOverride)).toBe(true);
    // Dec 5..7 = temporary override (tpl_night)
    expect(occs.slice(4, 7).every((o) => o.templateId === 'tpl_night' && o.isFromTemporaryOverride)).toBe(true);
    // Dec 8 = base day 8 (offset 7 -> OFF in 4-on-4-off)
    expect(occs[7]!.templateId).toBeNull();
    expect(occs[7]!.isFromTemporaryOverride).toBe(false);
    // Dec 9..12 = base resumes ON per original anchor (offset 8..11 -> 0..3 -> tpl_day)
    expect(occs.slice(8, 12).every((o) => o.templateId === 'tpl_day')).toBe(true);

    // 2-2-3 preset is 14 days with 7 work days and 7 off days
    const pitman = buildTwoTwoThreeSequence('tpl_day');
    expect(pitman).toHaveLength(14);
    expect(pitman.filter((s) => s.templateId !== null)).toHaveLength(7);
  });
});
