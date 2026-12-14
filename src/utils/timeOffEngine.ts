import type {
  DayOverride,
  LeaveRequest,
  ManualShift,
  PartnerShift,
  RotaConfig,
  RotaPattern,
  SharedTrip,
  ShiftType,
  Trip,
  UkBankHolidayRegion,
} from '../types';
import {
  addDays,
  DEFAULT_TIME_ZONE,
  diffDays,
  getIsoDateInTimeZone,
  indexManualShiftsByDate,
  indexOverrides,
  indexShiftTypes,
  resolveRotaDay,
  resolveWallClockToUtcMs,
} from './rotaEngine';
import { parseUtcOrLocalTimestamp } from './togetherEngine';

export interface UkBankHoliday {
  date: string; // YYYY-MM-DD
  title: string;
  region: UkBankHolidayRegion;
  isSubstitute: boolean;
}

export interface LeaveSuggestion {
  id: string;
  breakStartDate: string;
  breakEndDate: string;
  leaveDates: string[];
  leaveDaysRequired: number;
  totalConsecutiveDaysOff: number;
  daysTogetherWithPartner: number;
  bankHolidays: UkBankHoliday[];
  efficiencyRatio: number;
  headline: string;
  reason: string;
}

export interface TripCountdownInfo {
  status: 'upcoming' | 'in_progress' | 'past';
  daysUntilStart: number;
  nights: number;
  checklistDone: number;
  checklistTotal: number;
}

export const UK_REGION_LABELS: Record<UkBankHolidayRegion, string> = {
  'england-and-wales': 'England & Wales',
  scotland: 'Scotland',
  'northern-ireland': 'Northern Ireland',
};

function toIsoDate(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function dayOfWeekUtc(year: number, month: number, day: number): number {
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay(); // 0=Sun..6=Sat
}

function nthWeekdayOfMonth(year: number, month: number, weekday: number, nth: number): string {
  const firstDow = dayOfWeekUtc(year, month, 1);
  const offset = (weekday - firstDow + 7) % 7;
  const day = 1 + offset + (nth - 1) * 7;
  return toIsoDate(year, month, day);
}

function lastWeekdayOfMonth(year: number, month: number, weekday: number): string {
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const lastDow = dayOfWeekUtc(year, month, lastDay);
  const offset = (lastDow - weekday + 7) % 7;
  return toIsoDate(year, month, lastDay - offset);
}

/** Anonymous Gregorian Easter Sunday algorithm */
function computeEasterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return toIsoDate(year, month, day);
}

function nextMondaySubstitute(year: number, month: number, day: number): {
  date: string;
  isSubstitute: boolean;
} {
  const dow = dayOfWeekUtc(year, month, day);
  if (dow === 6) return { date: addDays(toIsoDate(year, month, day), 2), isSubstitute: true };
  if (dow === 0) return { date: addDays(toIsoDate(year, month, day), 1), isSubstitute: true };
  return { date: toIsoDate(year, month, day), isSubstitute: false };
}

/**
 * Generates official UK Bank Holidays for any calendar year and nation
 * (England & Wales, Scotland, or Northern Ireland), including weekend substitute days.
 */
