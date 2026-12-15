import { describe, expect, it } from 'vitest';
import type {
  DayOverride,
  LeaveRequest,
  ManualShift,
  PrivateEvent,
  RepeatingCommitment,
  RotaConfig,
  ShiftType,
} from '../types';
import {
  detectScheduleWarningsForRange,
  expandCommitmentsForRange,
  findClashFreeAppointmentSlots,
  formatCommitmentDaysSummary,
  parseAppointmentQuery,
  partitionDayWarnings,
} from './clashEngine';

const TZ = 'Europe/London';

const SHIFT_TYPES: ShiftType[] = [
  {
    id: 'st_early',
    ownerId: 'u1',
    name: 'Early',
    code: 'E',
    isOff: false,
    startTime: '07:00',
    endTime: '15:00',
    unpaidBreakMinutes: 30,
    color: 'amber',
  },
  {
    id: 'st_late',
    ownerId: 'u1',
    name: 'Late',
    code: 'L',
    isOff: false,
    startTime: '14:00',
    endTime: '23:00',
    unpaidBreakMinutes: 30,
    color: 'sky',
  },
  {
    id: 'st_off',
    ownerId: 'u1',
    name: 'Off',
    code: 'O',
    isOff: true,
    startTime: '',
    endTime: '',
    unpaidBreakMinutes: 0,
    color: 'slate',
  },
];

