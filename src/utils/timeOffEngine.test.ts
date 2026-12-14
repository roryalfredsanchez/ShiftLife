import { describe, expect, it } from 'vitest';
import type { RotaConfig, ShiftType } from '../types';
import {
  computeBestLeaveSuggestions,
  computeLeaveRequestTotals,
  computeTripCountdown,
  encodeChecklistItem,
  getUkBankHolidaysForYear,
  parseChecklistItem,
} from './timeOffEngine';

describe('timeOffEngine', () => {
  it('returns accurate UK bank holidays for England & Wales, Scotland, and Northern Ireland', () => {
    const ew2026 = getUkBankHolidaysForYear(2026, 'england-and-wales');
    const ewDates = ew2026.map((h) => h.date);
    expect(ew2026).toHaveLength(8);
    expect(ewDates).toContain('2026-01-01');
    expect(ewDates).toContain('2026-04-03'); // Good Friday 2026
    expect(ewDates).toContain('2026-04-06'); // Easter Monday 2026
    expect(ewDates).toContain('2026-05-04'); // Early May
    expect(ewDates).toContain('2026-05-25'); // Spring
    expect(ewDates).toContain('2026-08-31'); // Summer
    expect(ewDates).toContain('2026-12-25'); // Christmas Day (Friday)
    expect(ewDates).toContain('2026-12-28'); // Boxing Day substitute Monday

    const scot2026 = getUkBankHolidaysForYear(2026, 'scotland');
    expect(scot2026.map((h) => h.date)).toContain('2026-01-02');
    expect(scot2026.map((h) => h.date)).toContain('2026-08-03'); // First Monday of August
    expect(scot2026.map((h) => h.date)).toContain('2026-11-30'); // St Andrew's Day
    expect(scot2026.map((h) => h.date)).not.toContain('2026-04-06'); // No Easter Monday

    const ni2026 = getUkBankHolidaysForYear(2026, 'northern-ireland');
    expect(ni2026.map((h) => h.date)).toContain('2026-03-17'); // St Patrick's Day
    expect(ni2026.map((h) => h.date)).toContain('2026-07-13'); // 12 July 2026 is Sunday -> Mon 13 July substitute
  });

  it('suggests high-value leave windows maximising time off and partner overlap', () => {
    const dayType: ShiftType = {
      id: 'st_day',
      ownerId: 'u1',
      name: 'Day',
      code: 'D',
      isOff: false,
      startTime: '07:00',
      endTime: '19:00',
      unpaidBreakMinutes: 30,
      color: 'amber',
    };
    const offType: ShiftType = {
      id: 'st_off',
      ownerId: 'u1',
      name: 'Off',
      code: 'O',
      isOff: true,
      startTime: '',
      endTime: '',
      unpaidBreakMinutes: 0,
      color: 'slate',
    };
    // 4-on 4-off pattern for user
    const rotaConfig: RotaConfig = {
      ownerId: 'u1',
      patternName: '4 on 4 off',
      cycleStartDate: '2026-05-01',
      cycleDays: ['st_day', 'st_day', 'st_day', 'st_day', 'st_off', 'st_off', 'st_off', 'st_off'],
      timeZone: 'Europe/London',
    };
    // Partner also off on overlapping dates
    const partnerRota: RotaConfig = {
      ownerId: 'u2',
      patternName: 'Partner rota',
      cycleStartDate: '2026-05-03',
      cycleDays: ['st_off', 'st_off', 'st_off', 'st_off', 'st_day', 'st_day', 'st_day', 'st_day'],
      timeZone: 'Europe/London',
    };

    const suggestions = computeBestLeaveSuggestions({
      todayIso: '2026-05-01',
      timeZone: 'Europe/London',
      region: 'england-and-wales',
      horizonDays: 90,
      maxLeaveDays: 4,
      rotaConfig,
      rotaPatterns: [],
      shiftTypes: [dayType, offType],
      dayOverrides: [],
      manualShifts: [],
      myPartnerShifts: [],
      partnerLinked: true,
      partnerDisplayName: 'Alex Smith',
      partnerRotaConfig: partnerRota,
      partnerRotaPatterns: [],
      partnerShiftTypes: [dayType, offType],
      partnerManualShifts: [],
      partnerShifts: [],
    });

    expect(suggestions.length).toBeGreaterThan(0);
    // Booking 4 working days on 4-on-4-off bridges two 4-off blocks -> 12 consecutive days off!
    const best = suggestions.find((s) => s.totalConsecutiveDaysOff >= 10);
    expect(best).toBeDefined();
    expect(best!.leaveDaysRequired).toBeLessThanOrEqual(4);
    expect(best!.daysTogetherWithPartner).toBeGreaterThan(0);
    expect(best!.reason).toContain('Alex');
  });

  it('computes trip countdowns, checklists, and leave request totals accurately', () => {
    const encoded = encodeChecklistItem(true, 'Passports');
    expect(encoded).toBe('1:Passports');
    expect(parseChecklistItem(encoded)).toEqual({ done: true, text: 'Passports' });

    const countdown = computeTripCountdown(
      {
        startDate: '2026-07-10',
        endDate: '2026-07-17',
        checklist: ['1:Passports', '0:Suncream', '1:Charger'],
      },
      '2026-07-01'
    );
    expect(countdown).toEqual({
      status: 'upcoming',
      daysUntilStart: 9,
      nights: 7,
      checklistDone: 2,
      checklistTotal: 3,
    });

    const totals = computeLeaveRequestTotals(
      [
        {
          id: 'lr1',
          ownerId: 'u1',
          title: 'Cornwall',
          startDate: '2026-07-10',
          endDate: '2026-07-14',
          deductionAmount: 3,
          status: 'approved',
          note: '',
          sharedEventId: '',
        },
        {
          id: 'lr2',
          ownerId: 'u1',
          title: 'Autumn break',
          startDate: '2026-10-12',
          endDate: '2026-10-14',
          deductionAmount: 2,
          status: 'requested',
          note: '',
          sharedEventId: '',
        },
        {
          id: 'lr3',
          ownerId: 'u1',
          title: 'Declined',
          startDate: '2026-08-01',
          endDate: '2026-08-02',
          deductionAmount: 2,
          status: 'declined',
          note: '',
          sharedEventId: '',
        },
      ],
      '2026-04-01',
      '2027-03-31'
    );
    expect(totals).toEqual({ approvedAmount: 3, pendingAmount: 2, plannedAmount: 0 });
  });

  it('does not double-count overnight night shifts onto the post-night recovery day', () => {
    // 2 imported overnight night shifts (Mon 22:00->Tue 06:00, Tue 22:00->Wed 06:00 BST)
    // followed by days off Wed..Sun. Only 2 leave days (Mon & Tue) should be needed, NOT 3!
    const suggestions = computeBestLeaveSuggestions({
      todayIso: '2026-05-01',
      timeZone: 'Europe/London',
      region: 'england-and-wales',
      horizonDays: 60,
      maxLeaveDays: 2,
      rotaConfig: null,
      rotaPatterns: [],
      shiftTypes: [],
      dayOverrides: [],
      manualShifts: [],
      myPartnerShifts: [
        {
          id: 'ns_1',
          ownerId: 'u1',
          title: 'Night 1',
          kind: 'shift',
          shiftCategory: 'night',
          startAt: '2026-05-04T21:00:00.000Z', // 22:00 BST Mon May 4
          endAt: '2026-05-05T05:00:00.000Z',   // 06:00 BST Tue May 5
          location: 'Ward 4',
        },
        {
          id: 'ns_2',
          ownerId: 'u1',
          title: 'Night 2',
          kind: 'shift',
          shiftCategory: 'night',
          startAt: '2026-05-05T21:00:00.000Z', // 22:00 BST Tue May 5
          endAt: '2026-05-06T05:00:00.000Z',   // 06:00 BST Wed May 6
          location: 'Ward 4',
        },
        {
          id: 'ns_3',
          ownerId: 'u1',
          title: 'Night 3',
          kind: 'shift',
          shiftCategory: 'night',
          startAt: '2026-05-11T21:00:00.000Z',
          endAt: '2026-05-12T05:00:00.000Z',
          location: 'Ward 4',
        },
        {
          id: 'ns_4',
          ownerId: 'u1',
          title: 'Night 4',
          kind: 'shift',
          shiftCategory: 'night',
          startAt: '2026-05-12T21:00:00.000Z',
          endAt: '2026-05-13T05:00:00.000Z',
          location: 'Ward 4',
        },
        {
          id: 'ns_5',
          ownerId: 'u1',
          title: 'Night 5',
          kind: 'shift',
          shiftCategory: 'night',
          startAt: '2026-05-13T21:00:00.000Z',
          endAt: '2026-05-14T05:00:00.000Z',
          location: 'Ward 4',
        },
        {
          id: 'ns_6',
          ownerId: 'u1',
          title: 'Night 6',
          kind: 'shift',
          shiftCategory: 'night',
          startAt: '2026-05-14T21:00:00.000Z',
          endAt: '2026-05-15T05:00:00.000Z',
          location: 'Ward 4',
        },
      ],
      partnerLinked: false,
    });

    const bridge = suggestions.find((s) => s.leaveDates.includes('2026-05-04'));
    expect(bridge).toBeDefined();
    expect(bridge!.leaveDates).toEqual(['2026-05-04', '2026-05-05']);
    expect(bridge!.leaveDates).not.toContain('2026-05-06');
    expect(bridge!.totalConsecutiveDaysOff).toBe(9);
  });

  it('handles UK DST spring-forward / autumn fall-back and cross-timezone partner shifts accurately', () => {
    const nightType: ShiftType = {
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
    const offType: ShiftType = {
      id: 'st_off',
      ownerId: 'u1',
      name: 'Off',
      code: 'O',
      isOff: true,
      startTime: '',
      endTime: '',
      unpaidBreakMinutes: 0,
      color: 'slate',
    };

    // Across UK Spring Forward (Sun 29 Mar 2026) and Good Friday / Easter Monday (3 & 6 Apr 2026)
    const rotaConfig: RotaConfig = {
      ownerId: 'u1',
      patternName: '2 nights 4 off',
      cycleStartDate: '2026-03-27',
      cycleDays: ['st_night', 'st_night', 'st_off', 'st_off', 'st_off', 'st_off'],
      timeZone: 'Europe/London',
    };

    // Partner in America/New_York with an away 3-day trip overlapping Mar 29–31 UTC
    const suggestions = computeBestLeaveSuggestions({
      todayIso: '2026-03-20',
      timeZone: 'Europe/London',
      region: 'england-and-wales',
      horizonDays: 60,
      maxLeaveDays: 4,
      rotaConfig,
      rotaPatterns: [],
      shiftTypes: [nightType, offType],
      dayOverrides: [],
      manualShifts: [],
      myPartnerShifts: [],
      partnerLinked: true,
      partnerDisplayName: 'Sam',
      partnerRotaConfig: {
        ownerId: 'u2',
        patternName: 'NY off',
        cycleStartDate: '2026-03-20',
        cycleDays: ['st_off'],
        timeZone: 'America/New_York',
      },
      partnerShiftTypes: [offType],
      partnerShifts: [
        {
          id: 'trip_ny_1',
          ownerId: 'u2',
          title: 'JFK–LHR 3-day trip',
          kind: 'trip',
          shiftCategory: 'travel',
          startAt: '2026-03-29T13:00:00.000Z',
          endAt: '2026-03-31T20:00:00.000Z',
          location: 'Away',
          isAwayFromHome: true,
        },
      ],
    });

    expect(suggestions.length).toBeGreaterThan(0);
    // All dates must be valid YYYY-MM-DD with no NaN or clock-change drift
    for (const s of suggestions) {
      expect(s.breakStartDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(s.breakEndDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(s.breakEndDate >= s.breakStartDate).toBe(true);
      expect(s.totalConsecutiveDaysOff).toBeGreaterThanOrEqual(s.leaveDaysRequired + 2);
    }
  });
});