export function getUkBankHolidaysForYear(
  year: number,
  region: UkBankHolidayRegion = 'england-and-wales'
): UkBankHoliday[] {
  const list: UkBankHoliday[] = [];
  const push = (date: string, title: string, isSubstitute = false) => {
    list.push({ date, title, region, isSubstitute });
  };

  // New Year's Day (and 2nd January in Scotland)
  const nydDow = dayOfWeekUtc(year, 1, 1);
  if (region === 'scotland') {
    if (nydDow === 5) {
      // Fri 1 Jan, Sat 2 Jan -> substitute Mon 4 Jan
      push(toIsoDate(year, 1, 1), "New Year's Day", false);
      push(toIsoDate(year, 1, 4), '2nd January (substitute)', true);
    } else if (nydDow === 6) {
      // Sat 1 Jan, Sun 2 Jan -> Mon 3 Jan & Tue 4 Jan
      push(toIsoDate(year, 1, 3), "New Year's Day (substitute)", true);
      push(toIsoDate(year, 1, 4), '2nd January (substitute)', true);
    } else if (nydDow === 0) {
      // Sun 1 Jan, Mon 2 Jan -> Mon 2 Jan & Tue 3 Jan
      push(toIsoDate(year, 1, 2), '2nd January', false);
      push(toIsoDate(year, 1, 3), "New Year's Day (substitute)", true);
    } else {
      push(toIsoDate(year, 1, 1), "New Year's Day", false);
      push(toIsoDate(year, 1, 2), '2nd January', false);
    }
  } else {
    const nyd = nextMondaySubstitute(year, 1, 1);
    push(
      nyd.date,
      nyd.isSubstitute ? "New Year's Day (substitute)" : "New Year's Day",
      nyd.isSubstitute
    );
  }

  // Northern Ireland: St Patrick's Day (17 March)
  if (region === 'northern-ireland') {
    const stPat = nextMondaySubstitute(year, 3, 17);
    push(
      stPat.date,
      stPat.isSubstitute ? "St Patrick's Day (substitute)" : "St Patrick's Day",
      stPat.isSubstitute
    );
  }

  // Easter
  const easterSunday = computeEasterSunday(year);
  push(addDays(easterSunday, -2), 'Good Friday', false);
  if (region !== 'scotland') {
    push(addDays(easterSunday, 1), 'Easter Monday', false);
  }

  // Early May Bank Holiday (first Monday in May)
  push(nthWeekdayOfMonth(year, 5, 1, 1), 'Early May bank holiday', false);

  // Spring Bank Holiday (last Monday in May)
  push(lastWeekdayOfMonth(year, 5, 1), 'Spring bank holiday', false);

  // Northern Ireland: Battle of the Boyne (12 July)
  if (region === 'northern-ireland') {
    const july12 = nextMondaySubstitute(year, 7, 12);
    push(
      july12.date,
      july12.isSubstitute ? 'Battle of the Boyne (substitute)' : 'Battle of the Boyne',
      july12.isSubstitute
    );
  }

  // Summer Bank Holiday (first Monday in Aug for Scotland; last Monday in Aug for E&W / NI)
  if (region === 'scotland') {
    push(nthWeekdayOfMonth(year, 8, 1, 1), 'Summer bank holiday', false);
  } else {
    push(lastWeekdayOfMonth(year, 8, 1), 'Summer bank holiday', false);
  }

  // Scotland: St Andrew's Day (30 November)
  if (region === 'scotland') {
    const stAnd = nextMondaySubstitute(year, 11, 30);
    push(
      stAnd.date,
      stAnd.isSubstitute ? "St Andrew's Day (substitute)" : "St Andrew's Day",
      stAnd.isSubstitute
    );
  }

  // Christmas Day (25 Dec) & Boxing Day (26 Dec)
  const xmasDow = dayOfWeekUtc(year, 12, 25);
  if (xmasDow === 5) {
    // Fri 25 Dec, Sat 26 Dec -> substitute Mon 28 Dec
    push(toIsoDate(year, 12, 25), 'Christmas Day', false);
    push(toIsoDate(year, 12, 28), 'Boxing Day (substitute)', true);
  } else if (xmasDow === 6) {
    // Sat 25 Dec, Sun 26 Dec -> Mon 27 Dec & Tue 28 Dec
    push(toIsoDate(year, 12, 27), 'Christmas Day (substitute)', true);
    push(toIsoDate(year, 12, 28), 'Boxing Day (substitute)', true);
  } else if (xmasDow === 0) {
    // Sun 25 Dec, Mon 26 Dec -> Mon 26 Dec & Tue 27 Dec
    push(toIsoDate(year, 12, 26), 'Boxing Day', false);
    push(toIsoDate(year, 12, 27), 'Christmas Day (substitute)', true);
  } else {
    push(toIsoDate(year, 12, 25), 'Christmas Day', false);
    push(toIsoDate(year, 12, 26), 'Boxing Day', false);
  }

  return list.sort((a, b) => a.date.localeCompare(b.date));
}

export function getUpcomingUkBankHolidays(
  todayIso: string,
  region: UkBankHolidayRegion = 'england-and-wales',
  monthsAhead = 12
): UkBankHoliday[] {
  const startYear = Number(todayIso.slice(0, 4)) || new Date().getUTCFullYear();
  const endDate = addDays(todayIso, Math.max(30, monthsAhead * 31));
  const combined = [
    ...getUkBankHolidaysForYear(startYear, region),
    ...getUkBankHolidaysForYear(startYear + 1, region),
  ];
  return combined.filter((bh) => bh.date >= todayIso && bh.date <= endDate);
}

