import type {
  DayOverride,
  LeaveAllowanceConfig,
  LeaveAllowanceUnit,
  LeaveRequest,
  ManualShift,
  OvertimeLog,
  PartnerShift,
  RotaConfig,
  RotaPattern,
  ShiftType,
} from '../types';
import {
  addDays,
  DEFAULT_TIME_ZONE,
  diffDays,
  generateRotaRange,
  getIsoDateInTimeZone,
  indexShiftTypes,
  parseIsoDate,
  resolveBasePatternShiftForDate,
} from './rotaEngine';
import { parseUtcOrLocalTimestamp } from './togetherEngine';

export type HoursPeriodMode = 'week' | 'month' | 'year';

export interface DateRangeBounds {
  startDate: string;
  endDate: string;
  dayCount: number;
  label: string;
}

export interface HoursBreakdownBucket {
  key: string;
  label: string;
  sublabel?: string;
  regularMinutes: number;
  overtimeMinutes: number;
  totalMinutes: number;
  shiftCount: number;
}

export interface HoursRangeSummary {
  startDate: string;
  endDate: string;
  dayCount: number;
  regularMinutes: number;
  overrideOvertimeMinutes: number;
  overtimeLogMinutes: number;
  overtimePaidMinutes: number;
  overtimeToilMinutes: number;
  overtimeWeightedMinutes: number;
  totalOvertimeMinutes: number;
  importedMinutes: number;
  nightMinutes: number;
  totalWorkedMinutes: number;
  shiftCount: number;
  workingDays: number;
  offDays: number;
  annualLeaveDays: number;
  sicknessDays: number;
  buckets: HoursBreakdownBucket[];
}

export interface LeaveEntryItem {
  date: string;
  note: string;
  isTaken: boolean;
  status: 'approved' | 'requested';
  source: 'override' | 'request';
  baseShiftName: string | null;
  hoursEquivalent: number;
  dayValue: number;
}

export interface KnownLeaveDayHoursResult {
  hours: number | null;
  source: 'configured' | 'pattern' | 'unknown';
}

export interface LeaveBalanceSummary {
  unit: LeaveAllowanceUnit;
  isConfigured: boolean;
  hasAllowance: boolean;
  hoursPerLeaveDay: number | null;
  hoursPerLeaveDayKnown: boolean;
  leaveYearStart: string;
  leaveYearEnd: string;
  leaveYearLabel: string;
  annualAllowance: number;
  carriedOver: number;
  totalEntitlement: number;
  taken: number;
  booked: number;
  usedTotal: number;
  remaining: number;
  takenDaysCount: number;
  bookedDaysCount: number;
  takenDays: number;
  takenHours: number;
  bookedDays: number;
  bookedHours: number;
  pendingDays: number;
  pendingHours: number;
  usedDays: number;
  usedHours: number;
  remainingDays: number | null;
  remainingHours: number | null;
  entries: LeaveEntryItem[];
}

export const DEFAULT_LEAVE_ALLOWANCE: Omit<LeaveAllowanceConfig, 'ownerId'> = {
  unit: 'days',
  annualAllowance: 0,
  carriedOver: 0,
  leaveYearStartMonth: 4,
  leaveYearStartDay: 1,
  hasAllowance: false,
  leaveCodes: ['AL'],
};

const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

