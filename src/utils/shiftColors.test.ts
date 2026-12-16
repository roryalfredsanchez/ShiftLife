import { describe, expect, it } from 'vitest';
import type { RosterCode, ShiftType } from '../types';
import {
  getShiftColorStyle,
  resolveAnnualLeaveColor,
  resolveUnifiedShiftColor,
  SHIFT_COLORS,
} from './shiftColors';

const SHIFT_TYPES: ShiftType[] = [
  {
    id: 'st_day',
    ownerId: 'u1',
    name: 'Day',
    code: 'DAY',
    isOff: false,
    startTime: '07:00',
    endTime: '19:00',
    unpaidBreakMinutes: 30,
    color: 'emerald',
  },
  {
    id: 'st_night',
    ownerId: 'u1',
    name: 'Night',
    code: 'NGT',
    isOff: false,
    startTime: '19:00',
    endTime: '07:00',
    unpaidBreakMinutes: 30,
    color: 'indigo',
  },
];

const ROSTER_CODES: RosterCode[] = [
  {
    id: 'rc_stby',
    ownerId: 'u1',
    code: 'SBY',
    label: 'Standby',
    isOff: false,
    isAwayFromHome: false,
    startTime: '08:00',
    endTime: '16:00',
    shiftCategory: 'day',
    color: 'violet',
  },
];

describe('resolveUnifiedShiftColor', () => {
  it('uses ShiftType colour when shift matches by code or name with no override', () => {
    const res = resolveUnifiedShiftColor({
      code: 'day',
      label: 'Day',
      shiftTypes: SHIFT_TYPES,
      rosterCodes: ROSTER_CODES,
    });
    expect(res.color).toBe('emerald');
    expect(res.isCustomColor).toBe(false);
    expect(res.matchedShiftType?.id).toBe('st_day');
    expect(res.source).toBe('shift_type');
  });

  it('detects custom/imported colour overrides when stored colour differs from matching ShiftType', () => {
    const res = resolveUnifiedShiftColor({
      storedColor: 'rose',
      code: 'DAY',
      label: 'Day',
      shiftTypes: SHIFT_TYPES,
      rosterCodes: ROSTER_CODES,
    });
    expect(res.color).toBe('rose');
    expect(res.isCustomColor).toBe(true);
    expect(res.matchedShiftType?.color).toBe('emerald');
    expect(res.source).toBe('custom_override');
  });

  it('clears isCustomColor once reset back to matching ShiftType colour', () => {
    const res = resolveUnifiedShiftColor({
      storedColor: 'emerald',
      code: 'DAY',
      label: 'Day',
      shiftTypes: SHIFT_TYPES,
      rosterCodes: ROSTER_CODES,
    });
    expect(res.color).toBe('emerald');
    expect(res.isCustomColor).toBe(false);
    expect(res.source).toBe('shift_type');
  });

  it('falls back to learned RosterCode colour when no ShiftType matches', () => {
    const res = resolveUnifiedShiftColor({
      code: 'SBY',
      title: 'Standby',
      shiftTypes: SHIFT_TYPES,
      rosterCodes: ROSTER_CODES,
    });
    expect(res.color).toBe('violet');
    expect(res.isCustomColor).toBe(false);
    expect(res.source).toBe('imported');
  });

  it('defines light and dark bar + buffer tokens for every shift colour', () => {
    for (const c of SHIFT_COLORS) {
      const style = getShiftColorStyle(c.id);
      expect(style.barBg).toContain('dark:');
      expect(style.barBorder).toContain('dark:');
      expect(style.cellBg).toContain('dark:');
      expect(style.codeText).toContain('dark:');
    }
  });
});

describe('resolveAnnualLeaveColor', () => {
  it('uses the saved colour on a RosterCode flagged as isAnnualLeave (e.g. slate)', () => {
    const leaveCodes: RosterCode[] = [
      ...ROSTER_CODES,
      {
        id: 'rc_al',
        ownerId: 'u1',
        code: 'AL',
        label: 'Annual Leave',
        isOff: true,
        isAnnualLeave: true,
        isAwayFromHome: false,
        startTime: '',
        endTime: '',
        shiftCategory: 'off',
        color: 'slate',
      },
    ];
    expect(resolveAnnualLeaveColor(leaveCodes, SHIFT_TYPES, 'Annual Leave')).toBe('slate');
    expect(resolveAnnualLeaveColor(leaveCodes, SHIFT_TYPES)).toBe('slate');
  });

  it('prefers an exact label/code match when multiple leave codes exist', () => {
    const leaveCodes: RosterCode[] = [
      {
        id: 'rc_al',
        ownerId: 'u1',
        code: 'AL',
        label: 'Annual Leave',
        isOff: true,
        isAnnualLeave: true,
        isAwayFromHome: false,
        startTime: '',
        endTime: '',
        shiftCategory: 'off',
        color: 'slate',
      },
      {
        id: 'rc_hol',
        ownerId: 'u1',
        code: 'HOL',
        label: 'Summer Holiday',
        isOff: true,
        isAnnualLeave: true,
        isAwayFromHome: false,
        startTime: '',
        endTime: '',
        shiftCategory: 'off',
        color: 'teal',
      },
    ];
    expect(resolveAnnualLeaveColor(leaveCodes, SHIFT_TYPES, 'Summer Holiday')).toBe('teal');
    expect(resolveAnnualLeaveColor(leaveCodes, SHIFT_TYPES, 'Annual Leave')).toBe('slate');
  });

  it('falls back to emerald when no Annual Leave colour is saved', () => {
    expect(resolveAnnualLeaveColor(ROSTER_CODES, SHIFT_TYPES, 'Annual Leave')).toBe('emerald');
  });
});