export function parseChecklistItem(encoded: string): { done: boolean; text: string } {
  if (encoded.startsWith('1:')) return { done: true, text: encoded.slice(2) };
  if (encoded.startsWith('0:')) return { done: false, text: encoded.slice(2) };
  return { done: false, text: encoded };
}

export function encodeChecklistItem(done: boolean, text: string): string {
  const clean = text.trim().slice(0, 138);
  return `${done ? '1' : '0'}:${clean}`;
}

export function computeTripCountdown(
  trip: Pick<Trip | SharedTrip, 'startDate' | 'endDate' | 'checklist'>,
  todayIso: string
): TripCountdownInfo {
  const daysUntilStart = diffDays(todayIso, trip.startDate);
  const daysUntilEnd = diffDays(todayIso, trip.endDate);
  const nights = Math.max(0, diffDays(trip.startDate, trip.endDate));
  const status: TripCountdownInfo['status'] =
    daysUntilStart > 0 ? 'upcoming' : daysUntilEnd >= 0 ? 'in_progress' : 'past';
  const checklistTotal = trip.checklist.length;
  const checklistDone = trip.checklist.filter((item) => item.startsWith('1:')).length;
  return {
    status,
    daysUntilStart,
    nights,
    checklistDone,
    checklistTotal,
  };
}

export function formatTripCountdownLabel(info: TripCountdownInfo): string {
  if (info.status === 'in_progress') return 'Happening now';
  if (info.status === 'past') return 'Completed';
  if (info.daysUntilStart === 1) return 'Tomorrow';
  return `In ${info.daysUntilStart}d`;
}

function hasPartnerShiftOnDate(
  shifts: PartnerShift[],
  dateIso: string,
  viewerTz: string,
  shiftOwnerTz: string = viewerTz
): boolean {
  if (shifts.length === 0) return false;
  const dayStartMs = resolveWallClockToUtcMs(dateIso, '00:00', viewerTz, true);
  const nextDateIso = addDays(dateIso, 1);
  const dayEndMs = resolveWallClockToUtcMs(nextDateIso, '00:00', viewerTz, true);
  for (const s of shifts) {
    if (s.shiftCategory === 'off') continue;
    const startMs = parseUtcOrLocalTimestamp(s.startAt, shiftOwnerTz);
    const endMs = parseUtcOrLocalTimestamp(s.endAt, shiftOwnerTz);
    if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) continue;
    const isMultiDayTrip =
      s.kind === 'trip' || Boolean(s.isAwayFromHome) || endMs - startMs > 20 * 3_600_000;
    if (isMultiDayTrip) {
      if (startMs < dayEndMs && endMs > dayStartMs) return true;
    } else {
      // Single shift (including overnight night shifts): count on its start date in viewer's timezone
      // so a post-night morning finish (e.g. 06:00) doesn't double-count the off/recovery day as a leave day.
      if (getIsoDateInTimeZone(startMs, viewerTz) === dateIso) return true;
    }
  }
  return false;
}

export function computeLeaveRequestTotals(
  leaveRequests: LeaveRequest[],
  leaveYearStartIso: string,
  leaveYearEndIso: string
): {
  approvedAmount: number;
  pendingAmount: number;
  plannedAmount: number;
} {
  let approvedAmount = 0;
  let pendingAmount = 0;
  let plannedAmount = 0;
  for (const req of leaveRequests) {
    if (req.status === 'declined') continue;
    if (req.endDate < leaveYearStartIso || req.startDate > leaveYearEndIso) continue;
    const amt = Math.max(0, Number(req.deductionAmount) || 0);
    if (req.status === 'approved') approvedAmount += amt;
    else if (req.status === 'requested') pendingAmount += amt;
    else if (req.status === 'planned') plannedAmount += amt;
  }
  return {
    approvedAmount: Math.round(approvedAmount * 10) / 10,
    pendingAmount: Math.round(pendingAmount * 10) / 10,
    plannedAmount: Math.round(plannedAmount * 10) / 10,
  };
}

interface DayStatus {
  date: string;
  userWorking: boolean;
  userHasSchedule: boolean;
  partnerFree: boolean;
  bankHoliday: UkBankHoliday | null;
}

/**
 * Analyses upcoming rota days, UK bank holidays, and (when linked) partner's shared schedule
 * to recommend leave windows that maximise consecutive days off and time together.
 */
