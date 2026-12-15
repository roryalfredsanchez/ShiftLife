import type {
  DayOverride,
  DismissedDayWarning,
  LeaveRequest,
  ManualShift,
  OvertimeLog,
  PartnerShift,
  PrivateEvent,
  RepeatingCommitment,
  RosterCode,
  RotaConfig,
  RotaPattern,
  SharedEvent,
  ShiftColor,
  ShiftType,
} from '../types';
import {
  addDays,
  computeIntervalOverlapMinutes,
  computeShiftInterval,
  DEFAULT_TIME_ZONE,
  formatMinutesAsHours,
  indexManualShiftsByDate,
  indexOverrides,
  indexShiftTypes,
  parseIsoDate,
  resolveRotaDay,
  resolveWallClockToUtcMs,
} from './rotaEngine';
import {
  formatUtcInHomeTimeHHMM,
  mergeSimpleIntervals,
  parseUtcOrLocalTimestamp,
} from './togetherEngine';

export interface CommitmentOccurrence {
  commitmentId: string;
  title: string;
  date: string; // YYYY-MM-DD
  startTime: string; // HH:MM
  endTime: string; // HH:MM
  startUtcMs: number;
  endUtcMs: number;
  color: ShiftColor;
  note: string;
  isShared: boolean;
}

export type ScheduleWarningKind =
  | 'shift_overlap'
  | 'leave_overlap'
  | 'commitment_overlap'
  | 'event_overlap'
  | 'short_rest';

export interface ScheduleWarning {
  key: string; // Deterministic signature for per-day dismissal
  date: string; // YYYY-MM-DD
  kind: ScheduleWarningKind;
  severity: 'high' | 'medium';
  title: string;
  detail: string;
}

interface WorkInterval {
  id: string;
  date: string; // Start calendar date YYYY-MM-DD
  label: string;
  startTime: string;
  endTime: string;
  startUtcMs: number;
  endUtcMs: number;
  source: 'rota' | 'manual' | 'imported' | 'overtime';
}

interface TimedEventItem {
  id: string;
  date: string;
  title: string;
  startTime: string;
  endTime: string;
  startUtcMs: number;
  endUtcMs: number;
  isShared: boolean;
}

export interface DetectWarningsInput {
  startDateIso: string;
  dayCount: number;
  timeZone?: string;
  rotaConfig: RotaConfig | null;
  rotaPatterns?: RotaPattern[];
  shiftTypes: ShiftType[];
  dayOverrides: DayOverride[];
  manualShifts: ManualShift[];
  partnerShifts?: PartnerShift[];
  rosterCodes?: RosterCode[];
  overtimeLogs?: OvertimeLog[];
  leaveRequests?: LeaveRequest[];
  privateEvents?: PrivateEvent[];
  sharedEvents?: SharedEvent[];
  partnerSharedEvents?: SharedEvent[];
  privateCommitments?: RepeatingCommitment[];
  sharedCommitments?: RepeatingCommitment[];
  /** Optional user-defined minimum rest hours between shifts. No default (<= 0 or nullish disables short-rest warnings). */
  minRestHours?: number | null;
}

export type AppointmentTimeOfDay = 'any' | 'morning' | 'afternoon' | 'evening';
export type AppointmentDayFilter = 'any' | 'weekdays' | 'weekends';

export interface ParsedAppointmentQuery {
  title: string;
  durationMinutes: number;
  timeOfDay: AppointmentTimeOfDay;
  dayFilter: AppointmentDayFilter;
}

export interface AppointmentSlotSuggestion {
  id: string;
  date: string;
  startTime: string;
  endTime: string;
  windowStartTime: string;
  windowEndTime: string;
  windowDurationMinutes: number;
  isFullDayOff: boolean;
  reason: string;
  score: number;
}

