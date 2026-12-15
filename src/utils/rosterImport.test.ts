import { describe, expect, it } from 'vitest';
import type { DayOverride, PartnerShift, RosterCode } from '../types';
import { parseIcsCalendar } from './icsParser';
import {
  applyRosterCodeToDraft,
  buildDraftsFromIcs,
  buildDraftsFromScreenshot,
  buildRosterColorGroups,
  groupContiguousLeaveDates,
  recomputeDraftMatches,
  resolveColorForPartnerShift,
  type RawGeminiRosterEntry,
} from './rosterImport';

describe('rosterImport — screenshot & .ics preview, uncertainty flags, learned codes & deduplication', () => {
  it('flags uncertain dates, times, time zones, and unknown codes and applies learned codes immediately', () => {
    const rawFromGemini: RawGeminiRosterEntry[] = [
      {
        rawCode: 'E4',
        label: 'E4',
        startDate: '2026-12-20',
        startTime: '',
        endDate: '2026-12-20',
        endTime: '',
        detectedTimeZone: '',
        kind: 'shift',
        shiftCategory: 'day',
        isOff: false,
        isAwayFromHome: false,
        uncertainties: ['unknown_code', 'time', 'timezone'],
        uncertaintyNote: 'Code E4 not recognized and no times printed.',
      },
    ];

    const drafts = buildDraftsFromScreenshot({
      rawEntries: rawFromGemini,
      homeTimeZone: 'Europe/London',
      rosterCodes: [],
      existingPartnerShifts: [],
    });

    expect(drafts).toHaveLength(1);
    expect(drafts[0].uncertainties).toContain('unknown_code');
    expect(drafts[0].uncertainties).toContain('time');
    expect(drafts[0].uncertainties).toContain('timezone');

    // User teaches code E4 -> Early 06:00-14:00
    const taught: RosterCode = {
      id: 'rc_e4',
      ownerId: 'u1',
      code: 'E4',
      label: 'Early',
      isOff: false,
      isAwayFromHome: false,
      startTime: '06:00',
      endTime: '14:00',
      shiftCategory: 'day',
    };
    const updated = applyRosterCodeToDraft(drafts[0], taught);
    expect(updated.label).toBe('Early');
    expect(updated.startTime).toBe('06:00');
    expect(updated.endTime).toBe('14:00');
    expect(updated.uncertainties).not.toContain('unknown_code');
    expect(updated.uncertainties).not.toContain('time');
  });

  it('re-importing a screenshot updates changed shifts on the same date instead of duplicating them', () => {
    const existing: PartnerShift[] = [
      {
        id: 'ss_existing_dec20',
        ownerId: 'u1',
        title: 'Early',
        kind: 'shift',
        shiftCategory: 'day',
        startAt: '2026-12-20T06:00:00.000Z',
        endAt: '2026-12-20T14:00:00.000Z',
        location: '',
        isAwayFromHome: false,
        source: 'screenshot',
        externalUid: 'ss:2026-12-20:0',
      },
      {
        id: 'ss_existing_dec21',
        ownerId: 'u1',
        title: 'Late',
        kind: 'shift',
        shiftCategory: 'day',
        startAt: '2026-12-21T14:00:00.000Z',
        endAt: '2026-12-21T22:00:00.000Z',
        location: '',
        isAwayFromHome: false,
        source: 'screenshot',
        externalUid: 'ss:2026-12-21:0',
      },
    ];

    const reimported: RawGeminiRosterEntry[] = [
      {
        rawCode: 'E1',
        label: 'Early',
        startDate: '2026-12-20',
        startTime: '06:00',
        endDate: '2026-12-20',
        endTime: '14:00',
        detectedTimeZone: 'Europe/London',
        kind: 'shift',
        shiftCategory: 'day',
        isOff: false,
        isAwayFromHome: false,
        uncertainties: [],
        uncertaintyNote: '',
      },
      {
        rawCode: 'N1',
        label: 'Night',
        startDate: '2026-12-21',
        startTime: '22:00',
        endDate: '2026-12-22',
        endTime: '06:00',
        detectedTimeZone: 'Europe/London',
        kind: 'shift',
        shiftCategory: 'night',
        isOff: false,
        isAwayFromHome: false,
        uncertainties: [],
        uncertaintyNote: '',
      },
    ];

    const drafts = buildDraftsFromScreenshot({
      rawEntries: reimported,
      homeTimeZone: 'Europe/London',
      rosterCodes: [],
      existingPartnerShifts: existing,
    });

    // Dec 20 is unchanged and auto-deselected
    expect(drafts[0].matchStatus).toBe('unchanged');
    expect(drafts[0].matchedShiftId).toBe('ss_existing_dec20');
    expect(drafts[0].selected).toBe(false);

    // Dec 21 changed from Late to Night -> updates existing doc ID in place, zero duplicate!
    expect(drafts[1].matchStatus).toBe('updated');
    expect(drafts[1].matchedShiftId).toBe('ss_existing_dec21');
    expect(drafts[1].docId).toBe('ss_existing_dec21');
    expect(drafts[1].selected).toBe(true);
  });

  it('flags floating-time .ics entries as timezone uncertain and updates on re-import', () => {
    const ics = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:roster-floating-1@airline.example',
      'DTSTART:20261224T080000',
      'DTEND:20261224T160000',
      'SUMMARY:SBY1',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');

    const parsed = parseIcsCalendar(ics, 'Europe/London');
    const drafts = buildDraftsFromIcs({
      entries: parsed.entries,
      homeTimeZone: 'Europe/London',
      rosterCodes: [],
      existingPartnerShifts: [],
    });

    expect(drafts).toHaveLength(1);
    expect(drafts[0].uncertainties).toContain('timezone');
    expect(drafts[0].uncertainties).toContain('unknown_code');

    // Recompute against an existing saved shift with the same externalUid
    const existing: PartnerShift[] = [
      {
        id: drafts[0].docId,
        ownerId: 'u1',
        title: 'Standby',
        kind: 'shift',
        shiftCategory: 'on_call',
        startAt: '2026-12-24T08:00:00.000Z',
        endAt: '2026-12-24T16:00:00.000Z',
        location: '',
        isAwayFromHome: false,
        source: 'ics',
        externalUid: 'roster-floating-1@airline.example',
      },
    ];

    const rematched = recomputeDraftMatches(drafts, existing, 'Europe/London', true);
    expect(rematched[0].matchStatus).toBe('updated');
    expect(rematched[0].matchedShiftId).toBe(drafts[0].docId);
  });

  it('auto-rolls overnight screenshot shifts and keeps incomplete rows unselected so valid shifts can be saved immediately', () => {
    const rawFromGemini: RawGeminiRosterEntry[] = [
      {
        rawCode: 'N1',
        label: 'Night',
        startDate: '2026-12-15',
        startTime: '20:00',
        endDate: '2026-12-15', // Gemini omitted +1 day on an overnight shift
        endTime: '08:00',
        detectedTimeZone: 'Europe/London',
        kind: 'shift',
        shiftCategory: 'night',
        isOff: false,
        isAwayFromHome: false,
        uncertainties: [],
        uncertaintyNote: '',
      },
      {
        rawCode: 'L2',
        label: 'Late',
        startDate: '2026-12-16',
        startTime: '16:00',
        endDate: '2026-12-16',
        endTime: '24:00', // Midnight end of day
        detectedTimeZone: 'Europe/London',
        kind: 'shift',
        shiftCategory: 'swing',
        isOff: false,
        isAwayFromHome: false,
        uncertainties: [],
        uncertaintyNote: '',
      },
      {
        rawCode: 'SBY',
        label: 'SBY',
        startDate: '2026-12-17',
        startTime: '',
        endDate: '2026-12-17',
        endTime: '',
        detectedTimeZone: '',
        kind: 'shift',
        shiftCategory: 'on_call',
        isOff: false,
        isAwayFromHome: false,
        uncertainties: ['unknown_code', 'time'],
        uncertaintyNote: 'Standby code without times.',
      },
    ];

    const drafts = buildDraftsFromScreenshot({
      rawEntries: rawFromGemini,
      homeTimeZone: 'Europe/London',
      rosterCodes: [],
      existingPartnerShifts: [],
    });

    // Night shift auto-rolled to Dec 16 and selected
    expect(drafts[0].endDate).toBe('2026-12-16');
    expect(drafts[0].selected).toBe(true);

    // 24:00 shift normalized to 00:00 next day (Dec 17) and selected
    expect(drafts[1].endDate).toBe('2026-12-17');
    expect(drafts[1].endTime).toBe('00:00');
    expect(drafts[1].selected).toBe(true);

    // Incomplete code row stays unchecked so Confirm & Save is NOT blocked
    expect(drafts[2].selected).toBe(false);

    // Teaching SBY fills times AND automatically selects the row for saving
    const taught: RosterCode = {
      id: 'rc_sby',
      ownerId: 'u1',
      code: 'SBY',
      label: 'Standby',
      isOff: false,
      isAwayFromHome: false,
      startTime: '06:00',
      endTime: '18:00',
      shiftCategory: 'on_call',
    };
    const applied = applyRosterCodeToDraft(drafts[2], taught);
    expect(applied.selected).toBe(true);
    expect(applied.startTime).toBe('06:00');
    expect(applied.endTime).toBe('18:00');
  });

  it('recognises AL and custom leave codes, prevents re-upload double counting, and groups contiguous leave dates', () => {
    const existingOverrides: DayOverride[] = [
      {
        id: '2026-08-10',
        ownerId: 'u1',
        date: '2026-08-10',
        overrideType: 'annual_leave',
        shiftTypeId: '',
        customLabel: 'Annual Leave',
        startTime: '',
        endTime: '',
        unpaidBreakMinutes: 0,
        note: '',
        leaveStatus: 'approved',
      },
    ];

    const rawEntries: RawGeminiRosterEntry[] = [
      {
        rawCode: 'AL',
        label: 'AL',
        startDate: '2026-08-10',
        startTime: '',
        endDate: '2026-08-10',
        endTime: '',
        detectedTimeZone: 'Europe/London',
        kind: 'shift',
        shiftCategory: 'off',
        isOff: true,
        isAwayFromHome: false,
        uncertainties: [],
        uncertaintyNote: '',
      },
      {
        rawCode: 'HOL',
        label: 'Holiday',
        startDate: '2026-08-11',
        startTime: '',
        endDate: '2026-08-11',
        endTime: '',
        detectedTimeZone: 'Europe/London',
        kind: 'shift',
        shiftCategory: 'off',
        isOff: true,
        isAwayFromHome: false,
        uncertainties: [],
        uncertaintyNote: '',
      },
      {
        rawCode: 'AL',
        label: 'Annual Leave',
        startDate: '2026-08-12',
        startTime: '',
        endDate: '2026-08-12',
        endTime: '',
        detectedTimeZone: 'Europe/London',
        kind: 'shift',
        shiftCategory: 'off',
        isOff: true,
        isAwayFromHome: false,
        uncertainties: [],
        uncertaintyNote: '',
      },
      {
        rawCode: 'AL',
        label: 'AL',
        startDate: '2026-08-20',
        startTime: '',
        endDate: '2026-08-20',
        endTime: '',
        detectedTimeZone: 'Europe/London',
        kind: 'shift',
        shiftCategory: 'off',
        isOff: true,
        isAwayFromHome: false,
        uncertainties: [],
        uncertaintyNote: '',
      },
    ];

    const drafts = buildDraftsFromScreenshot({
      rawEntries,
      homeTimeZone: 'Europe/London',
      rosterCodes: [],
      existingPartnerShifts: [],
      existingDayOverrides: existingOverrides,
      leaveCodes: ['AL', 'HOL'],
    });

    expect(drafts.every((d) => d.isAnnualLeave)).toBe(true);
    // 2026-08-10 is already saved -> marked unchanged & unselected so re-upload won't count twice
    expect(drafts[0].matchStatus).toBe('unchanged');
    expect(drafts[0].selected).toBe(false);
    // 2026-08-11 (custom HOL) and 2026-08-12 (AL) are new and selected
    expect(drafts[1].matchStatus).toBe('new');
    expect(drafts[1].selected).toBe(true);
    expect(drafts[2].matchStatus).toBe('new');
    expect(drafts[2].selected).toBe(true);

    // Contiguous grouping splits [Aug 11, Aug 12, Aug 20] into two ranges with deterministic docIds
    const ranges = groupContiguousLeaveDates(['2026-08-20', '2026-08-11', '2026-08-12', '2026-08-11']);
    expect(ranges.map(({ startDate, endDate, dates }) => ({ startDate, endDate, dates }))).toEqual([
      { startDate: '2026-08-11', endDate: '2026-08-12', dates: ['2026-08-11', '2026-08-12'] },
      { startDate: '2026-08-20', endDate: '2026-08-20', dates: ['2026-08-20'] },
    ]);
    expect(ranges[0].docId).toBe(groupContiguousLeaveDates(['2026-08-11', '2026-08-12'])[0].docId);
  });

  it('groups matching shift codes and times for colour coding and remembers saved colours on future uploads', () => {
    const savedCodes: RosterCode[] = [
      {
        id: 'rc_early',
        ownerId: 'u1',
        code: 'E1',
        label: 'Early',
        isOff: false,
        isAwayFromHome: false,
        startTime: '06:00',
        endTime: '14:00',
        shiftCategory: 'day',
        color: 'teal',
      },
    ];

    const rawEntries: RawGeminiRosterEntry[] = [
      {
        rawCode: 'E1',
        label: 'Early',
        startDate: '2026-09-01',
        startTime: '06:00',
        endDate: '2026-09-01',
        endTime: '14:00',
        detectedTimeZone: 'Europe/London',
        kind: 'shift',
        shiftCategory: 'day',
        isOff: false,
        isAwayFromHome: false,
        uncertainties: [],
        uncertaintyNote: '',
      },
      {
        rawCode: 'E1',
        label: 'Early',
        startDate: '2026-09-02',
        startTime: '06:00',
        endDate: '2026-09-02',
        endTime: '14:00',
        detectedTimeZone: 'Europe/London',
        kind: 'shift',
        shiftCategory: 'day',
        isOff: false,
        isAwayFromHome: false,
        uncertainties: [],
        uncertaintyNote: '',
      },
      {
        rawCode: 'N1',
        label: 'Night',
        startDate: '2026-09-03',
        startTime: '22:00',
        endDate: '2026-09-04',
        endTime: '06:00',
        detectedTimeZone: 'Europe/London',
        kind: 'shift',
        shiftCategory: 'night',
        isOff: false,
        isAwayFromHome: false,
        uncertainties: [],
        uncertaintyNote: '',
      },
    ];

    const drafts = buildDraftsFromScreenshot({
      rawEntries,
      homeTimeZone: 'Europe/London',
      rosterCodes: savedCodes,
      existingPartnerShifts: [],
    });

    // Remembered colour 'teal' applied automatically to both E1 rows
    expect(drafts[0].color).toBe('teal');
    expect(drafts[1].color).toBe('teal');
    expect(drafts[2].color).toBe('indigo');

    // Colour groups combine the two matching E1 06:00–14:00 rows into 1 group, and N1 into 1 group
    const groups = buildRosterColorGroups(drafts);
    expect(groups).toHaveLength(2);
    const earlyGroup = groups.find((g) => g.rawCode === 'E1');
    expect(earlyGroup?.count).toBe(2);
    expect(earlyGroup?.color).toBe('teal');

    // Calendar resolution respects remembered colour on saved PartnerShift
    const legacyShift: PartnerShift = {
      id: 'ps_1',
      ownerId: 'u1',
      title: 'Early',
      code: 'E1',
      kind: 'shift',
      shiftCategory: 'day',
      startAt: '2026-09-01T05:00:00.000Z',
      endAt: '2026-09-01T13:00:00.000Z',
      location: '',
    };
    expect(resolveColorForPartnerShift(legacyShift, savedCodes)).toBe('teal');
  });

  it('suggests matching colours from colour-coded roster images while letting learned user colours take precedence', () => {
    const savedCodes: RosterCode[] = [
      {
        id: 'rc_e1',
        ownerId: 'u1',
        code: 'E1',
        label: 'Early',
        isOff: false,
        isAwayFromHome: false,
        startTime: '06:00',
        endTime: '14:00',
        shiftCategory: 'day',
        color: 'violet',
      },
    ];

    const rawEntries: RawGeminiRosterEntry[] = [
      {
        rawCode: 'E1',
        label: 'Early',
        startDate: '2026-10-01',
        startTime: '06:00',
        endDate: '2026-10-01',
        endTime: '14:00',
        detectedTimeZone: 'Europe/London',
        kind: 'shift',
        shiftCategory: 'day',
        isOff: false,
        isAwayFromHome: false,
        detectedColor: 'sky', // Image shows light blue, but user learned 'violet'
        uncertainties: [],
        uncertaintyNote: '',
      },
      {
        rawCode: 'L1',
        label: 'Late',
        startDate: '2026-10-02',
        startTime: '14:00',
        endDate: '2026-10-02',
        endTime: '22:00',
        detectedTimeZone: 'Europe/London',
        kind: 'shift',
        shiftCategory: 'swing',
        isOff: false,
        isAwayFromHome: false,
        detectedColor: 'rose', // Image shows red/pink -> suggested as 'rose'
        uncertainties: [],
        uncertaintyNote: '',
      },
      {
        rawCode: 'L1',
        label: 'Late',
        startDate: '2026-10-03',
        startTime: '14:00',
        endDate: '2026-10-03',
        endTime: '22:00',
        detectedTimeZone: 'Europe/London',
        kind: 'shift',
        shiftCategory: 'swing',
        isOff: false,
        isAwayFromHome: false,
        detectedColor: 'rose',
        uncertainties: [],
        uncertaintyNote: '',
      },
    ];

    const drafts = buildDraftsFromScreenshot({
      rawEntries,
      homeTimeZone: 'Europe/London',
      rosterCodes: savedCodes,
      existingPartnerShifts: [],
    });

    // E1 keeps user's learned colour ('violet'), while L1 adopts image-matched colour ('rose')
    expect(drafts[0].color).toBe('violet');
    expect(drafts[0].colorSource).toBe('learned');
    expect(drafts[1].color).toBe('rose');
    expect(drafts[1].colorSource).toBe('image');
    expect(drafts[1].suggestedImageColor).toBe('rose');

    const groups = buildRosterColorGroups(drafts);
    const lateGroup = groups.find((g) => g.rawCode === 'L1');
    const earlyGroup = groups.find((g) => g.rawCode === 'E1');
    expect(lateGroup?.count).toBe(2);
    expect(lateGroup?.color).toBe('rose');
    expect(lateGroup?.colorSource).toBe('image');
    expect(earlyGroup?.color).toBe('violet');
    expect(earlyGroup?.colorSource).toBe('learned');
  });
});