export function computeBestLeaveSuggestions(params: {
  todayIso: string;
  timeZone?: string;
  region: UkBankHolidayRegion;
  horizonDays?: number;
  maxLeaveDays?: number;
  rotaConfig: RotaConfig | null;
  rotaPatterns: RotaPattern[];
  shiftTypes: ShiftType[];
  dayOverrides: DayOverride[];
  manualShifts: ManualShift[];
  myPartnerShifts: PartnerShift[];
  partnerLinked: boolean;
  partnerDisplayName?: string | null;
  partnerRotaConfig?: RotaConfig | null;
  partnerRotaPatterns?: RotaPattern[];
  partnerShiftTypes?: ShiftType[];
  partnerManualShifts?: ManualShift[];
  partnerShifts?: PartnerShift[];
}): LeaveSuggestion[] {
  const tz = params.timeZone || params.rotaConfig?.timeZone || DEFAULT_TIME_ZONE;
  const horizon = Math.min(240, Math.max(45, params.horizonDays ?? 180));
  const maxLeave = Math.min(6, Math.max(1, params.maxLeaveDays ?? 4));

  const myTypesMap = indexShiftTypes(params.shiftTypes);
  const myOverridesMap = indexOverrides(params.dayOverrides);
  const myManualMap = indexManualShiftsByDate(params.manualShifts);
  const hasMyRota =
    Boolean(params.rotaConfig?.cycleDays.length) ||
    params.rotaPatterns.length > 0 ||
    params.manualShifts.length > 0 ||
    params.myPartnerShifts.length > 0;

  const partnerTypesMap = indexShiftTypes(params.partnerShiftTypes ?? []);
  const partnerManualMap = indexManualShiftsByDate(params.partnerManualShifts ?? []);
  const hasPartnerRota =
    params.partnerLinked &&
    (Boolean(params.partnerRotaConfig?.cycleDays.length) ||
      (params.partnerRotaPatterns?.length ?? 0) > 0 ||
      (params.partnerManualShifts?.length ?? 0) > 0 ||
      (params.partnerShifts?.length ?? 0) > 0);

  const bhList = getUpcomingUkBankHolidays(params.todayIso, params.region, 12);
  const bhByDate = new Map(bhList.map((bh) => [bh.date, bh]));

  const days: DayStatus[] = [];
  for (let i = 1; i <= horizon; i++) {
    const date = addDays(params.todayIso, i);
    const bh = bhByDate.get(date) ?? null;
    const dow = new Date(`${date}T12:00:00Z`).getUTCDay();
    const isWeekend = dow === 0 || dow === 6;

    let userWorking: boolean;
    if (hasMyRota) {
      const resolved = resolveRotaDay(
        date,
        params.rotaConfig,
        myTypesMap,
        myOverridesMap,
        myManualMap,
        params.rotaPatterns,
        tz
      );
      const hasImportedDuty = hasPartnerShiftOnDate(params.myPartnerShifts, date, tz);
      userWorking = !resolved.isOff || hasImportedDuty;
      if (resolved.isLeave) userWorking = false;
    } else {
      // Standard Mon–Fri default when user has not entered a shift pattern yet
      userWorking = !isWeekend && !bh;
    }

    let partnerFree = false;
    if (params.partnerLinked) {
      if (hasPartnerRota) {
        const partnerTz = params.partnerRotaConfig?.timeZone || tz;
        const pResolved = resolveRotaDay(
          date,
          params.partnerRotaConfig ?? null,
          partnerTypesMap,
          {},
          partnerManualMap,
          params.partnerRotaPatterns ?? [],
          partnerTz
        );
        const pHasImported = hasPartnerShiftOnDate(
          params.partnerShifts ?? [],
          date,
          tz,
          partnerTz
        );
        partnerFree = pResolved.isOff && !pHasImported;
      } else {
        // Fallback if partner hasn't entered shifts yet: weekends + UK bank holidays
        partnerFree = isWeekend || Boolean(bh);
      }
    }

    days.push({
      date,
      userWorking,
      userHasSchedule: hasMyRota,
      partnerFree,
      bankHoliday: bh,
    });
  }

  // Sliding window: find consecutive spans containing 1..maxLeave working days
  interface Candidate {
    startIdx: number;
    endIdx: number;
    leaveDates: string[];
    totalDays: number;
    togetherDays: number;
    bankHolidays: UkBankHoliday[];
    score: number;
  }

  const candidates: Candidate[] = [];
  for (let s = 0; s < days.length; s++) {
    // Only start a break at the start of a span (day before must be working or out of bounds)
    if (s > 0 && !days[s - 1].userWorking) continue;

    let workingCount = 0;
    const leaveDates: string[] = [];
    let togetherDays = 0;
    const bhs: UkBankHoliday[] = [];
    let leadingFree = 0;
    let seenWorking = false;

    const maxEnd = Math.min(days.length - 1, s + 15);
    for (let e = s; e <= maxEnd; e++) {
      const d = days[e];
      if (d.userWorking) {
        seenWorking = true;
        workingCount++;
        if (workingCount > maxLeave) break;
        leaveDates.push(d.date);
      } else if (!seenWorking) {
        leadingFree++;
      }
      if (d.partnerFree) togetherDays++;
      if (d.bankHoliday) bhs.push(d.bankHoliday);

      // Evaluate at maximal end (next day is working, or we reached the window cap)
      const nextIsFree = e < maxEnd && !days[e + 1].userWorking;
      if (nextIsFree) continue;

      const totalDays = e - s + 1;
      const trailingFree = seenWorking ? totalDays - leadingFree - workingCount : 0;
      const bridgesBothSides = leadingFree > 0 && trailingFree > 0;

      if (workingCount >= 1 && totalDays >= workingCount + 2) {
        // Avoid trivial tack-ons that only add 1 working day onto an existing off block with 0 trailing free days
        if (!bridgesBothSides && trailingFree === 0 && bhs.length === 0) continue;

        const ratio = totalDays / workingCount;
        const bridgeBonus = bridgesBothSides ? 6.0 : 0;
        const partnerBonus = params.partnerLinked ? togetherDays * 1.15 : 0;
        const bhBonus = bhs.length * 1.5;
        const lengthBonus = totalDays * 0.65;
        const score = ratio * 2.5 + bridgeBonus + partnerBonus + bhBonus + lengthBonus;
        if (ratio >= 1.75 || (params.partnerLinked && togetherDays >= 3)) {
          candidates.push({
            startIdx: s,
            endIdx: e,
            leaveDates: [...leaveDates],
            totalDays,
            togetherDays,
            bankHolidays: [...bhs],
            score,
          });
        }
      }
    }
  }

  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.startIdx - b.startIdx;
  });

  // Deduplicate overlapping suggestions, keeping top 6 distinct high-value windows
  const picked: Candidate[] = [];
  for (const c of candidates) {
    const overlaps = picked.some(
      (p) => !(c.endIdx < p.startIdx - 2 || c.startIdx > p.endIdx + 2)
    );
    if (overlaps) continue;
    picked.push(c);
    if (picked.length >= 6) break;
  }

  // Sort final top recommendations chronologically so they read naturally
  picked.sort((a, b) => a.startIdx - b.startIdx);

  const partnerName = params.partnerDisplayName?.trim().split(/\s+/)[0] || 'your partner';

  return picked.map((c) => {
    const breakStartDate = days[c.startIdx].date;
    const breakEndDate = days[c.endIdx].date;
    const leaveDaysRequired = c.leaveDates.length;
    const efficiencyRatio = Math.round((c.totalDays / leaveDaysRequired) * 10) / 10;

    const headline = `Book ${leaveDaysRequired} ${leaveDaysRequired === 1 ? 'day' : 'days'} → ${c.totalDays} days off`;
    const reasons: string[] = [];
    if (c.bankHolidays.length > 0) {
      const names = c.bankHolidays.map((bh) => bh.title.replace(' (substitute)', '')).join(' & ');
      reasons.push(`Includes ${names}`);
    }
    if (params.partnerLinked && c.togetherDays > 0) {
      reasons.push(
        `${c.togetherDays} ${c.togetherDays === 1 ? 'day' : 'days'} off together with ${partnerName}`
      );
    }
    if (reasons.length === 0) {
      reasons.push('Bridges your existing rest days into a longer break');
    }

    return {
      id: `sug_${breakStartDate}_${leaveDaysRequired}`,
      breakStartDate,
      breakEndDate,
      leaveDates: c.leaveDates,
      leaveDaysRequired,
      totalConsecutiveDaysOff: c.totalDays,
      daysTogetherWithPartner: c.togetherDays,
      bankHolidays: c.bankHolidays,
      efficiencyRatio,
      headline,
      reason: reasons.join(' · '),
    };
  });
}