const WEEKDAY_NAMES_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function getIsoWeekday(dateIso: string): number {
  const { year, month, day } = parseIsoDate(dateIso);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

export function formatCommitmentDaysSummary(daysOfWeek: number[]): string {
  const uniqueSorted = Array.from(new Set(daysOfWeek))
    .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
    .sort((a, b) => {
      // Sort Monday-first for crisp human reading
      const aMon = a === 0 ? 7 : a;
      const bMon = b === 0 ? 7 : b;
      return aMon - bMon;
    });

  if (uniqueSorted.length === 7) return 'Every day';
  if (
    uniqueSorted.length === 5 &&
    uniqueSorted.every((d, idx) => d === idx + 1)
  ) {
    return 'Mon–Fri';
  }
  if (uniqueSorted.length === 2 && uniqueSorted[0] === 6 && uniqueSorted[1] === 0) {
    return 'Weekends';
  }
  return uniqueSorted.map((d) => WEEKDAY_NAMES_SHORT[d]).join(' · ');
}

/**
 * Expands repeating commitments across [startDateIso .. startDateIso + dayCount - 1]
 * into concrete dated occurrences in the user's timezone.
 */
export function expandCommitmentsForRange(params: {
  privateCommitments?: RepeatingCommitment[];
  sharedCommitments?: RepeatingCommitment[];
  startDateIso: string;
  dayCount: number;
  timeZone?: string;
}): Record<string, CommitmentOccurrence[]> {
  const tz = params.timeZone || DEFAULT_TIME_ZONE;
  const byDate: Record<string, CommitmentOccurrence[]> = {};
  const allTagged: Array<{ item: RepeatingCommitment; isShared: boolean }> = [
    ...(params.privateCommitments ?? []).map((item) => ({ item, isShared: false })),
    ...(params.sharedCommitments ?? []).map((item) => ({ item, isShared: true })),
  ];

  if (allTagged.length === 0 || params.dayCount <= 0) return byDate;

  for (let i = 0; i < params.dayCount; i++) {
    const dateIso = addDays(params.startDateIso, i);
    const weekday = getIsoWeekday(dateIso);

    for (const { item, isShared } of allTagged) {
      if (!item.daysOfWeek.includes(weekday)) continue;
      if (item.startDate && dateIso < item.startDate) continue;
      if (item.endDate && dateIso > item.endDate) continue;

      const interval = computeShiftInterval(dateIso, item.startTime, item.endTime, 0, tz);
      if (interval.endUtcMs <= interval.startUtcMs) continue;

      if (!byDate[dateIso]) byDate[dateIso] = [];
      byDate[dateIso].push({
        commitmentId: item.id,
        title: item.title,
        date: dateIso,
        startTime: item.startTime,
        endTime: item.endTime,
        startUtcMs: interval.startUtcMs,
        endUtcMs: interval.endUtcMs,
        color: item.color,
        note: item.note,
        isShared,
      });
    }

    if (byDate[dateIso]) {
      byDate[dateIso].sort((a, b) => a.startUtcMs - b.startUtcMs);
    }
  }

  return byDate;
}

function collectLeaveDateLabels(params: {
  startDateIso: string;
  dayCount: number;
  timeZone: string;
  rotaConfig: RotaConfig | null;
  rotaPatterns: RotaPattern[];
  shiftTypesById: Record<string, ShiftType>;
  overridesByDate: Record<string, DayOverride>;
  manualByDate: Record<string, ManualShift[]>;
  leaveRequests: LeaveRequest[];
  partnerShifts: PartnerShift[];
  rosterCodes: RosterCode[];
}): Record<string, string> {
  const leaveMap: Record<string, string> = {};
  const endDateIso = addDays(params.startDateIso, params.dayCount - 1);

  const leaveCodeSet = new Set<string>(['AL']);
  for (const rc of params.rosterCodes) {
    if (rc.isAnnualLeave) leaveCodeSet.add(rc.code.trim().toUpperCase());
  }

  // 1. Day overrides & resolved rota leave days
  for (let i = 0; i < params.dayCount; i++) {
    const dateIso = addDays(params.startDateIso, i);
    const resolved = resolveRotaDay(
      dateIso,
      params.rotaConfig,
      params.shiftTypesById,
      params.overridesByDate,
      params.manualByDate,
      params.rotaPatterns,
      params.timeZone
    );
    if (resolved.isLeave) {
      leaveMap[dateIso] = resolved.isSickness
        ? 'Sickness'
        : resolved.label || 'Annual leave';
    }
  }

  // 2. Active leave requests (approved, requested, or planned — ignore declined)
  for (const req of params.leaveRequests) {
    if (req.status === 'declined') continue;
    const dates =
      req.dates && req.dates.length > 0
        ? req.dates
        : (() => {
            const out: string[] = [];
            let cur = req.startDate;
            let guard = 0;
            while (cur <= req.endDate && guard < 120) {
              out.push(cur);
              cur = addDays(cur, 1);
              guard += 1;
            }
            return out;
          })();
    for (const d of dates) {
      if (d < params.startDateIso || d > endDateIso) continue;
      if (!leaveMap[d]) {
        leaveMap[d] = req.title || 'Annual leave';
      }
    }
  }

  // 3. Imported leave shifts (e.g. code AL)
  for (const ps of params.partnerShifts) {
    const code = (ps.code || '').trim().toUpperCase();
    const isLeaveShift =
      (code && leaveCodeSet.has(code)) ||
      /\bannual\s*leave\b|\bholiday\b/i.test(ps.title);
    if (!isLeaveShift) continue;
    const startMs = parseUtcOrLocalTimestamp(ps.startAt, params.timeZone);
    if (!Number.isFinite(startMs)) continue;
    const dateIso = ps.startAt.slice(0, 10);
    if (dateIso >= params.startDateIso && dateIso <= endDateIso && !leaveMap[dateIso]) {
      leaveMap[dateIso] = ps.title || 'Annual leave';
    }
  }

  return leaveMap;
}

function collectWorkIntervals(params: {
  startDateIso: string;
  dayCount: number;
  timeZone: string;
  rotaConfig: RotaConfig | null;
  rotaPatterns: RotaPattern[];
  shiftTypesById: Record<string, ShiftType>;
  overridesByDate: Record<string, DayOverride>;
  manualByDate: Record<string, ManualShift[]>;
  partnerShifts: PartnerShift[];
  rosterCodes: RosterCode[];
  overtimeLogs: OvertimeLog[];
}): WorkInterval[] {
  const intervals: WorkInterval[] = [];
  const endDateIso = addDays(params.startDateIso, params.dayCount - 1);

  const leaveCodeSet = new Set<string>(['AL']);
  for (const rc of params.rosterCodes) {
    if (rc.isAnnualLeave) leaveCodeSet.add(rc.code.trim().toUpperCase());
  }

  // 1. Pattern + override + manual shifts via resolveRotaDay
  for (let i = 0; i < params.dayCount; i++) {
    const dateIso = addDays(params.startDateIso, i);
    const resolved = resolveRotaDay(
      dateIso,
      params.rotaConfig,
      params.shiftTypesById,
      params.overridesByDate,
      params.manualByDate,
      params.rotaPatterns,
      params.timeZone
    );
    for (const s of resolved.shifts) {
      intervals.push({
        id: s.id,
        date: s.date,
        label: s.label,
        startTime: s.startTime,
        endTime: s.endTime,
        startUtcMs: s.startUtcMs,
        endUtcMs: s.endUtcMs,
        source: s.source === 'manual' ? 'manual' : 'rota',
      });
    }
  }

  // 2. Imported / partner shifts (working shifts only)
  const rangeStartMs = resolveWallClockToUtcMs(params.startDateIso, '00:00', params.timeZone);
  const rangeEndMs = resolveWallClockToUtcMs(addDays(endDateIso, 1), '00:00', params.timeZone);

  for (const ps of params.partnerShifts) {
    if (ps.shiftCategory === 'off') continue;
    const code = (ps.code || '').trim().toUpperCase();
    if ((code && leaveCodeSet.has(code)) || /\bannual\s*leave\b/i.test(ps.title)) continue;
    const startUtcMs = parseUtcOrLocalTimestamp(ps.startAt, params.timeZone);
    const endUtcMs = parseUtcOrLocalTimestamp(ps.endAt, params.timeZone);
    if (!Number.isFinite(startUtcMs) || !Number.isFinite(endUtcMs) || endUtcMs <= startUtcMs) {
      continue;
    }
    if (endUtcMs <= rangeStartMs || startUtcMs >= rangeEndMs) continue;

    // Avoid duplicating an identical interval already added by manual/rota
    const duplicate = intervals.some(
      (existing) =>
        Math.abs(existing.startUtcMs - startUtcMs) < 60_000 &&
        Math.abs(existing.endUtcMs - endUtcMs) < 60_000
    );
    if (duplicate) continue;

    const dateIso = ps.startAt.slice(0, 10);
    intervals.push({
      id: `ps:${ps.id}`,
      date: dateIso,
      label: ps.title,
      startTime: formatUtcInHomeTimeHHMM(startUtcMs, params.timeZone),
      endTime: formatUtcInHomeTimeHHMM(endUtcMs, params.timeZone),
      startUtcMs,
      endUtcMs,
      source: 'imported',
    });
  }

  // 3. Timed overtime logs
  for (const ot of params.overtimeLogs) {
    if (ot.date < params.startDateIso || ot.date > endDateIso) continue;
    if (!ot.startTime || !ot.endTime) continue;
    const iv = computeShiftInterval(ot.date, ot.startTime, ot.endTime, 0, params.timeZone);
    if (iv.endUtcMs <= iv.startUtcMs) continue;
    intervals.push({
      id: `ot:${ot.id}`,
      date: ot.date,
      label: ot.label || 'Overtime',
      startTime: ot.startTime,
      endTime: ot.endTime,
      startUtcMs: iv.startUtcMs,
      endUtcMs: iv.endUtcMs,
      source: 'overtime',
    });
  }

  intervals.sort((a, b) => a.startUtcMs - b.startUtcMs || a.endUtcMs - b.endUtcMs);
  return intervals;
}

function collectTimedEvents(params: {
  startDateIso: string;
  dayCount: number;
  timeZone: string;
  privateEvents: PrivateEvent[];
  sharedEvents: SharedEvent[];
  partnerSharedEvents: SharedEvent[];
}): TimedEventItem[] {
  const out: TimedEventItem[] = [];
  const endDateIso = addDays(params.startDateIso, params.dayCount - 1);
  const rangeStartMs = resolveWallClockToUtcMs(params.startDateIso, '00:00', params.timeZone);
  const rangeEndMs = resolveWallClockToUtcMs(addDays(endDateIso, 1), '00:00', params.timeZone);

  const all: Array<{
    id: string;
    title: string;
    startAt: string;
    endAt: string;
    completed: boolean;
    isShared: boolean;
  }> = [
    ...params.privateEvents.map((e) => ({ ...e, isShared: false })),
    ...params.sharedEvents.map((e) => ({ ...e, isShared: true })),
    ...params.partnerSharedEvents.map((e) => ({ ...e, isShared: true })),
  ];

  for (const ev of all) {
    if (ev.completed) continue;
    if (!ev.startAt) continue;
    const startUtcMs = parseUtcOrLocalTimestamp(ev.startAt, params.timeZone);
    if (!Number.isFinite(startUtcMs)) continue;
    let endUtcMs = ev.endAt ? parseUtcOrLocalTimestamp(ev.endAt, params.timeZone) : NaN;
    if (!Number.isFinite(endUtcMs) || endUtcMs <= startUtcMs) {
      // Default point-in-time reminder to 30m check window if it has an explicit time (HH:MM)
      const hasTime = ev.startAt.includes('T');
      if (!hasTime) continue;
      endUtcMs = startUtcMs + 30 * 60_000;
    }
    if (endUtcMs <= rangeStartMs || startUtcMs >= rangeEndMs) continue;

    out.push({
      id: ev.id,
      date: ev.startAt.slice(0, 10),
      title: ev.title,
      startTime: formatUtcInHomeTimeHHMM(startUtcMs, params.timeZone),
      endTime: formatUtcInHomeTimeHHMM(endUtcMs, params.timeZone),
      startUtcMs,
      endUtcMs,
      isShared: ev.isShared,
    });
  }

  out.sort((a, b) => a.startUtcMs - b.startUtcMs);
  return out;
}

/**
 * Detects overlap warnings (shift-shift, anything-vs-leave, commitment-vs-shift,
 * event-vs-shift) and user-configured short-rest warnings across the target range.
 *
 * No pop-ups; returns deterministic keys per day so users can dismiss warnings for that day.
 */
export function detectScheduleWarningsForRange(
  input: DetectWarningsInput
): Record<string, ScheduleWarning[]> {
  const tz = input.timeZone || DEFAULT_TIME_ZONE;
  const warningsByDate: Record<string, ScheduleWarning[]> = {};
  if (input.dayCount <= 0) return warningsByDate;

  const targetStart = input.startDateIso;
  const targetEnd = addDays(input.startDateIso, input.dayCount - 1);

  // Include 1 day before and 1 day after so cross-midnight overlaps & late->early rest checks work at month edges
  const paddedStart = addDays(targetStart, -1);
  const paddedCount = input.dayCount + 2;

  const shiftTypesById = indexShiftTypes(input.shiftTypes);
  const overridesByDate = indexOverrides(input.dayOverrides);
  const manualByDate = indexManualShiftsByDate(input.manualShifts);

  const workIntervals = collectWorkIntervals({
    startDateIso: paddedStart,
    dayCount: paddedCount,
    timeZone: tz,
    rotaConfig: input.rotaConfig,
    rotaPatterns: input.rotaPatterns ?? [],
    shiftTypesById,
    overridesByDate,
    manualByDate,
    partnerShifts: input.partnerShifts ?? [],
    rosterCodes: input.rosterCodes ?? [],
    overtimeLogs: input.overtimeLogs ?? [],
  });

  const leaveByDate = collectLeaveDateLabels({
    startDateIso: paddedStart,
    dayCount: paddedCount,
    timeZone: tz,
    rotaConfig: input.rotaConfig,
    rotaPatterns: input.rotaPatterns ?? [],
    shiftTypesById,
    overridesByDate,
    manualByDate,
    leaveRequests: input.leaveRequests ?? [],
    partnerShifts: input.partnerShifts ?? [],
    rosterCodes: input.rosterCodes ?? [],
  });

  const commitmentsByDate = expandCommitmentsForRange({
    privateCommitments: input.privateCommitments,
    sharedCommitments: input.sharedCommitments,
    startDateIso: paddedStart,
    dayCount: paddedCount,
    timeZone: tz,
  });

  const timedEvents = collectTimedEvents({
    startDateIso: paddedStart,
    dayCount: paddedCount,
    timeZone: tz,
    privateEvents: input.privateEvents ?? [],
    sharedEvents: input.sharedEvents ?? [],
    partnerSharedEvents: input.partnerSharedEvents ?? [],
  });

  const pushWarning = (w: ScheduleWarning) => {
    if (w.date < targetStart || w.date > targetEnd) return;
    if (!warningsByDate[w.date]) warningsByDate[w.date] = [];
    if (warningsByDate[w.date].some((existing) => existing.key === w.key)) return;
    warningsByDate[w.date].push(w);
  };

  // 1. Shift vs Shift overlaps (skip pure overtime attached to same day? Wait: if overtime overlaps a shift, that's a real overlap if timed inside shift!)
  for (let i = 0; i < workIntervals.length; i++) {
    const a = workIntervals[i];
    for (let j = i + 1; j < workIntervals.length; j++) {
      const b = workIntervals[j];
      if (b.startUtcMs >= a.endUtcMs) break;
      const overlapMins = computeIntervalOverlapMinutes(a, b);
      if (overlapMins > 0) {
        const keyDate = b.date >= targetStart && b.date <= targetEnd ? b.date : a.date;
        const pairKey = [a.id, b.id].sort().join('|');
        pushWarning({
          key: `shift_overlap:${keyDate}:${pairKey}`,
          date: keyDate,
          kind: 'shift_overlap',
          severity: 'high',
          title: 'Overlapping shifts',
          detail: `${a.label} (${a.startTime}–${a.endTime}) overlaps ${b.label} (${b.startTime}–${b.endTime}) by ${formatMinutesAsHours(overlapMins)}.`,
        });
      }
    }
  }

  // 2. Short rest between consecutive shifts (ONLY when user explicitly set minRestHours > 0 — no default)
  const minRestHours =
    typeof input.minRestHours === 'number' &&
    Number.isFinite(input.minRestHours) &&
    input.minRestHours > 0
      ? input.minRestHours
      : null;

  if (minRestHours !== null) {
    const minRestMs = minRestHours * 60 * 60 * 1000;
    // Compare adjacent non-overlapping shifts (excluding overtime logs touching the shift they extend)
    const primaryShifts = workIntervals.filter((w) => w.source !== 'overtime');
    for (let i = 0; i < primaryShifts.length - 1; i++) {
      const prev = primaryShifts[i];
      const next = primaryShifts[i + 1];
      const gapMs = next.startUtcMs - prev.endUtcMs;
      if (gapMs >= 0 && gapMs < minRestMs) {
        const gapMins = Math.round(gapMs / 60_000);
        const minLabel = Number.isInteger(minRestHours)
          ? `${minRestHours}h`
          : `${minRestHours.toFixed(1)}h`;
        pushWarning({
          key: `short_rest:${next.date}:${prev.id}->${next.id}`,
          date: next.date,
          kind: 'short_rest',
          severity: 'medium',
          title: 'Short rest between shifts',
          detail: `${formatMinutesAsHours(gapMins)} rest after ${prev.label} (ends ${prev.endTime}) before ${next.label} (starts ${next.startTime}) — under your ${minLabel} minimum.`,
        });
      }
    }
  }

  // 3. Work shift on a leave day
  for (const w of workIntervals) {
    const leaveLabel = leaveByDate[w.date];
    if (leaveLabel) {
      pushWarning({
        key: `leave_shift:${w.date}:${w.id}`,
        date: w.date,
        kind: 'leave_overlap',
        severity: 'high',
        title: 'Shift overlaps leave',
        detail: `${w.label} (${w.startTime}–${w.endTime}) falls on ${leaveLabel}.`,
      });
    }
  }

  // 4. Repeating commitments vs Shifts and vs Leave
  for (const [dateIso, occurrences] of Object.entries(commitmentsByDate)) {
    const leaveLabel = leaveByDate[dateIso];
    for (const occ of occurrences) {
      if (leaveLabel) {
        pushWarning({
          key: `leave_commitment:${dateIso}:${occ.commitmentId}`,
          date: dateIso,
          kind: 'leave_overlap',
          severity: 'medium',
          title: 'Commitment during leave',
          detail: `${occ.title} (${occ.startTime}–${occ.endTime}) overlaps ${leaveLabel}.`,
        });
      }
      for (const w of workIntervals) {
        if (w.endUtcMs <= occ.startUtcMs || w.startUtcMs >= occ.endUtcMs) continue;
        const overlapMins = computeIntervalOverlapMinutes(occ, w);
        if (overlapMins > 0) {
          pushWarning({
            key: `commitment_shift:${dateIso}:${occ.commitmentId}:${w.id}`,
            date: dateIso,
            kind: 'commitment_overlap',
            severity: 'high',
            title: 'Commitment clashes with shift',
            detail: `${occ.title} (${occ.startTime}–${occ.endTime}) overlaps ${w.label} (${w.startTime}–${w.endTime}).`,
          });
        }
      }
    }
  }

  // 5. Timed reminders / events vs Shifts, Leave, and Commitments
  for (const ev of timedEvents) {
    const leaveLabel = leaveByDate[ev.date];
    if (leaveLabel) {
      pushWarning({
        key: `leave_event:${ev.date}:${ev.id}`,
        date: ev.date,
        kind: 'leave_overlap',
        severity: 'medium',
        title: 'Event during leave',
        detail: `${ev.title} (${ev.startTime}–${ev.endTime}) falls on ${leaveLabel}.`,
      });
    }
    for (const w of workIntervals) {
      if (w.endUtcMs <= ev.startUtcMs || w.startUtcMs >= ev.endUtcMs) continue;
      const overlapMins = computeIntervalOverlapMinutes(ev, w);
      if (overlapMins > 0) {
        pushWarning({
          key: `event_shift:${ev.date}:${ev.id}:${w.id}`,
          date: ev.date,
          kind: 'event_overlap',
          severity: 'high',
          title: 'Event overlaps shift',
          detail: `${ev.title} (${ev.startTime}–${ev.endTime}) overlaps ${w.label} (${w.startTime}–${w.endTime}).`,
        });
      }
    }
    const dayCommitments = commitmentsByDate[ev.date] ?? [];
    for (const occ of dayCommitments) {
      const overlapMins = computeIntervalOverlapMinutes(ev, occ);
      if (overlapMins > 0) {
        pushWarning({
          key: `event_commitment:${ev.date}:${ev.id}:${occ.commitmentId}`,
          date: ev.date,
          kind: 'commitment_overlap',
          severity: 'medium',
          title: 'Event clashes with commitment',
          detail: `${ev.title} (${ev.startTime}–${ev.endTime}) overlaps ${occ.title} (${occ.startTime}–${occ.endTime}).`,
        });
      }
    }
  }

  return warningsByDate;
}

export function partitionDayWarnings(
  warnings: ScheduleWarning[],
  dismissedDoc?: DismissedDayWarning | null
): { active: ScheduleWarning[]; dismissed: ScheduleWarning[] } {
  if (!dismissedDoc || dismissedDoc.dismissedKeys.length === 0) {
    return { active: warnings, dismissed: [] };
  }
  const dismissedSet = new Set(dismissedDoc.dismissedKeys);
  const active: ScheduleWarning[] = [];
  const dismissed: ScheduleWarning[] = [];
  for (const w of warnings) {
    if (dismissedSet.has(w.key)) dismissed.push(w);
    else active.push(w);
  }
  return { active, dismissed };
}

/**
 * Parses a plain-English task description (e.g. "Dentist, 1 hour, weekday morning")
 * into duration, time-of-day window, and weekday/weekend preference.
 */
export function parseAppointmentQuery(rawQuery: string): ParsedAppointmentQuery {
  const cleaned = rawQuery.trim();
  const lower = cleaned.toLowerCase();

  let durationMinutes = 60;
  const hourMinMatch = lower.match(/\b(\d+)\s*h(?:ours?|rs?)?\s*(\d{1,2})\s*m(?:ins?|inutes?)?\b/);
  const decHourMatch = lower.match(/\b(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|h)\b/);
  const minOnlyMatch = lower.match(/\b(\d{2,3})\s*(?:minutes?|mins?|m)\b/);
  const halfDayMatch = /\bhalf[\s-]?day\b/.test(lower);

  if (hourMinMatch) {
    durationMinutes = Math.min(480, Math.max(15, Number(hourMinMatch[1]) * 60 + Number(hourMinMatch[2])));
  } else if (decHourMatch) {
    durationMinutes = Math.min(480, Math.max(15, Math.round(Number(decHourMatch[1]) * 60)));
  } else if (minOnlyMatch) {
    durationMinutes = Math.min(480, Math.max(15, Number(minOnlyMatch[1])));
  } else if (halfDayMatch) {
    durationMinutes = 240;
  }

  let timeOfDay: AppointmentTimeOfDay = 'any';
  if (/\b(morning|am|early)\b/.test(lower)) timeOfDay = 'morning';
  else if (/\b(afternoon|pm|midday|lunch)\b/.test(lower)) timeOfDay = 'afternoon';
  else if (/\b(evening|tonight|after work|late)\b/.test(lower)) timeOfDay = 'evening';

  let dayFilter: AppointmentDayFilter = 'any';
  if (/\b(weekday|weekdays|mon-fri|monday to friday|workday)\b/.test(lower)) {
    dayFilter = 'weekdays';
  } else if (/\b(weekend|weekends|saturday|sunday)\b/.test(lower)) {
    dayFilter = 'weekends';
  } else if (/\b(gp|doctor|dentist|optician|mot|garage|bank|council|post office|physio)\b/.test(lower)) {
    dayFilter = 'weekdays';
  }

  const title = cleaned
    .replace(/\b\d+(?:\.\d+)?\s*(?:hours?|hrs?|h|minutes?|mins?|m)\b/gi, '')
    .replace(/\b(weekday|weekdays|weekend|weekends|morning|afternoon|evening|half[\s-]?day)\b/gi, '')
    .replace(/[,·\-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return {
    title: title || 'Appointment',
    durationMinutes,
    timeOfDay,
    dayFilter,
  };
}

export interface FindAppointmentSlotsInput {
  todayIso: string;
  nowMs?: number;
  horizonDays: number; // e.g. 14, 30, 60
  durationMinutes: number;
  timeOfDay: AppointmentTimeOfDay;
  dayFilter: AppointmentDayFilter;
  timeZone?: string;
  rotaConfig: RotaConfig | null;
  rotaPatterns?: RotaPattern[];
  shiftTypes: ShiftType[];
  dayOverrides: DayOverride[];
  manualShifts: ManualShift[];
  partnerShifts?: PartnerShift[];
  rosterCodes?: RosterCode[];
  overtimeLogs?: OvertimeLog[];
  leaveRequests?: LeaveRequest[];
  privateEvents?: PrivateEvent[];
  sharedEvents?: SharedEvent[];
  partnerSharedEvents?: SharedEvent[];
  privateCommitments?: RepeatingCommitment[];
  sharedCommitments?: RepeatingCommitment[];
  nightShiftSleepMinutes?: number;
  maxResults?: number;
}

const TIME_OF_DAY_WINDOWS: Record<AppointmentTimeOfDay, { start: string; end: string }> = {
  any: { start: '08:00', end: '20:00' },
  morning: { start: '08:00', end: '12:30' },
  afternoon: { start: '12:30', end: '17:30' },
  evening: { start: '17:30', end: '21:00' },
};

/**
 * Finds ranked days & time slots that are completely free and clash-free
 * (avoiding shifts, booked leave, repeating commitments, timed reminders/events,
 * and post-night-shift recovery sleep if configured).
 */
export function findClashFreeAppointmentSlots(
  input: FindAppointmentSlotsInput
): AppointmentSlotSuggestion[] {
  const tz = input.timeZone || DEFAULT_TIME_ZONE;
  const horizon = Math.max(1, Math.min(90, input.horizonDays));
  const durationMs = Math.max(15, Math.min(480, input.durationMinutes)) * 60_000;
  const maxResults = input.maxResults ?? 8;
  const nowMs = input.nowMs ?? Date.now();
  const bufferMs = 15 * 60_000; // 15-min breathing room before/after shifts & commitments

  const paddedStart = addDays(input.todayIso, -1);
  const paddedCount = horizon + 2;

  const shiftTypesById = indexShiftTypes(input.shiftTypes);
  const overridesByDate = indexOverrides(input.dayOverrides);
  const manualByDate = indexManualShiftsByDate(input.manualShifts);

  const workIntervals = collectWorkIntervals({
    startDateIso: paddedStart,
    dayCount: paddedCount,
    timeZone: tz,
    rotaConfig: input.rotaConfig,
    rotaPatterns: input.rotaPatterns ?? [],
    shiftTypesById,
    overridesByDate,
    manualByDate,
    partnerShifts: input.partnerShifts ?? [],
    rosterCodes: input.rosterCodes ?? [],
    overtimeLogs: input.overtimeLogs ?? [],
  });

  const leaveByDate = collectLeaveDateLabels({
    startDateIso: input.todayIso,
    dayCount: horizon,
    timeZone: tz,
    rotaConfig: input.rotaConfig,
    rotaPatterns: input.rotaPatterns ?? [],
    shiftTypesById,
    overridesByDate,
    manualByDate,
    leaveRequests: input.leaveRequests ?? [],
    partnerShifts: input.partnerShifts ?? [],
    rosterCodes: input.rosterCodes ?? [],
  });

  const commitmentsByDate = expandCommitmentsForRange({
    privateCommitments: input.privateCommitments,
    sharedCommitments: input.sharedCommitments,
    startDateIso: paddedStart,
    dayCount: paddedCount,
    timeZone: tz,
  });

  const timedEvents = collectTimedEvents({
    startDateIso: paddedStart,
    dayCount: paddedCount,
    timeZone: tz,
    privateEvents: input.privateEvents ?? [],
    sharedEvents: input.sharedEvents ?? [],
    partnerSharedEvents: input.partnerSharedEvents ?? [],
  });

  // Build global busy intervals (with 15-min buffer around shifts/commitments/events + optional post-night sleep)
  const rawBusy: Array<{ start: number; end: number }> = [];
  const sleepAfterNightMs =
    typeof input.nightShiftSleepMinutes === 'number' && input.nightShiftSleepMinutes > 0
      ? input.nightShiftSleepMinutes * 60_000
      : 0;

  for (const w of workIntervals) {
    rawBusy.push({ start: w.startUtcMs - bufferMs, end: w.endUtcMs + bufferMs });
    // If shift crossed midnight (finished early morning), block configured post-night-shift sleep
    if (sleepAfterNightMs > 0) {
      const endDate = formatUtcDateInTz(w.endUtcMs, tz);
      if (endDate > w.date) {
        rawBusy.push({ start: w.endUtcMs, end: w.endUtcMs + sleepAfterNightMs });
      }
    }
  }
  for (const occurrences of Object.values(commitmentsByDate)) {
    for (const occ of occurrences) {
      rawBusy.push({ start: occ.startUtcMs - bufferMs, end: occ.endUtcMs + bufferMs });
    }
  }
  for (const ev of timedEvents) {
    rawBusy.push({ start: ev.startUtcMs - bufferMs, end: ev.endUtcMs + bufferMs });
  }

  const mergedBusy = mergeSimpleIntervals(rawBusy);
  const windowDef = TIME_OF_DAY_WINDOWS[input.timeOfDay];
  const suggestions: AppointmentSlotSuggestion[] = [];

  for (let i = 0; i < horizon; i++) {
    const dateIso = addDays(input.todayIso, i);
    const weekday = getIsoWeekday(dateIso);
    const isWeekend = weekday === 0 || weekday === 6;

    if (input.dayFilter === 'weekdays' && isWeekend) continue;
    if (input.dayFilter === 'weekends' && !isWeekend) continue;
    // Skip booked leave days so we never suggest overlapping leave
    if (leaveByDate[dateIso]) continue;

    let winStart = resolveWallClockToUtcMs(dateIso, windowDef.start, tz);
    const winEnd = resolveWallClockToUtcMs(dateIso, windowDef.end, tz);

    if (dateIso === input.todayIso) {
      // Round up to next 15-minute boundary after now + 30m lead time
      const earliestToday = Math.ceil((nowMs + 30 * 60_000) / (15 * 60_000)) * (15 * 60_000);
      if (earliestToday > winStart) winStart = earliestToday;
    }
    if (winEnd - winStart < durationMs) continue;

    // Subtract busy intervals from [winStart, winEnd]
    const freeBands: Array<{ start: number; end: number }> = [];
    let cursor = winStart;
    for (const b of mergedBusy) {
      if (b.end <= cursor) continue;
      if (b.start >= winEnd) break;
      if (b.start > cursor) {
        freeBands.push({ start: cursor, end: Math.min(b.start, winEnd) });
      }
      cursor = Math.max(cursor, b.end);
      if (cursor >= winEnd) break;
    }
    if (cursor < winEnd) {
      freeBands.push({ start: cursor, end: winEnd });
    }

    const qualifying = freeBands.filter((b) => b.end - b.start >= durationMs);
    if (qualifying.length === 0) continue;

    // Pick the longest free band on this day
    qualifying.sort((a, b) => b.end - b.start - (a.end - a.start));
    const best = qualifying[0];

    const dayStartMs = resolveWallClockToUtcMs(dateIso, '00:00', tz);
    const dayEndMs = resolveWallClockToUtcMs(addDays(dateIso, 1), '00:00', tz);
    const dayShifts = workIntervals.filter(
      (w) => w.endUtcMs > dayStartMs && w.startUtcMs < dayEndMs
    );
    const dayCommitments = commitmentsByDate[dateIso] ?? [];
    const isFullDayOff = dayShifts.length === 0;

    // Snap suggested start to a tidy 15-minute mark inside the band
    const snappedStart = Math.ceil(best.start / (15 * 60_000)) * (15 * 60_000);
    const slotStart = snappedStart + durationMs <= best.end ? snappedStart : best.start;
    const slotEnd = slotStart + durationMs;

    const startTime = formatUtcInHomeTimeHHMM(slotStart, tz);
    const endTime = formatUtcInHomeTimeHHMM(slotEnd, tz);
    const windowStartTime = formatUtcInHomeTimeHHMM(best.start, tz);
    const windowEndTime = formatUtcInHomeTimeHHMM(best.end, tz);
    const windowDurationMinutes = Math.round((best.end - best.start) / 60_000);

    let reason: string;
    if (isFullDayOff && dayCommitments.length === 0) {
      reason = `Day off · free ${windowStartTime}–${windowEndTime}`;
    } else if (isFullDayOff) {
      reason = `Day off · clear of ${dayCommitments.length === 1 ? dayCommitments[0].title : `${dayCommitments.length} commitments`}`;
    } else {
      const nextShift = dayShifts.find((s) => s.startUtcMs >= slotEnd);
      const prevShift = [...dayShifts].reverse().find((s) => s.endUtcMs <= slotStart);
      if (nextShift) {
        reason = `Free before ${nextShift.label} (${nextShift.startTime})`;
      } else if (prevShift) {
        reason = `Free after ${prevShift.label} (ends ${prevShift.endTime})`;
      } else {
        reason = `Clash-free window (${windowStartTime}–${windowEndTime})`;
      }
    }

    // Score: prefer full days off, sooner dates, and wider clash-free buffers
    const score =
      (isFullDayOff ? 1000 : 400) +
      Math.min(300, windowDurationMinutes) -
      i * 12 -
      dayCommitments.length * 25;

    suggestions.push({
      id: `slot:${dateIso}:${startTime}`,
      date: dateIso,
      startTime,
      endTime,
      windowStartTime,
      windowEndTime,
      windowDurationMinutes,
      isFullDayOff,
      reason,
      score,
    });
  }

  suggestions.sort((a, b) => b.score - a.score || a.date.localeCompare(b.date));
  return suggestions.slice(0, maxResults);
}

function formatUtcDateInTz(utcMs: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(utcMs));
  const y = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const m = parts.find((p) => p.type === 'month')?.value ?? '01';
  const d = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${y}-${m}-${d}`;
}
