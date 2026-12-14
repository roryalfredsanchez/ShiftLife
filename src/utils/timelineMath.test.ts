import { describe, expect, it } from 'vitest';
import type { ManualShift, RotaConfig, ShiftType } from '../types';
import { resolveWallClockToUtcMs } from './rotaEngine';
import { buildSevenDayTimeline, findUpcomingDaysOffRuns } from './timelineMath';

const NIGHT: ShiftType = {
  id: 'st_night',
  ownerId: 'u1',
  name: 'Night',
  code: 'N',
  isOff: false,
  startTime: '22:00',
  endTime: '06:00',
  unpaidBreakMinutes: 30,
  color: 'indigo',
};

const OFF: ShiftType = {
  id: 'st_off',
  ownerId: 'u1',
  name: 'Off',
  code: 'Off',
  isOff: true,
  startTime: '',
  endTime: '',
  unpaidBreakMinutes: 0,
  color: 'slate',
};

describe('SevenDayTimeline math — overnight shifts, DST spans & dual partner lanes', () => {
  it('splits overnight shifts cleanly across midnight and highlights both halves for the next shift', () => {
    const manual: ManualShift[] = [
      {
        id: 'ms_night',
        ownerId: 'u1',
        date: '2026-02-10',
        title: 'Night',
        code: 'N',
        startTime: '22:00',
        endTime: '06:00',
        unpaidBreakMinutes: 30,
        color: 'indigo',
      },
    ];

    const nowMs = resolveWallClockToUtcMs('2026-02-10', '12:00', 'Europe/London');
    const shiftStart = resolveWallClockToUtcMs('2026-02-10', '22:00', 'Europe/London');
    const shiftEnd = resolveWallClockToUtcMs('2026-02-11', '06:00', 'Europe/London');

    const rows = buildSevenDayTimeline({
      nowMs,
      timeZone: 'Europe/London',
      myRotaConfig: null,
      myShiftTypes: [],
      myDayOverrides: [],
      myManualShifts: manual,
      myPartnerShifts: [],
      highlightShift: { date: '2026-02-10', startUtcMs: shiftStart, endUtcMs: shiftEnd },
      hasPartner: false,
      partnerRotaConfig: null,
      partnerShiftTypes: [],
      partnerManualShifts: [],
      partnerShifts: [],
    });

    expect(rows).toHaveLength(7);
    // Day 0 (2026-02-10): 22:00–24:00 (left 91.67%, width 8.33%, continuesToNext = true)
    expect(rows[0].myBlocks).toHaveLength(1);
    expect(rows[0].myBlocks[0].leftPct).toBeCloseTo((22 / 24) * 100, 2);
    expect(rows[0].myBlocks[0].widthPct).toBeCloseTo((2 / 24) * 100, 2);
    expect(rows[0].myBlocks[0].continuesFromPrev).toBe(false);
    expect(rows[0].myBlocks[0].continuesToNext).toBe(true);
    expect(rows[0].myBlocks[0].isHighlightShift).toBe(true);
    expect(rows[0].nowPct).toBeCloseTo(50, 1);

    // Day 1 (2026-02-11): 00:00–06:00 spillover (left 0%, width 25%, continuesFromPrev = true)
    expect(rows[1].myBlocks).toHaveLength(1);
    expect(rows[1].myBlocks[0].leftPct).toBeCloseTo(0, 2);
    expect(rows[1].myBlocks[0].widthPct).toBeCloseTo(25, 2);
    expect(rows[1].myBlocks[0].continuesFromPrev).toBe(true);
    expect(rows[1].myBlocks[0].continuesToNext).toBe(false);
    expect(rows[1].myBlocks[0].isHighlightShift).toBe(true);
  });

  it('computes dual partner lanes and soft-teal mutual free bands accurately', () => {
    // On 2026-06-10: You work 07:00–13:00; Partner works 17:00–22:00 -> Both free 13:00–17:00 (4h)
    const myManual: ManualShift[] = [
      {
        id: 'm1',
        ownerId: 'u1',
        date: '2026-06-10',
        title: 'Early',
        code: 'E',
        startTime: '07:00',
        endTime: '13:00',
        unpaidBreakMinutes: 0,
        color: 'amber',
      },
    ];
    const partnerManual: ManualShift[] = [
      {
        id: 'p1',
        ownerId: 'u2',
        date: '2026-06-10',
        title: 'Evening',
        code: 'Ev',
        startTime: '17:00',
        endTime: '22:00',
        unpaidBreakMinutes: 0,
        color: 'sky',
      },
    ];

    const nowMs = resolveWallClockToUtcMs('2026-06-10', '08:00', 'Europe/London');
    const rows = buildSevenDayTimeline({
      nowMs,
      timeZone: 'Europe/London',
      myRotaConfig: null,
      myShiftTypes: [],
      myDayOverrides: [],
      myManualShifts: myManual,
      myPartnerShifts: [],
      highlightShift: null,
      hasPartner: true,
      partnerRotaConfig: null,
      partnerShiftTypes: [],
      partnerManualShifts: partnerManual,
      partnerShifts: [],
    });

    expect(rows[0].myBlocks).toHaveLength(1);
    expect(rows[0].partnerBlocks).toHaveLength(1);
    expect(rows[0].mutualFreeBands).toHaveLength(1);
    expect(rows[0].mutualFreeBands[0].startLabel).toBe('13:00');
    expect(rows[0].mutualFreeBands[0].endLabel).toBe('17:00');
    expect(rows[0].mutualFreeBands[0].durationMinutes).toBe(240);
    // Day 1: both completely off -> full daytime 07:00–22:00 band highlighted
    expect(rows[1].mutualFreeBands).toHaveLength(1);
    expect(rows[1].mutualFreeBands[0].isFullDayOff).toBe(true);
  });

  it('finds upcoming consecutive runs of days off', () => {
    const config: RotaConfig = {
      ownerId: 'u1',
      patternName: '2 on 2 off',
      cycleStartDate: '2026-03-01',
      cycleDays: ['st_night', 'st_night', 'st_off', 'st_off'],
      timeZone: 'Europe/London',
    };
    const nowMs = resolveWallClockToUtcMs('2026-03-01', '10:00', 'Europe/London');
    const runs = findUpcomingDaysOffRuns(nowMs, config, [NIGHT, OFF], [], [], 3, 30);

    expect(runs).toHaveLength(3);
    expect(runs[0]).toEqual({
      startDate: '2026-03-03',
      endDate: '2026-03-04',
      lengthDays: 2,
      startsInDays: 2,
      isCurrent: false,
    });
    expect(runs[1].startDate).toBe('2026-03-07');
    expect(runs[2].startDate).toBe('2026-03-11');
  });
});