describe('clashEngine — Stage 2 clashes, commitments & appointments finder', () => {
  it('expands repeating commitments respecting weekdays, start/end dates, and privacy flag', () => {
    const priv: RepeatingCommitment = {
      id: 'c_school',
      ownerId: 'u1',
      title: 'School pickup',
      daysOfWeek: [1, 3, 5], // Mon, Wed, Fri
      startTime: '15:00',
      endTime: '15:45',
      startDate: '2026-06-01', // Monday
      endDate: '2026-06-04', // Thursday (so Friday June 5 should NOT match)
      color: 'violet',
      note: 'Main gate',
    };
    const shared: RepeatingCommitment = {
      id: 'c_swim',
      ownerId: 'u1',
      title: 'Swim club',
      daysOfWeek: [2], // Tuesday
      startTime: '18:00',
      endTime: '19:00',
      startDate: '',
      endDate: '',
      color: 'teal',
      note: '',
    };

    const expanded = expandCommitmentsForRange({
      privateCommitments: [priv],
      sharedCommitments: [shared],
      startDateIso: '2026-06-01',
      dayCount: 7,
      timeZone: TZ,
    });

    expect(expanded['2026-06-01']?.map((o) => o.title)).toEqual(['School pickup']);
    expect(expanded['2026-06-01']?.[0].isShared).toBe(false);
    expect(expanded['2026-06-02']?.map((o) => o.title)).toEqual(['Swim club']);
    expect(expanded['2026-06-02']?.[0].isShared).toBe(true);
    expect(expanded['2026-06-03']?.map((o) => o.title)).toEqual(['School pickup']);
    expect(expanded['2026-06-05']).toBeUndefined(); // After endDate
    expect(formatCommitmentDaysSummary([1, 2, 3, 4, 5])).toBe('Mon–Fri');
    expect(formatCommitmentDaysSummary([6, 0])).toBe('Weekends');
  });

  it('enforces NO default minimum rest and only flags short rest when user sets minRestHours > 0', () => {
    // 2026-06-01 Late (14:00-23:00), 2026-06-02 Early (07:00-15:00) -> 8h rest
    const rota: RotaConfig = {
      ownerId: 'u1',
      patternName: 'Late to Early',
      cycleStartDate: '2026-06-01',
      cycleDays: ['st_late', 'st_early', 'st_off'],
      timeZone: TZ,
    };

    // With minRestHours omitted (no default) -> 0 short-rest warnings
    const withoutRest = detectScheduleWarningsForRange({
      startDateIso: '2026-06-01',
      dayCount: 3,
      timeZone: TZ,
      rotaConfig: rota,
      shiftTypes: SHIFT_TYPES,
      dayOverrides: [],
      manualShifts: [],
    });
    expect(withoutRest['2026-06-02'] ?? []).toHaveLength(0);

    // With minRestHours = 11 -> flags 8h rest on 2026-06-02
    const with11h = detectScheduleWarningsForRange({
      startDateIso: '2026-06-01',
      dayCount: 3,
      timeZone: TZ,
      rotaConfig: rota,
      shiftTypes: SHIFT_TYPES,
      dayOverrides: [],
      manualShifts: [],
      minRestHours: 11,
    });
    const day2Warnings = with11h['2026-06-02'] ?? [];
    expect(day2Warnings).toHaveLength(1);
    expect(day2Warnings[0].kind).toBe('short_rest');
    expect(day2Warnings[0].detail).toContain('8h');
    expect(day2Warnings[0].detail).toContain('11h');

    // With minRestHours = 8 -> 8h rest is NOT under 8h, so no warning
    const with8h = detectScheduleWarningsForRange({
      startDateIso: '2026-06-01',
      dayCount: 3,
      timeZone: TZ,
      rotaConfig: rota,
      shiftTypes: SHIFT_TYPES,
      dayOverrides: [],
      manualShifts: [],
      minRestHours: 8,
    });
    expect(with8h['2026-06-02'] ?? []).toHaveLength(0);
  });

  it('flags overlaps across shifts, repeating commitments, leave, and timed events, and supports per-day dismissal', () => {
    const rota: RotaConfig = {
      ownerId: 'u1',
      patternName: 'Test',
      cycleStartDate: '2026-06-01',
      cycleDays: ['st_late', 'st_off', 'st_early'],
      timeZone: TZ,
    };
    const manualOverlap: ManualShift = {
      id: 'ms_1',
      ownerId: 'u1',
      date: '2026-06-01',
      title: 'Cover Shift',
      code: 'CV',
      startTime: '16:00',
      endTime: '20:00',
      unpaidBreakMinutes: 0,
      color: 'rose',
    };
    const commitment: RepeatingCommitment = {
      id: 'c_pickup',
      ownerId: 'u1',
      title: 'School pickup',
      daysOfWeek: [1, 2], // Mon Jun 1 (clashes with Late) & Tue Jun 2 (clashes with Leave)
      startTime: '15:00',
      endTime: '15:45',
      startDate: '',
      endDate: '',
      color: 'violet',
      note: '',
    };
    const leave: LeaveRequest = {
      id: 'lr_1',
      ownerId: 'u1',
      title: 'Summer Break',
      startDate: '2026-06-02',
      endDate: '2026-06-02',
      deductionAmount: 1,
      status: 'approved',
      note: '',
      sharedEventId: '',
    };
    const dentist: PrivateEvent = {
      id: 'pe_dentist',
      ownerId: 'u1',
      title: 'Dentist',
      kind: 'event',
      startAt: '2026-06-03T09:00',
      endAt: '2026-06-03T10:00',
      location: '',
      notes: '',
      completed: false,
    };
    const override: DayOverride[] = [];

    const warnings = detectScheduleWarningsForRange({
      startDateIso: '2026-06-01',
      dayCount: 3,
      timeZone: TZ,
      rotaConfig: rota,
      shiftTypes: SHIFT_TYPES,
      dayOverrides: override,
      manualShifts: [manualOverlap],
      leaveRequests: [leave],
      privateCommitments: [commitment],
      privateEvents: [dentist],
    });

    // Jun 1: shift overlap + commitment overlap with both shifts
    expect(warnings['2026-06-01']?.some((w) => w.kind === 'shift_overlap')).toBe(true);
    expect(warnings['2026-06-01']?.some((w) => w.kind === 'commitment_overlap')).toBe(true);

    // Jun 2: commitment during booked leave
    expect(warnings['2026-06-02']?.some((w) => w.kind === 'leave_overlap')).toBe(true);

    // Jun 3: dentist overlaps Early shift
    expect(warnings['2026-06-03']?.some((w) => w.kind === 'event_overlap')).toBe(true);

    // Dismissing Jun 3 hides it from active and places it in dismissed
    const jun3 = warnings['2026-06-03'] ?? [];
    const partitioned = partitionDayWarnings(jun3, {
      id: '2026-06-03',
      ownerId: 'u1',
      date: '2026-06-03',
      dismissedKeys: jun3.map((w) => w.key),
    });
    expect(partitioned.active).toHaveLength(0);
    expect(partitioned.dismissed).toHaveLength(jun3.length);
  });

  it('parses appointment queries and suggests clash-free days avoiding shifts, commitments, and leave', () => {
    const parsed = parseAppointmentQuery('Dentist, 1.5 hours, weekday morning');
    expect(parsed.title).toBe('Dentist');
    expect(parsed.durationMinutes).toBe(90);
    expect(parsed.timeOfDay).toBe('morning');
    expect(parsed.dayFilter).toBe('weekdays');

    // Mon Jun 1: Early (07:00-15:00) -> busy all morning
    // Tue Jun 2: Booked leave -> skipped
    // Wed Jun 3: Off, but commitment 08:30-12:00 -> no 90m morning gap left
    // Thu Jun 4: Off, completely clear -> top pick!
    // Fri Jun 5: Late (14:00-23:00) -> free all morning 08:00-12:30!
    const rota: RotaConfig = {
      ownerId: 'u1',
      patternName: 'Week',
      cycleStartDate: '2026-06-01',
      cycleDays: ['st_early', 'st_off', 'st_off', 'st_off', 'st_late', 'st_off', 'st_off'],
      timeZone: TZ,
    };

    const slots = findClashFreeAppointmentSlots({
      todayIso: '2026-06-01',
      nowMs: Date.UTC(2026, 5, 1, 6, 0),
      horizonDays: 7,
      durationMinutes: 90,
      timeOfDay: 'morning',
      dayFilter: 'weekdays',
      timeZone: TZ,
      rotaConfig: rota,
      shiftTypes: SHIFT_TYPES,
      dayOverrides: [],
      manualShifts: [],
      leaveRequests: [
        {
          id: 'lr_tue',
          ownerId: 'u1',
          title: 'Leave',
          startDate: '2026-06-02',
          endDate: '2026-06-02',
          deductionAmount: 1,
          status: 'approved',
          note: '',
          sharedEventId: '',
        },
      ],
      privateCommitments: [
        {
          id: 'c_wed',
          ownerId: 'u1',
          title: 'Caring duty',
          daysOfWeek: [3], // Wednesday
          startTime: '08:30',
          endTime: '12:00',
          startDate: '',
          endDate: '',
          color: 'violet',
          note: '',
        },
      ],
    });

    const dates = slots.map((s) => s.date);
    expect(dates).not.toContain('2026-06-01'); // Early shift
    expect(dates).not.toContain('2026-06-02'); // Leave
    expect(dates).not.toContain('2026-06-03'); // Blocked by commitment
    expect(dates).not.toContain('2026-06-06'); // Saturday (weekdays only)
    expect(dates).not.toContain('2026-06-07'); // Sunday (weekdays only)
    expect(dates[0]).toBe('2026-06-04'); // Full day off ranked first!
    expect(dates).toContain('2026-06-05'); // Morning free before Late shift
  });
});