const SHORT_WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function makeIsoDate(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`;
}

export function getDaysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Returns Monday..Sunday bounds containing `anchorDateIso`.
 */
export function getWeekRange(anchorDateIso: string): DateRangeBounds {
  const { year, month, day } = parseIsoDate(anchorDateIso);
  const utcDay = new Date(Date.UTC(year, month - 1, day)).getUTCDay(); // 0=Sun..6=Sat
  const mondayOffset = utcDay === 0 ? -6 : 1 - utcDay;
  const startDate = addDays(anchorDateIso, mondayOffset);
  const endDate = addDays(startDate, 6);
  const s = parseIsoDate(startDate);
  const e = parseIsoDate(endDate);
  const label =
    s.month === e.month
      ? `${s.day} – ${e.day} ${SHORT_MONTHS[s.month - 1]} ${s.year}`
      : s.year === e.year
        ? `${s.day} ${SHORT_MONTHS[s.month - 1]} – ${e.day} ${SHORT_MONTHS[e.month - 1]} ${s.year}`
        : `${s.day} ${SHORT_MONTHS[s.month - 1]} ${s.year} – ${e.day} ${SHORT_MONTHS[e.month - 1]} ${e.year}`;

  return { startDate, endDate, dayCount: 7, label };
}

export function getMonthRange(year: number, month: number): DateRangeBounds {
  const days = getDaysInMonth(year, month);
  const startDate = makeIsoDate(year, month, 1);
  const endDate = makeIsoDate(year, month, days);
  const label = new Intl.DateTimeFormat('en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, 1)));

  return { startDate, endDate, dayCount: days, label };
}

export function getYearRange(year: number): DateRangeBounds {
  const startDate = makeIsoDate(year, 1, 1);
  const endDate = makeIsoDate(year, 12, 31);
  const dayCount = diffDays(startDate, endDate) + 1;
  return { startDate, endDate, dayCount, label: String(year) };
}

/**
 * Computes exact DST-aware hours worked, overtime totals, night hours, leave counts,
 * and period breakdown buckets for a Week, Month, or Year range.
 */
export function computeHoursSummaryForRange(params: {
  startDate: string;
  endDate: string;
  periodMode: HoursPeriodMode;
  rotaConfig: RotaConfig | null;
  rotaPatterns?: RotaPattern[];
  shiftTypes: ShiftType[];
  dayOverrides: DayOverride[];
  manualShifts: ManualShift[];
  partnerShifts?: PartnerShift[];
  overtimeLogs?: OvertimeLog[];
  timeZone?: string;
}): HoursRangeSummary {
  const tz =
    params.timeZone ||
    params.rotaConfig?.timeZone ||
    params.rotaPatterns?.[0]?.timeZone ||
    DEFAULT_TIME_ZONE;
  const dayCount = Math.max(1, diffDays(params.startDate, params.endDate) + 1);
  const days = generateRotaRange(
    params.startDate,
    dayCount,
    params.rotaConfig,
    params.shiftTypes,
    params.dayOverrides,
    params.manualShifts,
    params.rotaPatterns ?? [],
    tz
  );

  // Index overtime logs by date inside the range
  const otLogsByDate = new Map<string, OvertimeLog[]>();
  for (const log of params.overtimeLogs ?? []) {
    if (log.date < params.startDate || log.date > params.endDate) continue;
    const list = otLogsByDate.get(log.date) ?? [];
    list.push(log);
    otLogsByDate.set(log.date, list);
  }

  // Index non-off imported/crew partnerShifts by home start date inside the range,
  // AND mark every calendar day covered by multi-day trips so away days are never counted as offDays.
  const importedMinutesByDate = new Map<string, { minutes: number; nightMinutes: number; count: number }>();
  const tripBusyDates = new Set<string>();
  for (const ps of params.partnerShifts ?? []) {
    if (ps.shiftCategory === 'off') continue;
    const s = parseUtcOrLocalTimestamp(ps.startAt, tz);
    const e = parseUtcOrLocalTimestamp(ps.endAt, tz);
    if (Number.isNaN(s) || Number.isNaN(e) || e <= s) continue;
    const startIso = getIsoDateInTimeZone(s, tz);
    const endIso = getIsoDateInTimeZone(e - 60_000, tz);
    const isMultiDayTrip =
      ps.kind === 'trip' || ps.isAwayFromHome || ps.shiftCategory === 'travel';

    if (isMultiDayTrip && endIso >= params.startDate && startIso <= params.endDate) {
      const clampedStart = startIso < params.startDate ? params.startDate : startIso;
      const clampedEnd = endIso > params.endDate ? params.endDate : endIso;
      const span = Math.min(60, diffDays(clampedStart, clampedEnd) + 1);
      for (let i = 0; i < span; i++) {
        tripBusyDates.add(addDays(clampedStart, i));
      }
    }

    if (startIso < params.startDate || startIso > params.endDate) continue;
    const mins = Math.round((e - s) / 60_000);
    const crossesMidnightShift = endIso !== startIso && mins <= 24 * 60 && !isMultiDayTrip;
    const isNight =
      ps.shiftCategory === 'night' || /\bnight\b/i.test(ps.title) || crossesMidnightShift;
    const prev = importedMinutesByDate.get(startIso) ?? { minutes: 0, nightMinutes: 0, count: 0 };
    prev.minutes += mins;
    if (isNight) prev.nightMinutes += mins;
    prev.count += 1;
    importedMinutesByDate.set(startIso, prev);
  }

  let regularMinutes = 0;
  let overrideOvertimeMinutes = 0;
  let overtimeLogMinutes = 0;
  let overtimePaidMinutes = 0;
  let overtimeToilMinutes = 0;
  let overtimeWeightedMinutes = 0;
  let importedMinutes = 0;
  let nightMinutes = 0;
  let shiftCount = 0;
  let workingDays = 0;
  let offDays = 0;
  let annualLeaveDays = 0;
  let sicknessDays = 0;

  // Prepare buckets based on period mode
  const bucketMap = new Map<string, HoursBreakdownBucket>();
  const orderedBucketKeys: string[] = [];

  if (params.periodMode === 'week') {
    days.forEach((d, idx) => {
      const p = parseIsoDate(d.date);
      const key = d.date;
      orderedBucketKeys.push(key);
      bucketMap.set(key, {
        key,
        label: SHORT_WEEKDAYS[idx] ?? String(p.day),
        sublabel: `${p.day}`,
        regularMinutes: 0,
        overtimeMinutes: 0,
        totalMinutes: 0,
        shiftCount: 0,
      });
    });
  } else if (params.periodMode === 'year') {
    const yearNum = parseIsoDate(params.startDate).year;
    for (let m = 1; m <= 12; m++) {
      const key = `${yearNum}-${pad2(m)}`;
      orderedBucketKeys.push(key);
      bucketMap.set(key, {
        key,
        label: SHORT_MONTHS[m - 1],
        regularMinutes: 0,
        overtimeMinutes: 0,
        totalMinutes: 0,
        shiftCount: 0,
      });
    }
  }

  const getBucketForDay = (dateIso: string, idx: number): HoursBreakdownBucket => {
    if (params.periodMode === 'week') {
      return bucketMap.get(dateIso)!;
    }
    if (params.periodMode === 'year') {
      return bucketMap.get(dateIso.slice(0, 7))!;
    }
    // Month mode: group into 7-day calendar weeks (Wk 1 .. Wk 5)
    const weekIdx = Math.floor(idx / 7);
    const key = `wk_${weekIdx}`;
    let bucket = bucketMap.get(key);
    if (!bucket) {
      const wkStart = parseIsoDate(addDays(params.startDate, weekIdx * 7)).day;
      const wkEndOffset = Math.min(dayCount - 1, weekIdx * 7 + 6);
      const wkEnd = parseIsoDate(addDays(params.startDate, wkEndOffset)).day;
      bucket = {
        key,
        label: `Wk ${weekIdx + 1}`,
        sublabel: `${wkStart}–${wkEnd}`,
        regularMinutes: 0,
        overtimeMinutes: 0,
        totalMinutes: 0,
        shiftCount: 0,
      };
      bucketMap.set(key, bucket);
      orderedBucketKeys.push(key);
    }
    return bucket;
  };

  days.forEach((day, idx) => {
    const bucket = getBucketForDay(day.date, idx);
    let dayHadWork = false;

    for (const sh of day.shifts) {
      dayHadWork = true;
      shiftCount += 1;
      bucket.shiftCount += 1;
      if (sh.isOvertime) {
        overrideOvertimeMinutes += sh.paidMinutes;
        bucket.overtimeMinutes += sh.paidMinutes;
      } else {
        regularMinutes += sh.paidMinutes;
        bucket.regularMinutes += sh.paidMinutes;
      }
      if (sh.crossesMidnight || /\bnight\b/i.test(sh.label)) {
        nightMinutes += sh.paidMinutes;
      }
    }

    const imp = importedMinutesByDate.get(day.date);
    if (imp) {
      dayHadWork = true;
      importedMinutes += imp.minutes;
      nightMinutes += imp.nightMinutes;
      shiftCount += imp.count;
      bucket.regularMinutes += imp.minutes;
      bucket.shiftCount += imp.count;
    }

    const logs = otLogsByDate.get(day.date) ?? [];
    for (const log of logs) {
      dayHadWork = true;
      overtimeLogMinutes += log.minutes;
      overtimeWeightedMinutes += Math.round(log.minutes * log.multiplier);
      if (log.compensation === 'toil') {
        overtimeToilMinutes += log.minutes;
      } else {
        overtimePaidMinutes += log.minutes;
      }
      bucket.overtimeMinutes += log.minutes;
    }

    bucket.totalMinutes = bucket.regularMinutes + bucket.overtimeMinutes;

    if (day.overrideType === 'annual_leave') {
      annualLeaveDays += 1;
    } else if (day.overrideType === 'sickness') {
      sicknessDays += 1;
    }

    if (dayHadWork || tripBusyDates.has(day.date)) {
      workingDays += 1;
    } else {
      offDays += 1;
    }
  });

  const totalOvertimeMinutes = overrideOvertimeMinutes + overtimeLogMinutes;
  const totalWorkedMinutes = regularMinutes + importedMinutes + totalOvertimeMinutes;

  return {
    startDate: params.startDate,
    endDate: params.endDate,
    dayCount,
    regularMinutes,
    overrideOvertimeMinutes,
    overtimeLogMinutes,
    overtimePaidMinutes,
    overtimeToilMinutes,
    overtimeWeightedMinutes,
    totalOvertimeMinutes,
    importedMinutes,
    nightMinutes,
    totalWorkedMinutes,
    shiftCount,
    workingDays,
    offDays,
    annualLeaveDays,
    sicknessDays,
    buckets: orderedBucketKeys.map((k) => bucketMap.get(k)!),
  };
}

/**
 * Resolves the active annual leave year `[startIso, endIso]` containing `todayIso`
 * shifted by `yearOffset` (0 = current leave year, -1 = previous, +1 = next).
 */
export function resolveLeaveYearBounds(
  todayIso: string,
  startMonth: number,
  startDay: number,
  yearOffset: number = 0
): { startDate: string; endDate: string; label: string } {
  const safeMonth = Math.max(1, Math.min(12, Math.round(startMonth)));
  const safeDay = Math.max(1, Math.min(28, Math.round(startDay)));
  const today = parseIsoDate(todayIso);

  const thisYearStart = makeIsoDate(today.year, safeMonth, safeDay);
  const baseStartYear = todayIso >= thisYearStart ? today.year : today.year - 1;
  const targetStartYear = baseStartYear + yearOffset;

  const startDate = makeIsoDate(targetStartYear, safeMonth, safeDay);
  const nextYearStart = makeIsoDate(targetStartYear + 1, safeMonth, safeDay);
  const endDate = addDays(nextYearStart, -1);

  const s = parseIsoDate(startDate);
  const e = parseIsoDate(endDate);
  const label =
    s.year === e.year
      ? `${SHORT_MONTHS[s.month - 1]} – ${SHORT_MONTHS[e.month - 1]} ${s.year}`
      : `${SHORT_MONTHS[s.month - 1]} ${s.year} – ${SHORT_MONTHS[e.month - 1]} ${e.year}`;

  return { startDate, endDate, label };
}

function computeShiftTypePaidHours(st: ShiftType): number | null {
  if (st.isOff || !st.startTime || !st.endTime) return null;
  const [sh, sm] = st.startTime.split(':').map(Number);
  const [eh, em] = st.endTime.split(':').map(Number);
  if ([sh, sm, eh, em].some((n) => !Number.isFinite(n))) return null;
  let gross = eh * 60 + em - (sh * 60 + sm);
  if (gross <= 0) gross += 24 * 60;
  const paid = Math.max(0, gross - (st.unpaidBreakMinutes || 0));
  if (paid <= 0) return null;
  return Math.round((paid / 60) * 100) / 100;
}

/**
 * Determines whether the user's hours in a leave day are known:
 * 1. Explicit `allowanceConfig.hoursPerLeaveDay` (highest priority)
 * 2. Consistent shift duration from active rota pattern / shift types (when all active working shifts match)
 * 3. Otherwise `null` (`unknown`) so the UI can prompt the user cleanly.
 */
export function resolveKnownLeaveDayHours(params: {
  allowanceConfig: LeaveAllowanceConfig | null;
  shiftTypes: ShiftType[];
  rotaConfig?: RotaConfig | null;
  rotaPatterns?: RotaPattern[];
}): KnownLeaveDayHoursResult {
  const configured = params.allowanceConfig?.hoursPerLeaveDay;
  if (typeof configured === 'number' && Number.isFinite(configured) && configured >= 0.5 && configured <= 24) {
    return { hours: Math.round(configured * 100) / 100, source: 'configured' };
  }

  // Prefer shift types actively referenced in the user's rota patterns / rotaConfig
  const referencedIds = new Set<string>();
  for (const id of params.rotaConfig?.cycleDays ?? []) {
    if (id) referencedIds.add(id);
  }
  for (const pat of params.rotaPatterns ?? []) {
    for (const id of pat.cycleDays) {
      if (id) referencedIds.add(id);
    }
  }

  const candidateTypes =
    referencedIds.size > 0
      ? params.shiftTypes.filter((st) => referencedIds.has(st.id) && !st.isOff)
      : params.shiftTypes.filter((st) => !st.isOff);

  const durations: number[] = [];
  for (const st of candidateTypes) {
    const hrs = computeShiftTypePaidHours(st);
    if (hrs !== null) durations.push(hrs);
  }

  if (durations.length > 0) {
    const min = Math.min(...durations);
    const max = Math.max(...durations);
    // Only auto-infer when working shift lengths are uniform (within 15 min)
    if (max - min <= 0.25) {
      const avg = durations.reduce((a, b) => a + b, 0) / durations.length;
      return { hours: Math.round(avg * 100) / 100, source: 'pattern' };
    }
  }

  return { hours: null, source: 'unknown' };
}

/**
 * Computes annual leave entitlement, taken vs booked vs pending leave (in BOTH days and hours),
 * and remaining balance (only when an optional allowance is configured) for the selected leave year.
 *
 * Deduplicates dates across `dayOverrides` and `leaveRequests` so re-uploading a roster or
 * syncing a leave request to the calendar NEVER counts the same leave twice.
 * Unapproved leave (`leaveStatus === 'requested'` or `LeaveRequest.status === 'requested' | 'planned' | 'declined'`)
 * is NEVER counted as taken or booked.
 */
export function computeLeaveBalanceSummary(params: {
  todayIso: string;
  allowanceConfig: LeaveAllowanceConfig | null;
  dayOverrides: DayOverride[];
  leaveRequests?: LeaveRequest[];
  rotaConfig: RotaConfig | null;
  rotaPatterns?: RotaPattern[];
  shiftTypes: ShiftType[];
  yearOffset?: number;
  fallbackShiftHours?: number;
}): LeaveBalanceSummary {
  const cfg = params.allowanceConfig ?? DEFAULT_LEAVE_ALLOWANCE;
  const hasAllowance = Boolean(
    params.allowanceConfig &&
      (params.allowanceConfig.hasAllowance === true ||
        (params.allowanceConfig.hasAllowance === undefined &&
          params.allowanceConfig.annualAllowance > 0))
  );

  const knownHoursResult = resolveKnownLeaveDayHours({
    allowanceConfig: params.allowanceConfig,
    shiftTypes: params.shiftTypes,
    rotaConfig: params.rotaConfig,
    rotaPatterns: params.rotaPatterns,
  });

  const bounds = resolveLeaveYearBounds(
    params.todayIso,
    cfg.leaveYearStartMonth,
    cfg.leaveYearStartDay,
    params.yearOffset ?? 0
  );

  const shiftTypesById = indexShiftTypes(params.shiftTypes);
  const effectiveHoursPerDay = knownHoursResult.hours ?? params.fallbackShiftHours ?? 8;

  const leaveOverrides = params.dayOverrides
    .filter(
      (ov) =>
        ov.overrideType === 'annual_leave' &&
        ov.date >= bounds.startDate &&
        ov.date <= bounds.endDate
    )
    .sort((a, b) => a.date.localeCompare(b.date));

  let takenDays = 0;
  let takenHours = 0;
  let bookedDays = 0;
  let bookedHours = 0;
  let pendingDays = 0;
  let pendingHours = 0;
  let takenDaysCount = 0;
  let bookedDaysCount = 0;

  const round2 = (n: number) => Math.round(n * 100) / 100;
  const countedOverrideDates = new Set<string>();
  const entries: LeaveEntryItem[] = [];

  // 1. Count annual leave from dayOverrides first (single source per calendar date)
  for (const ov of leaveOverrides) {
    if (countedOverrideDates.has(ov.date)) continue;
    countedOverrideDates.add(ov.date);

    const base = resolveBasePatternShiftForDate(
      ov.date,
      params.rotaConfig,
      shiftTypesById,
      params.rotaPatterns ?? []
    );
    const hoursEquivalent =
      typeof ov.leaveHours === 'number' && ov.leaveHours > 0
        ? round2(ov.leaveHours)
        : base
          ? round2(base.paidMinutes / 60)
          : effectiveHoursPerDay;

    const status: 'approved' | 'requested' =
      ov.leaveStatus === 'requested' ? 'requested' : 'approved';
    const isTaken = status === 'approved' && ov.date <= params.todayIso;

    if (status === 'requested') {
      pendingDays += 1;
      pendingHours += hoursEquivalent;
    } else if (isTaken) {
      takenDays += 1;
      takenHours += hoursEquivalent;
      takenDaysCount += 1;
    } else {
      bookedDays += 1;
      bookedHours += hoursEquivalent;
      bookedDaysCount += 1;
    }

    entries.push({
      date: ov.date,
      note: ov.note,
      isTaken,
      status,
      source: 'override',
      baseShiftName: base ? base.shiftType.name : null,
      hoursEquivalent,
      dayValue: 1,
    });
  }

  // 2. Fold in leaveRequests for dates not already counted via dayOverrides (no double-counting!)
  const countedRequestDates = new Set<string>(countedOverrideDates);
  for (const req of params.leaveRequests ?? []) {
    if (req.status === 'declined') continue;
    if (req.endDate < bounds.startDate || req.startDate > bounds.endDate) continue;

    // Resolve exact dates belonging to this request within the leave year
    let reqDates: string[] = [];
    if (req.dates && req.dates.length > 0) {
      reqDates = Array.from(new Set(req.dates))
        .filter((d) => d >= bounds.startDate && d <= bounds.endDate)
        .sort();
    } else if (req.startDate && req.endDate) {
      const clampedStart = req.startDate < bounds.startDate ? bounds.startDate : req.startDate;
      const clampedEnd = req.endDate > bounds.endDate ? bounds.endDate : req.endDate;
      const span = Math.min(90, Math.max(1, diffDays(clampedStart, clampedEnd) + 1));
      for (let i = 0; i < span; i++) {
        reqDates.push(addDays(clampedStart, i));
      }
    }

    const uncoveredDates = reqDates.filter((d) => !countedRequestDates.has(d));
    if (uncoveredDates.length === 0) continue;

    for (const d of uncoveredDates) {
      countedRequestDates.add(d);
    }

    const totalSpanCount = Math.max(1, reqDates.length);
    const uncoveredRatio = uncoveredDates.length / totalSpanCount;
    const reqHoursPerDay =
      typeof req.hoursPerDay === 'number' && req.hoursPerDay > 0
        ? req.hoursPerDay
        : effectiveHoursPerDay;

    // Derive total days & hours for this request accurately
    let reqTotalDays: number;
    let reqTotalHours: number;
    if (cfg.unit === 'hours' && !(req.dates && req.dates.length > 0)) {
      reqTotalHours =
        typeof req.deductionHours === 'number' && req.deductionHours > 0
          ? req.deductionHours
          : req.deductionAmount;
      reqTotalDays = reqHoursPerDay > 0 ? reqTotalHours / reqHoursPerDay : uncoveredDates.length;
    } else {
      reqTotalDays =
        req.dates && req.dates.length > 0
          ? req.dates.length
          : req.deductionAmount > 0
            ? req.deductionAmount
            : totalSpanCount;
      reqTotalHours =
        typeof req.deductionHours === 'number' && req.deductionHours > 0
          ? req.deductionHours
          : reqTotalDays * reqHoursPerDay;
    }

    const uncoveredDays = round2(reqTotalDays * uncoveredRatio);
    const uncoveredHours = round2(reqTotalHours * uncoveredRatio);

    if (req.status === 'approved') {
      const takenDatesCount = uncoveredDates.filter((d) => d <= params.todayIso).length;
      const bookedDatesCount = uncoveredDates.length - takenDatesCount;
      const takenFraction = takenDatesCount / uncoveredDates.length;
      const bookedFraction = bookedDatesCount / uncoveredDates.length;

      takenDays += uncoveredDays * takenFraction;
      takenHours += uncoveredHours * takenFraction;
      takenDaysCount += takenDatesCount;

      bookedDays += uncoveredDays * bookedFraction;
      bookedHours += uncoveredHours * bookedFraction;
      bookedDaysCount += bookedDatesCount;

      const perDateDays = uncoveredDays / uncoveredDates.length;
      const perDateHours = uncoveredHours / uncoveredDates.length;
      for (const d of uncoveredDates) {
        entries.push({
          date: d,
          note: req.title || req.note,
          isTaken: d <= params.todayIso,
          status: 'approved',
          source: 'request',
          baseShiftName: null,
          hoursEquivalent: round2(perDateHours),
          dayValue: round2(perDateDays),
        });
      }
    } else {
      // 'requested' or 'planned' — NEVER count as taken or booked!
      pendingDays += uncoveredDays;
      pendingHours += uncoveredHours;

      const perDateDays = uncoveredDays / uncoveredDates.length;
      const perDateHours = uncoveredHours / uncoveredDates.length;
      for (const d of uncoveredDates) {
        entries.push({
          date: d,
          note: req.title || req.note,
          isTaken: false,
          status: 'requested',
          source: 'request',
          baseShiftName: null,
          hoursEquivalent: round2(perDateHours),
          dayValue: round2(perDateDays),
        });
      }
    }
  }

  entries.sort((a, b) => a.date.localeCompare(b.date));

  const takenDaysR = round2(takenDays);
  const takenHoursR = round2(takenHours);
  const bookedDaysR = round2(bookedDays);
  const bookedHoursR = round2(bookedHours);
  const pendingDaysR = round2(pendingDays);
  const pendingHoursR = round2(pendingHours);
  const usedDaysR = round2(takenDaysR + bookedDaysR);
  const usedHoursR = round2(takenHoursR + bookedHoursR);

  const taken = cfg.unit === 'hours' ? takenHoursR : takenDaysR;
  const booked = cfg.unit === 'hours' ? bookedHoursR : bookedDaysR;
  const totalEntitlement = hasAllowance ? round2(cfg.annualAllowance + cfg.carriedOver) : 0;
  const usedTotal = round2(taken + booked);
  const remaining = hasAllowance ? round2(totalEntitlement - usedTotal) : 0;

  let remainingDays: number | null = null;
  let remainingHours: number | null = null;
  if (hasAllowance) {
    if (cfg.unit === 'hours') {
      remainingHours = remaining;
      remainingDays =
        knownHoursResult.hours && knownHoursResult.hours > 0
          ? round2(remaining / knownHoursResult.hours)
          : round2(remaining / effectiveHoursPerDay);
    } else {
      remainingDays = remaining;
      remainingHours =
        knownHoursResult.hours && knownHoursResult.hours > 0
          ? round2(remaining * knownHoursResult.hours)
          : null;
    }
  }

  return {
    unit: cfg.unit,
    isConfigured: Boolean(params.allowanceConfig),
    hasAllowance,
    hoursPerLeaveDay: knownHoursResult.hours,
    hoursPerLeaveDayKnown: knownHoursResult.hours !== null,
    leaveYearStart: bounds.startDate,
    leaveYearEnd: bounds.endDate,
    leaveYearLabel: bounds.label,
    annualAllowance: hasAllowance ? cfg.annualAllowance : 0,
    carriedOver: hasAllowance ? cfg.carriedOver : 0,
    totalEntitlement,
    taken,
    booked,
    usedTotal,
    remaining,
    takenDaysCount,
    bookedDaysCount,
    takenDays: takenDaysR,
    takenHours: takenHoursR,
    bookedDays: bookedDaysR,
    bookedHours: bookedHoursR,
    pendingDays: pendingDaysR,
    pendingHours: pendingHoursR,
    usedDays: usedDaysR,
    usedHours: usedHoursR,
    remainingDays,
    remainingHours,
    entries,
  };
}

export function formatLeaveAmount(value: number, unit: LeaveAllowanceUnit): string {
  const rounded = Math.round(value * 10) / 10;
  const numStr = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  if (unit === 'hours') return `${numStr}h`;
  return `${numStr} ${Math.abs(rounded) === 1 ? 'day' : 'days'}`;
}

export function formatLeaveDaysAndHours(
  days: number,
  hours: number | null,
  showHours = true
): string {
  const daysStr = formatLeaveAmount(days, 'days');
  if (!showHours || hours === null) return daysStr;
  return `${daysStr} · ${formatLeaveAmount(hours, 'hours')}`;
}

export function formatSignedMinutes(deltaMinutes: number): string {
  if (deltaMinutes === 0) return 'No change';
  const sign = deltaMinutes > 0 ? '+' : '−';
  const abs = Math.abs(Math.round(deltaMinutes));
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  if (h === 0) return `${sign}${m}m`;
  if (m === 0) return `${sign}${h}h`;
  return `${sign}${h}h ${m}m`;
}
