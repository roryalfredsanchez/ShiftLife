import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CalendarPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Lock,
  Moon,
  Pencil,
  Plus,
  Repeat,
  RotateCcw,
  Trash2,
  TrendingDown,
  Upload,
  X,
} from 'lucide-react';
import type {
  DayOverride,
  DayOverrideType,
  DismissedDayWarning,
  LeaveAllowanceConfig,
  LeaveRequest,
  ManualShift,
  OvertimeCompensation,
  OvertimeLog,
  PartnerAvailability,
  PartnerShift,
  PrivateEvent,
  RepeatingCommitment,
  ResolvedRotaDay,
  RosterCode,
  RotaConfig,
  RotaPattern,
  SharedEvent,
  ShiftColor,
  ShiftType,
} from '../types';
import {
  clearCalendarMonth,
  deleteDayOverride,
  deleteManualShift,
  deleteOvertimeLog,
  deletePartnerShiftOnly,
  dismissWarningsForDay,
  restoreWarningsForDay,
  saveDayOverride,
  saveManualShift,
  saveOvertimeLog,
  saveRosterCode,
  updateAnnualLeaveOverridesBatch,
  updateImportedShiftsBatch,
  updateMatchingImportedShiftColors,
  updateMatchingManualShiftColors,
} from '../services/firestoreService';
import { formatUserFriendlyError } from '../firebase';
import {
  computeShiftInterval,
  DEFAULT_TIME_ZONE,
  detectClashesForCandidateShift,
  formatMinutesAsHours,
  getCalendarDateDstTransition,
  getIsoDateInTimeZone,
  indexManualShiftsByDate,
  indexOverrides,
  indexShiftTypes,
  resolveEffectivePatternForDate,
  resolveRotaDay,
  resolveWallClockToUtcMs,
} from '../utils/rotaEngine';
import {
  collectPersonBusyIntervals,
  computeOvertimeImpact,
  computeSwapTogetherImpact,
  extractAvailabilityBuffers,
  formatUtcInHomeDateTime,
  formatUtcInHomeTimeHHMM,
  mergeSimpleIntervals,
  parseUtcOrLocalTimestamp,
} from '../utils/togetherEngine';
import { formatSignedMinutes, resolveKnownLeaveDayHours } from '../utils/workAnalytics';
import {
  getShiftColorStyle,
  resolveAnnualLeaveColor,
  resolveUnifiedShiftColor,
  SHIFT_COLORS,
} from '../utils/shiftColors';
import {
  detectScheduleWarningsForRange,
  expandCommitmentsForRange,
  partitionDayWarnings,
} from '../utils/clashEngine';
import { SwapImpactPreviewCard } from './SwapImpactPreviewCard';

interface Props {
  uid: string;
  shiftTypes: ShiftType[];
  rotaConfig: RotaConfig | null;
  rotaPatterns: RotaPattern[];
  dayOverrides: DayOverride[];
  manualShifts: ManualShift[];
  myPartnerShifts?: PartnerShift[];
  overtimeLogs?: OvertimeLog[];
  rosterCodes?: RosterCode[];
  privateEvents?: PrivateEvent[];
  sharedEvents?: SharedEvent[];
  partnerSharedEvents?: SharedEvent[];
  leaveAllowance?: LeaveAllowanceConfig | null;
  leaveRequests?: LeaveRequest[];
  privateCommitments?: RepeatingCommitment[];
  sharedCommitments?: RepeatingCommitment[];
  dismissedWarnings?: DismissedDayWarning[];
  minRestHours?: number;
  homeTimeZone?: string;
  hasPartner?: boolean;
  partnerDisplayName?: string | null;
  myAvailability?: PartnerAvailability | null;
  partnerAvailability?: PartnerAvailability | null;
  partnerRotaConfig?: RotaConfig | null;
  partnerRotaPatterns?: RotaPattern[];
  partnerShiftTypes?: ShiftType[];
  partnerManualShifts?: ManualShift[];
  partnerShifts?: PartnerShift[];
  isOnline: boolean;
  initialSelectedDate: string | null;
  onClearInitialSelectedDate: () => void;
  onOpenQuickAdd: (initialDate?: string) => void;
  onOpenRosterImport?: (tab?: 'screenshot' | 'ics' | 'codes') => void;
}

const WEEKDAYS_MON_FIRST = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const OVERRIDE_OPTIONS: Array<{
  type: DayOverrideType;
  label: string;
  hint: string;
}> = [
  { type: 'swap', label: 'Swap', hint: 'Trade pattern shift or swap to Off' },
  { type: 'annual_leave', label: 'Annual leave', hint: 'Booked holiday (private)' },
  { type: 'sickness', label: 'Sickness', hint: 'Sick day (private)' },
  { type: 'overtime', label: 'Overtime', hint: 'Pattern overtime replacement' },
];

interface MonthOption {
  year: number;
  month: number;
  key: string;
  label: string;
}

function buildMonthRange(centerYear: number, centerMonth: number): MonthOption[] {
  const list: MonthOption[] = [];
  for (let offset = -3; offset <= 18; offset++) {
    const dt = new Date(Date.UTC(centerYear, centerMonth - 1 + offset, 1));
    const y = dt.getUTCFullYear();
    const m = dt.getUTCMonth() + 1;
    const key = `${y}-${String(m).padStart(2, '0')}`;
    const label = new Intl.DateTimeFormat('en-GB', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(dt);
    list.push({ year: y, month: m, key, label });
  }
  return list;
}

function formatFullDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

const QUICK_OT_HOURS = [1, 2, 3, 4, 6, 8, 12];

function addMinutesToHHMM(startHHMM: string, addMinutes: number): string {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(startHHMM);
  if (!m) return '17:00';
  const total = ((Number(m[1]) * 60 + Number(m[2]) + addMinutes) % 1440 + 1440) % 1440;
  const h = Math.floor(total / 60);
  const min = total % 60;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

export const ShiftCalendarView: React.FC<Props> = ({
  uid,
  shiftTypes,
  rotaConfig,
  rotaPatterns,
  dayOverrides,
  manualShifts,
  myPartnerShifts = [],
  overtimeLogs = [],
  rosterCodes = [],
  privateEvents = [],
  sharedEvents = [],
  partnerSharedEvents = [],
  leaveAllowance = null,
  leaveRequests = [],
  privateCommitments = [],
  sharedCommitments = [],
  dismissedWarnings = [],
  minRestHours,
  homeTimeZone,
  hasPartner = false,
  partnerDisplayName = null,
  myAvailability = null,
  partnerAvailability = null,
  partnerRotaConfig = null,
  partnerRotaPatterns = [],
  partnerShiftTypes = [],
  partnerManualShifts = [],
  partnerShifts = [],
  isOnline,
  initialSelectedDate,
  onClearInitialSelectedDate,
  onOpenQuickAdd,
  onOpenRosterImport,
}) => {
  const timeZone = homeTimeZone || rotaConfig?.timeZone || DEFAULT_TIME_ZONE;
  const hasAnyPattern = Boolean(rotaConfig) || rotaPatterns.length > 0;
  const todayIso = useMemo(() => getIsoDateInTimeZone(Date.now(), timeZone), [timeZone]);
  const [todayYear, todayMonth] = useMemo(() => {
    const [y, m] = todayIso.split('-').map(Number);
    return [y, m];
  }, [todayIso]);

  const monthOptions = useMemo(
    () => buildMonthRange(todayYear, todayMonth),
    [todayYear, todayMonth]
  );

  const [monthIdx, setMonthIdx] = useState<number>(3);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [sheetTab, setSheetTab] = useState<'manual' | 'overtime' | 'override'>('manual');

  // --- Clear Month modal state ---
  const [showClearMonthModal, setShowClearMonthModal] = useState(false);
  const [clearIncludeManual, setClearIncludeManual] = useState(true);
  const [clearIncludeImported, setClearIncludeImported] = useState(true);
  const [clearIncludeOverrides, setClearIncludeOverrides] = useState(true);
  const [clearIncludeOvertime, setClearIncludeOvertime] = useState(false);
  const [clearingMonth, setClearingMonth] = useState(false);
  const [clearMonthError, setClearMonthError] = useState<string | null>(null);
  const [clearMonthNotice, setClearMonthNotice] = useState<string | null>(null);

  // --- Manual / One-Off shift form inside Day Sheet ---
  const [editingManualId, setEditingManualId] = useState<string | null>(null);
  const [msTitle, setMsTitle] = useState('Shift');
  const [msCode, setMsCode] = useState('SHF');
  const [msStartTime, setMsStartTime] = useState('09:00');
  const [msEndTime, setMsEndTime] = useState('17:00');
  const [msBreakMins, setMsBreakMins] = useState(30);
  const [msColor, setMsColor] = useState<ShiftColor>('sky');
  const [savingMs, setSavingMs] = useState(false);
  const [msError, setMsError] = useState<string | null>(null);

  // --- Overtime hours adder form inside Day Sheet ---
  const [otStartTime, setOtStartTime] = useState('17:00');
  const [otEndTime, setOtEndTime] = useState('19:00');
  const [otLabel, setOtLabel] = useState('Overtime');
  const [otCompensation, setOtCompensation] = useState<OvertimeCompensation>('paid');
  const [otNote, setOtNote] = useState('');
  const [savingOt, setSavingOt] = useState(false);
  const [otError, setOtError] = useState<string | null>(null);

  // --- Override form inside Day Sheet ---
  const [ovType, setOvType] = useState<DayOverrideType>('annual_leave');
  const [ovShiftTypeId, setOvShiftTypeId] = useState<string>('');
  const [ovCustomLabel, setOvCustomLabel] = useState<string>('');
  const [ovStartTime, setOvStartTime] = useState<string>('08:00');
  const [ovEndTime, setOvEndTime] = useState<string>('16:00');
  const [ovBreakMins, setOvBreakMins] = useState<number>(30);
  const [ovNote, setOvNote] = useState<string>('');
  const [ovLeaveStatus, setOvLeaveStatus] = useState<'approved' | 'requested'>('approved');
  const [savingOv, setSavingOv] = useState(false);
  const [ovError, setOvError] = useState<string | null>(null);

  const typesMap = useMemo(() => indexShiftTypes(shiftTypes), [shiftTypes]);
  const overridesMap = useMemo(() => indexOverrides(dayOverrides), [dayOverrides]);
  const manualMap = useMemo(() => indexManualShiftsByDate(manualShifts), [manualShifts]);
  const workingTemplates = useMemo(() => shiftTypes.filter((s) => !s.isOff), [shiftTypes]);
  const [resettingColorId, setResettingColorId] = useState<string | null>(null);

  // --- Inline single / batch editor for Imported Shifts inside Day Sheet ---
  const [editingImportedId, setEditingImportedId] = useState<string | null>(null);
  const [impEditTitle, setImpEditTitle] = useState('');
  const [impEditCode, setImpEditCode] = useState('');
  const [impEditColor, setImpEditColor] = useState<ShiftColor>('sky');
  const [impEditScope, setImpEditScope] = useState<'single' | 'batch'>('batch');
  const [savingImpEdit, setSavingImpEdit] = useState(false);
  const [impEditError, setImpEditError] = useState<string | null>(null);
  const [impEditNotice, setImpEditNotice] = useState<string | null>(null);

  // --- Inline single / batch editor for Annual Leave inside Day Sheet ---
  const [editingLeave, setEditingLeave] = useState(false);
  const [leaveEditLabel, setLeaveEditLabel] = useState('Annual Leave');
  const [leaveEditCode, setLeaveEditCode] = useState('AL');
  const [leaveEditColor, setLeaveEditColor] = useState<ShiftColor>('emerald');
  const [leaveEditScope, setLeaveEditScope] = useState<'single' | 'batch'>('batch');
  const [savingLeaveEdit, setSavingLeaveEdit] = useState(false);
  const [leaveEditError, setLeaveEditError] = useState<string | null>(null);
  const [leaveEditNotice, setLeaveEditNotice] = useState<string | null>(null);

  const myEvents = useMemo(
    () => [...privateEvents, ...sharedEvents],
    [privateEvents, sharedEvents]
  );

  const eventsByDate = useMemo(() => {
    const map: Record<string, Array<{ id: string; title: string; startMs: number; endMs: number; isShared: boolean }>> = {};
    for (const ev of myEvents) {
      if (ev.completed) continue;
      const startMs = parseUtcOrLocalTimestamp(ev.startAt, timeZone);
      if (Number.isNaN(startMs)) continue;
      let endMs = ev.endAt ? parseUtcOrLocalTimestamp(ev.endAt, timeZone) : NaN;
      if (Number.isNaN(endMs) || endMs <= startMs) {
        endMs = startMs + 60 * 60_000;
      }
      const dateIso = getIsoDateInTimeZone(startMs, timeZone);
      if (!map[dateIso]) map[dateIso] = [];
      map[dateIso].push({
        id: ev.id,
        title: ev.title,
        startMs,
        endMs,
        isShared: sharedEvents.some((s) => s.id === ev.id),
      });
    }
    return map;
  }, [myEvents, sharedEvents, timeZone]);

  const importedByDate = useMemo(() => {
    const map: Record<string, PartnerShift[]> = {};
    for (const ps of myPartnerShifts) {
      const startMs = parseUtcOrLocalTimestamp(ps.startAt, timeZone);
      const endMs = parseUtcOrLocalTimestamp(ps.endAt, timeZone);
      if (Number.isNaN(startMs)) continue;
      const startIso = getIsoDateInTimeZone(startMs, timeZone);
      const endIso = !Number.isNaN(endMs) ? getIsoDateInTimeZone(endMs, timeZone) : startIso;
      if (!map[startIso]) map[startIso] = [];
      map[startIso].push(ps);
      // For multi-day trips, also tag intermediate days so calendar reflects away days
      if (ps.isAwayFromHome || ps.kind === 'trip') {
        let cursorMs = startMs + 24 * 60 * 60_000;
        let safety = 0;
        while (!Number.isNaN(endMs) && cursorMs <= endMs && safety < 31) {
          const dIso = getIsoDateInTimeZone(cursorMs, timeZone);
          if (dIso !== startIso) {
            if (!map[dIso]) map[dIso] = [];
            if (!map[dIso].some((x) => x.id === ps.id)) map[dIso].push(ps);
          }
          if (dIso >= endIso) break;
          cursorMs += 24 * 60 * 60_000;
          safety++;
        }
      }
    }
    return map;
  }, [myPartnerShifts, timeZone]);

  useEffect(() => {
    if (!initialSelectedDate) return;
    const key = initialSelectedDate.slice(0, 7);
    const idx = monthOptions.findIndex((m) => m.key === key);
    if (idx >= 0) setMonthIdx(idx);
    setSelectedDate(initialSelectedDate);
    onClearInitialSelectedDate();
  }, [initialSelectedDate, monthOptions, onClearInitialSelectedDate]);

  const activeMonth = monthOptions[monthIdx] ?? monthOptions[3];

  const calendarGrid = useMemo(() => {
    const { year, month } = activeMonth;
    const firstUtc = new Date(Date.UTC(year, month - 1, 1));
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const startWeekday = (firstUtc.getUTCDay() + 6) % 7;

    const leadingBlanks = Array.from({ length: startWeekday }, (_, i) => i);
    const days: ResolvedRotaDay[] = [];

    for (let d = 1; d <= daysInMonth; d++) {
      const iso = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      days.push(
        resolveRotaDay(iso, rotaConfig, typesMap, overridesMap, manualMap, rotaPatterns, timeZone)
      );
    }

    return { leadingBlanks, days };
  }, [activeMonth, rotaConfig, typesMap, overridesMap, manualMap, rotaPatterns, timeZone]);

  const [updatingWarningDay, setUpdatingWarningDay] = useState(false);

  const dismissedByDate = useMemo(() => {
    const map: Record<string, DismissedDayWarning> = {};
    for (const d of dismissedWarnings) {
      map[d.date] = d;
    }
    return map;
  }, [dismissedWarnings]);

  const monthCommitmentsByDate = useMemo(() => {
    const firstDate = calendarGrid.days[0]?.date;
    if (!firstDate) return {};
    return expandCommitmentsForRange({
      privateCommitments,
      sharedCommitments,
      startDateIso: firstDate,
      dayCount: calendarGrid.days.length,
      timeZone,
    });
  }, [calendarGrid.days, privateCommitments, sharedCommitments, timeZone]);

  const monthWarningsByDate = useMemo(() => {
    const firstDate = calendarGrid.days[0]?.date;
    if (!firstDate) return {};
    return detectScheduleWarningsForRange({
      startDateIso: firstDate,
      dayCount: calendarGrid.days.length,
      timeZone,
      rotaConfig,
      rotaPatterns,
      shiftTypes,
      dayOverrides,
      manualShifts,
      partnerShifts: myPartnerShifts,
      rosterCodes,
      overtimeLogs,
      leaveRequests,
      privateEvents,
      sharedEvents,
      partnerSharedEvents,
      privateCommitments,
      sharedCommitments,
      minRestHours,
    });
  }, [
    calendarGrid.days,
    timeZone,
    rotaConfig,
    rotaPatterns,
    shiftTypes,
    dayOverrides,
    manualShifts,
    myPartnerShifts,
    rosterCodes,
    overtimeLogs,
    leaveRequests,
    privateEvents,
    sharedEvents,
    partnerSharedEvents,
    privateCommitments,
    sharedCommitments,
    minRestHours,
  ]);

  const selectedDayWarnings = useMemo(() => {
    if (!selectedDate) return { active: [], dismissed: [] };
    return partitionDayWarnings(
      monthWarningsByDate[selectedDate] ?? [],
      dismissedByDate[selectedDate]
    );
  }, [selectedDate, monthWarningsByDate, dismissedByDate]);

  const handleDismissSelectedDayWarnings = async () => {
    if (!selectedDate || !isOnline || selectedDayWarnings.active.length === 0) return;
    setUpdatingWarningDay(true);
    try {
      const existing = dismissedByDate[selectedDate]?.dismissedKeys ?? [];
      const merged = Array.from(
        new Set([...existing, ...selectedDayWarnings.active.map((w) => w.key)])
      );
      await dismissWarningsForDay(uid, selectedDate, merged);
    } finally {
      setUpdatingWarningDay(false);
    }
  };

  const handleRestoreSelectedDayWarnings = async () => {
    if (!selectedDate || !isOnline) return;
    setUpdatingWarningDay(true);
    try {
      await restoreWarningsForDay(uid, selectedDate);
    } finally {
      setUpdatingWarningDay(false);
    }
  };

  const overtimeByDate = useMemo(() => {
    const map: Record<string, OvertimeLog[]> = {};
    for (const ot of overtimeLogs) {
      if (!ot.date) continue;
      if (!map[ot.date]) map[ot.date] = [];
      map[ot.date].push(ot);
    }
    return map;
  }, [overtimeLogs]);

  const monthClearable = useMemo(() => {
    const prefix = `${activeMonth.key}-`;
    const manualShiftIds = manualShifts
      .filter((m) => m.date.startsWith(prefix))
      .map((m) => m.id);
    const partnerShiftIds = myPartnerShifts
      .filter((ps) => {
        const s = parseUtcOrLocalTimestamp(ps.startAt, timeZone);
        if (Number.isNaN(s)) return false;
        return getIsoDateInTimeZone(s, timeZone).startsWith(prefix);
      })
      .map((ps) => ps.id);
    const overrideDates = dayOverrides
      .filter((ov) => ov.date.startsWith(prefix))
      .map((ov) => ov.date);
    const overtimeLogIds = overtimeLogs
      .filter((ot) => ot.date.startsWith(prefix))
      .map((ot) => ot.id);
    return {
      manualShiftIds,
      partnerShiftIds,
      overrideDates,
      overtimeLogIds,
      total:
        manualShiftIds.length +
        partnerShiftIds.length +
        overrideDates.length +
        overtimeLogIds.length,
    };
  }, [activeMonth.key, manualShifts, myPartnerShifts, dayOverrides, overtimeLogs, timeZone]);

  const monthStats = useMemo(() => {
    let shiftCount = 0;
    let offCount = 0;
    let paidMinutes = 0;
    let manualCount = 0;
    let clashDays = 0;
    let overtimeMinutes = 0;
    let overtimeCount = 0;
    let dstNote: string | null = null;

    for (const d of calendarGrid.days) {
      const dayOtLogs = overtimeByDate[d.date] ?? [];
      const dayImp = importedByDate[d.date] ?? [];
      if (d.shifts.length === 0 && dayImp.length === 0 && dayOtLogs.length === 0) {
        offCount++;
      } else {
        shiftCount += d.shifts.length;
        paidMinutes += d.paidMinutes;
      }
      for (const sh of d.shifts) {
        if (sh.isOvertime) {
          overtimeMinutes += sh.paidMinutes;
          overtimeCount += 1;
        }
      }
      for (const ot of dayOtLogs) {
        overtimeMinutes += ot.minutes;
        overtimeCount += 1;
      }
      manualCount += d.manualShiftCount;
      if (d.hasClashes) clashDays++;
      const calDst = getCalendarDateDstTransition(d.date, timeZone);
      if (calDst === 'spring_forward') {
        dstNote = `Clocks forward on ${Number(d.date.split('-')[2])} ${activeMonth.label.split(' ')[0]}`;
      } else if (calDst === 'autumn_fall_back') {
        dstNote = `Clocks back on ${Number(d.date.split('-')[2])} ${activeMonth.label.split(' ')[0]}`;
      }
    }
    return {
      shiftCount,
      offCount,
      paidMinutes,
      manualCount,
      clashDays,
      overtimeMinutes,
      overtimeCount,
      dstNote,
    };
  }, [calendarGrid.days, overtimeByDate, importedByDate, timeZone, activeMonth.label]);

  const selectedDay = useMemo(() => {
    if (!selectedDate) return null;
    return resolveRotaDay(
      selectedDate,
      rotaConfig,
      typesMap,
      overridesMap,
      manualMap,
      rotaPatterns,
      timeZone
    );
  }, [selectedDate, rotaConfig, typesMap, overridesMap, manualMap, rotaPatterns, timeZone]);

  const activePatternForSelectedDate = useMemo(() => {
    if (!selectedDate) return null;
    return resolveEffectivePatternForDate(selectedDate, rotaConfig, rotaPatterns);
  }, [selectedDate, rotaConfig, rotaPatterns]);

  const activePatternForMonth = useMemo(() => {
    const midIso = `${activeMonth.year}-${String(activeMonth.month).padStart(2, '0')}-15`;
    return resolveEffectivePatternForDate(midIso, rotaConfig, rotaPatterns);
  }, [activeMonth, rotaConfig, rotaPatterns]);

  useEffect(() => {
    if (!selectedDate) return;
    const firstWorking = workingTemplates[0];
    setEditingManualId(null);
    setMsTitle(firstWorking?.name || 'Shift');
    setMsCode(firstWorking?.code || 'SHF');
    setMsStartTime(firstWorking?.startTime || '09:00');
    setMsEndTime(firstWorking?.endTime || '17:00');
    setMsBreakMins(firstWorking?.unpaidBreakMinutes ?? 30);
    setMsColor(firstWorking?.color || 'sky');
    setMsError(null);

    // Smart default for Overtime adder: start right after the last shift on this day, or 09:00 if off
    const dayResolved = resolveRotaDay(
      selectedDate,
      rotaConfig,
      typesMap,
      overridesMap,
      manualMap,
      rotaPatterns,
      timeZone
    );
    const lastShiftEnd =
      dayResolved.shifts.length > 0
        ? dayResolved.shifts[dayResolved.shifts.length - 1].endTime
        : null;
    const defaultOtStart = lastShiftEnd && /^([01]\d|2[0-3]):[0-5]\d$/.test(lastShiftEnd)
      ? lastShiftEnd
      : '09:00';
    setOtStartTime(defaultOtStart);
    setOtEndTime(addMinutesToHHMM(defaultOtStart, lastShiftEnd ? 120 : 240));
    setOtLabel('Overtime');
    setOtCompensation('paid');
    setOtNote('');
    setOtError(null);

    const existingOv = overridesMap[selectedDate];
    setOvError(null);
    if (existingOv) {
      setOvType(existingOv.overrideType);
      setOvShiftTypeId(existingOv.shiftTypeId);
      setOvCustomLabel(existingOv.customLabel);
      setOvStartTime(existingOv.startTime || '08:00');
      setOvEndTime(existingOv.endTime || '16:00');
      setOvBreakMins(existingOv.unpaidBreakMinutes);
      setOvNote(existingOv.note);
      setOvLeaveStatus(existingOv.leaveStatus === 'requested' ? 'requested' : 'approved');
    } else {
      setOvType(hasAnyPattern ? 'swap' : 'annual_leave');
      setOvShiftTypeId(firstWorking?.id || '');
      setOvCustomLabel('');
      setOvStartTime(firstWorking?.startTime || '08:00');
      setOvEndTime(firstWorking?.endTime || '16:00');
      setOvBreakMins(firstWorking?.unpaidBreakMinutes ?? 30);
      setOvNote('');
      setOvLeaveStatus('approved');
    }
    setSheetTab('manual');
    setEditingImportedId(null);
    setImpEditError(null);
    setImpEditNotice(null);
    setEditingLeave(false);
    setLeaveEditError(null);
    setLeaveEditNotice(null);
  }, [
    selectedDate,
    overridesMap,
    workingTemplates,
    hasAnyPattern,
    rotaConfig,
    rotaPatterns,
    typesMap,
    manualMap,
    timeZone,
  ]);

  const startEditingManual = (ms: ManualShift) => {
    setEditingManualId(ms.id);
    setMsTitle(ms.title);
    setMsCode(ms.code);
    setMsStartTime(ms.startTime);
    setMsEndTime(ms.endTime);
    setMsBreakMins(ms.unpaidBreakMinutes);
    setMsColor(ms.color);
    setMsError(null);
    setSheetTab('manual');
  };

  const manualIntervalPreview = useMemo(() => {
    if (!selectedDate || !msStartTime || !msEndTime) return null;
    try {
      return computeShiftInterval(selectedDate, msStartTime, msEndTime, msBreakMins, timeZone);
    } catch {
      return null;
    }
  }, [selectedDate, msStartTime, msEndTime, msBreakMins, timeZone]);

  const manualCandidateClashes = useMemo(() => {
    if (!selectedDate || !msStartTime || !msEndTime) return [];
    return detectClashesForCandidateShift(
      {
        date: selectedDate,
        title: msTitle.trim() || 'Shift',
        code: msCode.trim() || 'SHF',
        startTime: msStartTime,
        endTime: msEndTime,
        unpaidBreakMinutes: msBreakMins,
        color: msColor,
      },
      rotaConfig,
      shiftTypes,
      dayOverrides,
      manualShifts,
      editingManualId ?? undefined,
      rotaPatterns
    );
  }, [
    selectedDate,
    msTitle,
    msCode,
    msStartTime,
    msEndTime,
    msBreakMins,
    msColor,
    rotaConfig,
    rotaPatterns,
    shiftTypes,
    dayOverrides,
    manualShifts,
    editingManualId,
  ]);

  const handleSaveManualShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDate || !isOnline) return;
    setSavingMs(true);
    setMsError(null);
    try {
      await saveManualShift(uid, {
        id: editingManualId ?? undefined,
        date: selectedDate,
        title: msTitle.trim() || 'Shift',
        code: msCode.trim() || msTitle.trim().slice(0, 3).toUpperCase() || 'SHF',
        startTime: msStartTime,
        endTime: msEndTime,
        unpaidBreakMinutes: msBreakMins,
        color: msColor,
      });
      setEditingManualId(null);
    } catch (err) {
      setMsError(formatUserFriendlyError(err, 'Unable to save shift.'));
    } finally {
      setSavingMs(false);
    }
  };

  const handleDeleteManualShift = async (shiftId: string) => {
    if (!isOnline) return;
    await deleteManualShift(uid, shiftId);
    if (editingManualId === shiftId) setEditingManualId(null);
  };

  const handleResetManualShiftColor = async (shiftId: string, targetColor: ShiftColor) => {
    if (!isOnline) return;
    setResettingColorId(shiftId);
    try {
      await updateMatchingManualShiftColors(uid, [shiftId], targetColor);
    } finally {
      setResettingColorId(null);
    }
  };

  const handleResetImportedShiftColor = async (shiftId: string, targetColor: ShiftColor) => {
    if (!isOnline) return;
    setResettingColorId(shiftId);
    try {
      await updateMatchingImportedShiftColors(uid, [shiftId], targetColor);
    } finally {
      setResettingColorId(null);
    }
  };

  const handleSelectOverrideShiftType = (id: string) => {
    setOvShiftTypeId(id);
    const st = typesMap[id];
    if (st) {
      setOvStartTime(st.isOff ? '' : st.startTime);
      setOvEndTime(st.isOff ? '' : st.endTime);
      setOvBreakMins(st.isOff ? 0 : st.unpaidBreakMinutes);
    }
  };

  const overrideIntervalPreview = useMemo(() => {
    if (!selectedDate || ovType === 'annual_leave' || ovType === 'sickness') return null;
    if (ovType === 'swap' && ovShiftTypeId && typesMap[ovShiftTypeId]?.isOff) return null;
    if (!ovStartTime || !ovEndTime) return null;
    try {
      return computeShiftInterval(selectedDate, ovStartTime, ovEndTime, ovBreakMins, timeZone);
    } catch {
      return null;
    }
  }, [selectedDate, ovType, ovShiftTypeId, typesMap, ovStartTime, ovEndTime, ovBreakMins, timeZone]);

  const myBuffers = useMemo(() => extractAvailabilityBuffers(myAvailability), [myAvailability]);
  const partnerBuffers = useMemo(
    () => extractAvailabilityBuffers(partnerAvailability),
    [partnerAvailability]
  );

  // Live in-memory swap or overtime-override impact preview on time together (saves NOTHING until user clicks Save)
  const swapTogetherImpact = useMemo(() => {
    if (
      !hasPartner ||
      !selectedDate ||
      sheetTab !== 'override' ||
      (ovType !== 'swap' && ovType !== 'overtime')
    ) {
      return null;
    }
    const isSwappedToOff = ovType === 'swap' && Boolean(ovShiftTypeId && typesMap[ovShiftTypeId]?.isOff);
    if (!isSwappedToOff && (!ovStartTime || !ovEndTime)) {
      return null;
    }
    const candidateOverride: DayOverride = {
      id: selectedDate,
      ownerId: uid,
      date: selectedDate,
      overrideType: ovType,
      shiftTypeId: ovShiftTypeId,
      customLabel: ovCustomLabel.trim(),
      startTime: isSwappedToOff ? '' : ovStartTime,
      endTime: isSwappedToOff ? '' : ovEndTime,
      unpaidBreakMinutes: isSwappedToOff ? 0 : ovBreakMins,
      note: ovNote.trim(),
    };
    return computeSwapTogetherImpact({
      nowMs: Date.now(),
      homeTimeZone: timeZone,
      mySchedule: {
        rotaConfig,
        rotaPatterns,
        shiftTypes,
        rosterCodes,
        dayOverrides,
        manualShifts,
        partnerShifts: myPartnerShifts,
        overtimeLogs,
        events: myEvents,
        buffers: myBuffers,
        homeTimeZone: timeZone,
      },
      partnerSchedule: {
        rotaConfig: partnerRotaConfig,
        rotaPatterns: partnerRotaPatterns,
        shiftTypes: partnerShiftTypes,
        manualShifts: partnerManualShifts,
        partnerShifts,
        events: partnerSharedEvents,
        buffers: partnerBuffers,
        homeTimeZone: partnerAvailability?.homeTimeZone || partnerRotaConfig?.timeZone || timeZone,
      },
      changes: [{ date: selectedDate, override: candidateOverride }],
    });
  }, [
    hasPartner,
    selectedDate,
    sheetTab,
    ovType,
    ovShiftTypeId,
    typesMap,
    ovStartTime,
    ovEndTime,
    ovBreakMins,
    ovCustomLabel,
    ovNote,
    uid,
    timeZone,
    rotaConfig,
    rotaPatterns,
    shiftTypes,
    rosterCodes,
    dayOverrides,
    manualShifts,
    myPartnerShifts,
    overtimeLogs,
    myEvents,
    myBuffers,
    partnerRotaConfig,
    partnerRotaPatterns,
    partnerShiftTypes,
    partnerManualShifts,
    partnerShifts,
    partnerSharedEvents,
    partnerBuffers,
    partnerAvailability?.homeTimeZone,
  ]);

  // Live interval + free-time & partner impact preview for the Day-Sheet Overtime Adder
  const overtimeIntervalPreview = useMemo(() => {
    if (!selectedDate || !otStartTime || !otEndTime) return null;
    try {
      return computeShiftInterval(selectedDate, otStartTime, otEndTime, 0, timeZone);
    } catch {
      return null;
    }
  }, [selectedDate, otStartTime, otEndTime, timeZone]);

  const overtimeImpact = useMemo(() => {
    if (!selectedDate || sheetTab !== 'overtime' || !overtimeIntervalPreview) return null;
    if (overtimeIntervalPreview.paidMinutes <= 0) return null;
    const candidateOvertime: OvertimeLog = {
      id: '__preview_ot__',
      ownerId: uid,
      date: selectedDate,
      label: otLabel.trim() || 'Overtime',
      startTime: otStartTime,
      endTime: otEndTime,
      minutes: overtimeIntervalPreview.paidMinutes,
      multiplier: 1.5,
      compensation: otCompensation,
      note: otNote.trim(),
    };
    return computeOvertimeImpact({
      nowMs: Date.now(),
      homeTimeZone: timeZone,
      mySchedule: {
        rotaConfig,
        rotaPatterns,
        shiftTypes,
        rosterCodes,
        dayOverrides,
        manualShifts,
        partnerShifts: myPartnerShifts,
        overtimeLogs,
        events: myEvents,
        buffers: myBuffers,
        homeTimeZone: timeZone,
      },
      partnerSchedule: hasPartner
        ? {
            rotaConfig: partnerRotaConfig,
            rotaPatterns: partnerRotaPatterns,
            shiftTypes: partnerShiftTypes,
            manualShifts: partnerManualShifts,
            partnerShifts,
            events: partnerSharedEvents,
            buffers: partnerBuffers,
            homeTimeZone:
              partnerAvailability?.homeTimeZone || partnerRotaConfig?.timeZone || timeZone,
          }
        : null,
      candidateOvertime,
    });
  }, [
    selectedDate,
    sheetTab,
    overtimeIntervalPreview,
    uid,
    otLabel,
    otStartTime,
    otEndTime,
    otCompensation,
    otNote,
    timeZone,
    rotaConfig,
    rotaPatterns,
    shiftTypes,
    rosterCodes,
    dayOverrides,
    manualShifts,
    myPartnerShifts,
    overtimeLogs,
    myEvents,
    myBuffers,
    hasPartner,
    partnerRotaConfig,
    partnerRotaPatterns,
    partnerShiftTypes,
    partnerManualShifts,
    partnerShifts,
    partnerSharedEvents,
    partnerBuffers,
    partnerAvailability?.homeTimeZone,
  ]);

  // Recalculated waking free time & partly-used status for the currently open Day Sheet
  const selectedDayFreeSummary = useMemo(() => {
    if (!selectedDate || !selectedDay) return null;
    const dayStart = resolveWallClockToUtcMs(selectedDate, '07:00', timeZone, true);
    const dayEnd = resolveWallClockToUtcMs(selectedDate, '23:00', timeZone, true);
    const totalWakingMins = Math.max(0, Math.round((dayEnd - dayStart) / 60_000));
    const myBusy = mergeSimpleIntervals(
      collectPersonBusyIntervals(
        {
          rotaConfig,
          rotaPatterns,
          shiftTypes,
          rosterCodes,
          dayOverrides,
          manualShifts,
          partnerShifts: myPartnerShifts,
          overtimeLogs,
          events: myEvents,
          buffers: myBuffers,
          homeTimeZone: timeZone,
        },
        selectedDate,
        1
      )
    );
    let busyMins = 0;
    for (const b of myBusy) {
      const s = Math.max(dayStart, b.start);
      const e = Math.min(dayEnd, b.end);
      if (e > s) busyMins += Math.round((e - s) / 60_000);
    }
    const freeMinutes = Math.max(0, totalWakingMins - busyMins);
    const dayImportedCount = (importedByDate[selectedDate] ?? []).length;
    const dayOtCount = (overtimeByDate[selectedDate] ?? []).length;
    const dayEvCount = (eventsByDate[selectedDate] ?? []).length;
    const hasActivity =
      selectedDay.shifts.length > 0 || dayImportedCount > 0 || dayOtCount > 0 || dayEvCount > 0;
    const baseKind = selectedDay.baseDayOffKind ?? (selectedDay.isLeave ? 'leave' : selectedDay.isOff ? 'rest' : 'none');
    const isPartlyUsed = baseKind !== 'none' && hasActivity;
    return { freeMinutes, totalWakingMins, isPartlyUsed, baseKind };
  }, [
    selectedDate,
    selectedDay,
    timeZone,
    rotaConfig,
    rotaPatterns,
    shiftTypes,
    rosterCodes,
    dayOverrides,
    manualShifts,
    myPartnerShifts,
    overtimeLogs,
    myEvents,
    myBuffers,
    importedByDate,
    overtimeByDate,
    eventsByDate,
  ]);

  const handleSaveOvertime = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDate || !isOnline || !overtimeIntervalPreview) return;
    if (overtimeIntervalPreview.paidMinutes <= 0) {
      setOtError('End time must be after start time.');
      return;
    }
    setSavingOt(true);
    setOtError(null);
    try {
      await saveOvertimeLog(uid, {
        date: selectedDate,
        label: otLabel.trim() || 'Overtime',
        startTime: otStartTime,
        endTime: otEndTime,
        minutes: overtimeIntervalPreview.paidMinutes,
        multiplier: 1.5,
        compensation: otCompensation,
        note: otNote.trim(),
      });
      setOtNote('');
    } catch (err) {
      setOtError(err instanceof Error ? err.message : 'Unable to save overtime.');
    } finally {
      setSavingOt(false);
    }
  };

  const handleDeleteOvertime = async (logId: string) => {
    if (!isOnline) return;
    await deleteOvertimeLog(uid, logId);
  };

  const handleOpenClearMonth = () => {
    setClearIncludeManual(monthClearable.manualShiftIds.length > 0);
    setClearIncludeImported(monthClearable.partnerShiftIds.length > 0);
    setClearIncludeOverrides(monthClearable.overrideDates.length > 0);
    setClearIncludeOvertime(monthClearable.overtimeLogIds.length > 0);
    setClearMonthError(null);
    setShowClearMonthModal(true);
  };

  const handleConfirmClearMonth = async () => {
    if (!isOnline) return;
    const manualShiftIds = clearIncludeManual ? monthClearable.manualShiftIds : [];
    const partnerShiftIds = clearIncludeImported ? monthClearable.partnerShiftIds : [];
    const overrideDates = clearIncludeOverrides ? monthClearable.overrideDates : [];
    const overtimeLogIds = clearIncludeOvertime ? monthClearable.overtimeLogIds : [];
    const total =
      manualShiftIds.length +
      partnerShiftIds.length +
      overrideDates.length +
      overtimeLogIds.length;
    if (total === 0) {
      setClearMonthError('Select at least one item type to clear.');
      return;
    }
    setClearingMonth(true);
    setClearMonthError(null);
    try {
      const removed = await clearCalendarMonth(uid, {
        manualShiftIds,
        partnerShiftIds,
        overrideDates,
        overtimeLogIds,
      });
      setShowClearMonthModal(false);
      setSelectedDate(null);
      setClearMonthNotice(
        `Cleared ${removed} ${removed === 1 ? 'entry' : 'entries'} from ${activeMonth.label}.`
      );
    } catch (err) {
      setClearMonthError(err instanceof Error ? err.message : 'Unable to clear month.');
    } finally {
      setClearingMonth(false);
    }
  };

  const handleSaveOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDate || !isOnline) return;
    setSavingOv(true);
    setOvError(null);
    try {
      const isSwappedToOff = ovType === 'swap' && ovShiftTypeId && typesMap[ovShiftTypeId]?.isOff;
      const knownLeaveHours =
        ovType === 'annual_leave'
          ? resolveKnownLeaveDayHours({
              allowanceConfig: leaveAllowance,
              shiftTypes,
              rotaConfig,
              rotaPatterns,
            }).hours
          : null;
      await saveDayOverride(uid, {
        date: selectedDate,
        overrideType: ovType,
        shiftTypeId: ovType === 'swap' || ovType === 'overtime' ? ovShiftTypeId : '',
        customLabel: ovCustomLabel.trim(),
        startTime:
          ovType === 'annual_leave' || ovType === 'sickness' || isSwappedToOff ? '' : ovStartTime,
        endTime:
          ovType === 'annual_leave' || ovType === 'sickness' || isSwappedToOff ? '' : ovEndTime,
        unpaidBreakMinutes:
          ovType === 'annual_leave' || ovType === 'sickness' || isSwappedToOff ? 0 : ovBreakMins,
        note: ovNote.trim(),
        ...(ovType === 'annual_leave'
          ? {
              leaveStatus: ovLeaveStatus,
              ...(knownLeaveHours ? { leaveHours: knownLeaveHours } : {}),
            }
          : {}),
      });
      setSelectedDate(null);
    } catch (err) {
      setOvError(err instanceof Error ? err.message : 'Unable to save override.');
    } finally {
      setSavingOv(false);
    }
  };

  const handleRevertOverride = async () => {
    if (!selectedDate || !isOnline) return;
    setSavingOv(true);
    setOvError(null);
    try {
      await deleteDayOverride(uid, selectedDate);
    } catch (err) {
      setOvError(err instanceof Error ? err.message : 'Unable to revert override.');
    } finally {
      setSavingOv(false);
    }
  };

  const findMatchingImportedShifts = (target: PartnerShift): PartnerShift[] => {
    const normCode = (target.code || '').trim().toUpperCase();
    const normTitle = target.title.trim().toLowerCase();
    return myPartnerShifts.filter((ps) => {
      if (ps.id === target.id) return true;
      const psCode = (ps.code || '').trim().toUpperCase();
      if (normCode && psCode && psCode === normCode) return true;
      if (!normCode && !psCode && ps.title.trim().toLowerCase() === normTitle) return true;
      if (ps.title.trim().toLowerCase() === normTitle) return true;
      return false;
    });
  };

  const startEditImportedShift = (ps: PartnerShift) => {
    const resolved = resolveUnifiedShiftColor({
      storedColor: ps.color,
      code: ps.code,
      title: ps.title,
      shiftCategory: ps.shiftCategory,
      isAwayFromHome: ps.isAwayFromHome,
      shiftTypes,
      rosterCodes,
    });
    const matches = findMatchingImportedShifts(ps);
    setEditingImportedId(ps.id);
    setImpEditTitle(ps.title);
    setImpEditCode(ps.code || '');
    setImpEditColor(resolved.color);
    setImpEditScope(matches.length > 1 ? 'batch' : 'single');
    setImpEditError(null);
    setImpEditNotice(null);
  };

  const handleSaveImportedShiftEdit = async (ps: PartnerShift) => {
    if (!isOnline) return;
    const cleanTitle = impEditTitle.trim();
    const cleanCode = impEditCode.trim().toUpperCase().replace(/[^A-Z0-9_/+\-. ]/g, '').slice(0, 24);
    if (!cleanTitle) {
      setImpEditError('Enter a displayed name.');
      return;
    }
    setSavingImpEdit(true);
    setImpEditError(null);
    setImpEditNotice(null);
    try {
      const matches = findMatchingImportedShifts(ps);
      const targetIds = impEditScope === 'batch' ? matches.map((m) => m.id) : [ps.id];
      const count = await updateImportedShiftsBatch(uid, targetIds, {
        title: cleanTitle,
        code: cleanCode,
        color: impEditColor,
      });

      if (impEditScope === 'batch') {
        const origCode = (ps.code || '').trim().toUpperCase();
        const origTitle = ps.title.trim().toLowerCase();
        const matchedRc = rosterCodes.find(
          (rc) =>
            (origCode && rc.code.trim().toUpperCase() === origCode) ||
            rc.label.trim().toLowerCase() === origTitle
        );
        const codeToSave = cleanCode || matchedRc?.code || origCode;
        if (codeToSave) {
          const sMs = parseUtcOrLocalTimestamp(ps.startAt, timeZone);
          const eMs = parseUtcOrLocalTimestamp(ps.endAt, timeZone);
          const fallbackStart = !Number.isNaN(sMs) ? formatUtcInHomeTimeHHMM(sMs, timeZone) : '';
          const fallbackEnd = !Number.isNaN(eMs) ? formatUtcInHomeTimeHHMM(eMs, timeZone) : '';
          await saveRosterCode(uid, {
            id: matchedRc?.id,
            code: codeToSave,
            label: cleanTitle,
            isOff: ps.shiftCategory === 'off',
            isAwayFromHome: Boolean(ps.isAwayFromHome),
            startTime: matchedRc?.startTime || fallbackStart,
            endTime: matchedRc?.endTime || fallbackEnd,
            shiftCategory: ps.shiftCategory,
            color: impEditColor,
            isAnnualLeave: false,
          });
        }
      }

      setEditingImportedId(null);
      setImpEditNotice(
        count > 1
          ? `Updated ${count} matching shifts to ${cleanTitle}.`
          : `Updated shift to ${cleanTitle}.`
      );
    } catch (err) {
      setImpEditError(formatUserFriendlyError(err, 'Could not update shift.'));
    } finally {
      setSavingImpEdit(false);
    }
  };

  const findMatchingAnnualLeaveDates = (currentLabel: string): string[] => {
    const normTarget = (currentLabel || 'Annual Leave').trim().toLowerCase();
    return dayOverrides
      .filter((ov) => {
        if (ov.overrideType !== 'annual_leave') return false;
        const ovLabel = (ov.customLabel || 'Annual Leave').trim().toLowerCase();
        return ovLabel === normTarget;
      })
      .map((ov) => ov.date);
  };

  const findMatchingAnnualLeaveCode = (currentLabel: string): RosterCode | undefined => {
    const normTarget = (currentLabel || 'Annual Leave').trim().toUpperCase();
    return (
      rosterCodes.find(
        (rc) =>
          rc.label.trim().toUpperCase() === normTarget || rc.code.trim().toUpperCase() === normTarget
      ) ||
      rosterCodes.find((rc) => rc.isAnnualLeave) ||
      rosterCodes.find((rc) => rc.code.trim().toUpperCase() === 'AL')
    );
  };

  const startEditAnnualLeave = () => {
    if (!selectedDay || !selectedDate) return;
    const currentLabel = selectedDay.label || 'Annual Leave';
    const matchedRc = findMatchingAnnualLeaveCode(currentLabel);
    const matchingDates = findMatchingAnnualLeaveDates(currentLabel);
    setLeaveEditLabel(currentLabel);
    setLeaveEditCode(matchedRc?.code || 'AL');
    setLeaveEditColor(resolveAnnualLeaveColor(rosterCodes, shiftTypes, currentLabel));
    setLeaveEditScope(matchingDates.length > 1 ? 'batch' : 'single');
    setLeaveEditError(null);
    setLeaveEditNotice(null);
    setEditingLeave(true);
  };

  const handleSaveAnnualLeaveEdit = async () => {
    if (!selectedDate || !selectedDay || !isOnline) return;
    const cleanLabel = leaveEditLabel.trim();
    const cleanCode =
      leaveEditCode.trim().toUpperCase().replace(/[^A-Z0-9_/+\-. ]/g, '').slice(0, 24) || 'AL';
    if (!cleanLabel) {
      setLeaveEditError('Enter a displayed name (e.g. Annual Leave or Holiday).');
      return;
    }
    setSavingLeaveEdit(true);
    setLeaveEditError(null);
    setLeaveEditNotice(null);
    try {
      const currentLabel = selectedDay.label || 'Annual Leave';
      const matchedRc = findMatchingAnnualLeaveCode(currentLabel);
      const matchingDates = findMatchingAnnualLeaveDates(currentLabel);
      const targetDates =
        leaveEditScope === 'batch' && matchingDates.length > 0 ? matchingDates : [selectedDate];
      const count = await updateAnnualLeaveOverridesBatch(uid, targetDates, cleanLabel);

      await saveRosterCode(uid, {
        id: matchedRc?.id,
        code: cleanCode,
        label: leaveEditScope === 'batch' ? cleanLabel : matchedRc?.label || cleanLabel,
        isOff: true,
        isAnnualLeave: true,
        isAwayFromHome: false,
        startTime: '',
        endTime: '',
        shiftCategory: 'off',
        color: leaveEditColor,
      });

      setOvCustomLabel(cleanLabel);
      setEditingLeave(false);
      setLeaveEditNotice(
        count > 1
          ? `Updated ${count} Annual Leave days to "${cleanLabel}" (${cleanCode}, ${getShiftColorStyle(leaveEditColor).label}).`
          : `Updated this day to "${cleanLabel}" (${getShiftColorStyle(leaveEditColor).label}).`
      );
    } catch (err) {
      setLeaveEditError(formatUserFriendlyError(err, 'Could not update Annual Leave.'));
    } finally {
      setSavingLeaveEdit(false);
    }
  };

  const selectedDayManualDocs = selectedDate ? manualMap[selectedDate] ?? [] : [];
  const selectedDayOvertimeDocs = selectedDate ? overtimeByDate[selectedDate] ?? [] : [];

  return (
    <div className="space-y-5">
      {/* Header + Month Controls + Add Shifts */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {activePatternForMonth ? `${activePatternForMonth.patternName} · ` : 'Flexible schedule · '}
            {timeZone}
          </p>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-slate-50 mt-0.5">
            {activeMonth.label}
          </h1>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            disabled={!isOnline}
            onClick={() => onOpenQuickAdd()}
            className="min-h-[44px] px-4 rounded-2xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
          >
            <CalendarPlus className="w-4 h-4" />
            <span>Add shifts</span>
          </button>

          {onOpenRosterImport && (
            <button
              type="button"
              disabled={!isOnline}
              onClick={() => onOpenRosterImport('screenshot')}
              className="min-h-[44px] px-3.5 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#111726] text-slate-800 dark:text-slate-100 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 hover:bg-slate-100 dark:hover:bg-white/[0.05] cursor-pointer disabled:opacity-40"
            >
              <Upload className="w-4 h-4 text-teal-600 dark:text-teal-400" />
              <span>Import roster</span>
            </button>
          )}

          <button
            type="button"
            disabled={monthIdx <= 0}
            onClick={() => setMonthIdx((i) => Math.max(0, i - 1))}
            aria-label="Previous month"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#111726] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.05] cursor-pointer disabled:opacity-35"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <select
            aria-label="Select month (up to 18 months ahead)"
            value={monthIdx}
            onChange={(e) => setMonthIdx(Number(e.target.value))}
            className="min-h-[44px] rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#111726] px-3 text-sm font-semibold text-slate-900 dark:text-slate-100 cursor-pointer"
          >
            {monthOptions.map((opt, idx) => (
              <option key={opt.key} value={idx}>
                {opt.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={monthIdx >= monthOptions.length - 1}
            onClick={() => setMonthIdx((i) => Math.min(monthOptions.length - 1, i + 1))}
            aria-label="Next month"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#111726] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.05] cursor-pointer disabled:opacity-35"
          >
            <ChevronRight className="w-4 h-4" />
          </button>

          {monthIdx !== 3 && (
            <button
              type="button"
              onClick={() => setMonthIdx(3)}
              className="min-h-[44px] px-3.5 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#111726] text-xs font-semibold text-amber-600 dark:text-amber-400 hover:bg-amber-500/10 cursor-pointer"
            >
              Today
            </button>
          )}

          {monthClearable.total > 0 && (
            <button
              type="button"
              disabled={!isOnline}
              onClick={handleOpenClearMonth}
              className="min-h-[44px] px-3.5 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#111726] text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-rose-600 dark:hover:text-rose-400 hover:border-rose-500/35 hover:bg-rose-500/[0.06] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear month</span>
            </button>
          )}
        </div>
      </div>

      {clearMonthNotice && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-2xl border border-teal-500/30 bg-teal-500/10 px-4 py-2.5 text-xs sm:text-sm text-teal-800 dark:text-teal-200"
        >
          <span>{clearMonthNotice}</span>
          <button
            type="button"
            onClick={() => setClearMonthNotice(null)}
            className="text-xs font-semibold opacity-75 hover:opacity-100 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Monthly Summary Readout + Overtime Counter */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs sm:text-sm text-slate-600 dark:text-slate-300 px-0.5">
        <span className="font-mono-tabular font-bold text-slate-900 dark:text-slate-50">
          {monthStats.shiftCount} {monthStats.shiftCount === 1 ? 'shift' : 'shifts'}
        </span>
        <span className="text-slate-300 dark:text-slate-700">·</span>
        <span className="font-mono-tabular font-bold text-slate-900 dark:text-slate-50">
          {formatMinutesAsHours(monthStats.paidMinutes)} paid
        </span>
        <span className="text-slate-300 dark:text-slate-700">·</span>
        <button
          type="button"
          onClick={() => {
            const target = todayIso.startsWith(`${activeMonth.key}-`)
              ? todayIso
              : `${activeMonth.key}-01`;
            setSelectedDate(target);
            window.setTimeout(() => setSheetTab('overtime'), 0);
          }}
          className={`font-mono-tabular inline-flex items-center gap-1 hover:underline cursor-pointer ${
            monthStats.overtimeMinutes > 0
              ? 'font-bold text-violet-700 dark:text-violet-300'
              : 'font-medium text-slate-500 dark:text-slate-400'
          }`}
          title="Tap to add overtime hours"
        >
          <span>
            {monthStats.overtimeMinutes > 0
              ? `+${formatMinutesAsHours(monthStats.overtimeMinutes)} overtime`
              : '0h overtime'}
          </span>
        </button>
        <span className="text-slate-300 dark:text-slate-700">·</span>
        <span className="font-mono-tabular">{monthStats.offCount} days off</span>
        {monthStats.manualCount > 0 && (
          <>
            <span className="text-slate-300 dark:text-slate-700">·</span>
            <span className="font-medium text-amber-600 dark:text-amber-400">
              {monthStats.manualCount} added manually
            </span>
          </>
        )}
        {monthStats.clashDays > 0 && (
          <>
            <span className="text-slate-300 dark:text-slate-700">·</span>
            <span className="font-bold text-rose-600 dark:text-rose-400 inline-flex items-center gap-1">
              <AlertTriangle className="w-3.5 h-3.5" />
              {monthStats.clashDays}{' '}
              {monthStats.clashDays === 1 ? 'day with clash' : 'days with clashes'}
            </span>
          </>
        )}
        {monthStats.dstNote && (
          <>
            <span className="text-slate-300 dark:text-slate-700">·</span>
            <span className="font-medium text-slate-600 dark:text-slate-300">
              {monthStats.dstNote}
            </span>
          </>
        )}
      </div>

      {/* Month Calendar Grid */}
      <section className="rounded-3xl border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-[#111726] p-2.5 sm:p-5 space-y-2">
        <div className="grid grid-cols-7 gap-1 sm:gap-2">
          {WEEKDAYS_MON_FIRST.map((wd) => (
            <div
              key={wd}
              className="text-center text-[11px] font-semibold text-slate-500 dark:text-slate-400 py-1"
            >
              {wd}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-7 gap-1 sm:gap-2">
          {calendarGrid.leadingBlanks.map((b) => (
            <div key={`blank-${b}`} className="min-h-[72px] sm:min-h-[96px]" />
          ))}

          {calendarGrid.days.map((day) => {
            const isToday = day.date === todayIso;
            const dayNum = Number(day.date.split('-')[2]);
            const calDst = getCalendarDateDstTransition(day.date, timeZone);
            const dayImported = importedByDate[day.date] ?? [];
            const dayOvertime = overtimeByDate[day.date] ?? [];
            const dayEvents = eventsByDate[day.date] ?? [];
            const dayCommitments = monthCommitmentsByDate[day.date] ?? [];
            const dayWarningPartition = partitionDayWarnings(
              monthWarningsByDate[day.date] ?? [],
              dismissedByDate[day.date]
            );
            const activeDayWarnings = dayWarningPartition.active;
            const hasHighWarning = activeDayWarnings.some((w) => w.severity === 'high');
            const hasActiveWarning = activeDayWarnings.length > 0;
            const dayOverride = overridesMap[day.date];
            const isRequestedLeave =
              day.overrideType === 'annual_leave' && dayOverride?.leaveStatus === 'requested';
            const dayOtMinutes = dayOvertime.reduce((sum, ot) => sum + ot.minutes, 0);
            const totalItems = day.shifts.length + dayImported.length;
            const hasMulti = totalItems > 1;
            const baseOffKind =
              day.baseDayOffKind ?? (day.isLeave ? 'leave' : day.isOff ? 'rest' : 'none');
            const isPartlyUsed =
              baseOffKind !== 'none' &&
              (day.shifts.length > 0 ||
                dayImported.length > 0 ||
                dayOvertime.length > 0 ||
                dayEvents.length > 0 ||
                dayCommitments.length > 0);
            const primaryShiftColor: ShiftColor =
              day.shifts.length > 0
                ? resolveUnifiedShiftColor({
                    storedColor: day.shifts[0].color,
                    code: day.shifts[0].code,
                    label: day.shifts[0].label,
                    shiftTypes,
                    rosterCodes,
                  }).color
                : day.isLeave && !day.isSickness
                  ? resolveAnnualLeaveColor(rosterCodes, shiftTypes, day.label)
                  : dayImported.length > 0 && !day.isLeave
                    ? resolveUnifiedShiftColor({
                        storedColor: dayImported[0].color,
                        code: dayImported[0].code,
                        title: dayImported[0].title,
                        shiftCategory: dayImported[0].shiftCategory,
                        isAwayFromHome: dayImported[0].isAwayFromHome,
                        shiftTypes,
                        rosterCodes,
                      }).color
                    : day.color;
            const style = getShiftColorStyle(primaryShiftColor);
            const cellSurfaceClasses = isRequestedLeave
              ? 'bg-amber-500/[0.08] dark:bg-amber-500/[0.11] border-dashed border-amber-500/60 dark:border-amber-400/55'
              : `${style.cellBg} ${style.cellBorder}`;

            return (
              <button
                key={day.date}
                type="button"
                onClick={() => setSelectedDate(day.date)}
                className={`min-h-[74px] sm:min-h-[96px] p-1.5 sm:p-2 rounded-2xl border text-left flex flex-col justify-between transition-all hover:scale-[1.01] cursor-pointer overflow-hidden ${cellSurfaceClasses} ${
                  hasHighWarning
                    ? 'ring-2 ring-rose-500 dark:ring-rose-400'
                    : hasActiveWarning
                      ? 'ring-2 ring-amber-500/80 dark:ring-amber-400/80'
                      : isToday
                        ? 'ring-2 ring-amber-500 dark:ring-amber-400 ring-offset-1 ring-offset-white dark:ring-offset-[#111726]'
                        : ''
                }`}
              >
                <div className="flex items-start justify-between gap-0.5 w-full">
                  <span
                    className={`text-xs sm:text-sm font-bold font-mono-tabular leading-none ${
                      isToday
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    {dayNum}
                  </span>
                  <div className="flex items-center gap-0.5">
                    {hasActiveWarning && (
                      <span title={activeDayWarnings.map((w) => w.title).join(' · ')}>
                        <AlertTriangle
                          aria-label={
                            activeDayWarnings.length === 1
                              ? activeDayWarnings[0].title
                              : `${activeDayWarnings.length} warnings`
                          }
                          className={`w-3 h-3 sm:w-3.5 sm:h-3.5 ${
                            hasHighWarning
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-amber-600 dark:text-amber-400'
                          }`}
                        />
                      </span>
                    )}
                    {!hasActiveWarning &&
                      (day.isOverridden ||
                        day.manualShiftCount > 0 ||
                        dayImported.length > 0 ||
                        dayOvertime.length > 0 ||
                        dayEvents.length > 0 ||
                        dayCommitments.length > 0) && (
                        <span
                          title={
                            isPartlyUsed
                              ? `${baseOffKind === 'leave' ? 'Annual leave' : 'Rest day'} · Partly used`
                              : dayOvertime.length > 0
                                ? `+${formatMinutesAsHours(dayOtMinutes)} overtime`
                                : dayImported.length > 0
                                  ? `${dayImported.length} imported duty/trip`
                                  : day.manualShiftCount > 0
                                    ? `${day.manualShiftCount} manual shift(s)`
                                    : dayCommitments.length > 0
                                      ? `${dayCommitments.length} repeating commitment(s)`
                                      : dayEvents.length > 0
                                        ? `${dayEvents.length} plan/event`
                                        : isRequestedLeave
                                          ? 'Annual leave (Requested)'
                                          : `Overridden: ${day.overrideType}`
                          }
                          className={`w-1.5 h-1.5 rounded-full ${
                            dayOvertime.length > 0
                              ? 'bg-violet-500 dark:bg-violet-400'
                              : dayImported.length > 0
                                ? style.dot
                                : isPartlyUsed
                                  ? 'bg-amber-500 dark:bg-amber-400'
                                  : dayCommitments.length > 0
                                    ? 'bg-sky-500 dark:bg-sky-400'
                                    : dayEvents.length > 0
                                      ? 'bg-teal-500 dark:bg-teal-400'
                                      : 'bg-amber-500 dark:bg-amber-400'
                          }`}
                        />
                      )}
                    {(day.dstDeltaMinutes !== 0 || calDst !== 'none') && (
                      <span
                        title="Clock change (DST)"
                        className="text-[9px] font-bold font-mono-tabular text-amber-700 dark:text-amber-300 leading-none"
                      >
                        DST
                      </span>
                    )}
                  </div>
                </div>

                {/* Shift colour + explicit text label on every day */}
                <div className="space-y-0.5 w-full min-w-0">
                  {hasMulti ? (
                    <>
                      {day.shifts.slice(0, 2).map((sh) => {
                        const sStyle = getShiftColorStyle(
                          resolveUnifiedShiftColor({
                            storedColor: sh.color,
                            code: sh.code,
                            label: sh.label,
                            shiftTypes,
                            rosterCodes,
                          }).color
                        );
                        return (
                          <div key={sh.id} className="flex items-center gap-1 min-w-0">
                            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${sStyle.dot}`} />
                            <span
                              className={`text-[10px] sm:text-[11px] font-bold truncate leading-tight ${sStyle.codeText}`}
                            >
                              {sh.label}
                            </span>
                          </div>
                        );
                      })}
                      {day.shifts.length < 2 &&
                        dayImported.slice(0, 2 - day.shifts.length).map((ps) => {
                          const pStyle = getShiftColorStyle(
                            resolveUnifiedShiftColor({
                              storedColor: ps.color,
                              code: ps.code,
                              title: ps.title,
                              shiftCategory: ps.shiftCategory,
                              isAwayFromHome: ps.isAwayFromHome,
                              shiftTypes,
                              rosterCodes,
                            }).color
                          );
                          return (
                            <div key={ps.id} className="flex items-center gap-1 min-w-0">
                              <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${pStyle.dot}`} />
                              <span
                                className={`text-[10px] sm:text-[11px] font-bold truncate leading-tight ${pStyle.codeText}`}
                              >
                                {ps.title}
                              </span>
                            </div>
                          );
                        })}
                      {totalItems > 2 && (
                        <p className="text-[9px] font-bold font-mono-tabular text-slate-500 dark:text-slate-400 leading-none">
                          +{totalItems - 2} more
                        </p>
                      )}
                    </>
                  ) : day.shifts.length === 1 ? (
                    <>
                      <div className="flex items-center gap-1 min-w-0">
                        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${style.dot}`} />
                        <span
                          className={`text-[10px] sm:text-xs font-bold truncate leading-tight ${style.codeText}`}
                        >
                          {day.shifts[0].label}
                        </span>
                      </div>
                      <p className="hidden sm:block text-[10px] font-mono-tabular text-slate-600 dark:text-slate-300 truncate pl-2.5">
                        {day.shifts[0].startTime}–{day.shifts[0].endTime}
                      </p>
                    </>
                  ) : dayImported.length === 1 && !day.isLeave ? (
                    <>
                      {(() => {
                        const pStyle = getShiftColorStyle(
                          resolveUnifiedShiftColor({
                            storedColor: dayImported[0].color,
                            code: dayImported[0].code,
                            title: dayImported[0].title,
                            shiftCategory: dayImported[0].shiftCategory,
                            isAwayFromHome: dayImported[0].isAwayFromHome,
                            shiftTypes,
                            rosterCodes,
                          }).color
                        );
                        return (
                          <div className="flex items-center gap-1 min-w-0">
                            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${pStyle.dot}`} />
                            <span
                              className={`text-[10px] sm:text-xs font-bold truncate leading-tight ${pStyle.codeText}`}
                            >
                              {dayImported[0].title}
                            </span>
                          </div>
                        );
                      })()}
                      <p className="hidden sm:block text-[10px] font-mono-tabular text-slate-600 dark:text-slate-300 truncate pl-2.5">
                        {(() => {
                          const s = parseUtcOrLocalTimestamp(dayImported[0].startAt, timeZone);
                          const e = parseUtcOrLocalTimestamp(dayImported[0].endAt, timeZone);
                          if (Number.isNaN(s) || Number.isNaN(e)) return '';
                          return `${formatUtcInHomeTimeHHMM(s, timeZone)}–${formatUtcInHomeTimeHHMM(e, timeZone)}`;
                        })()}
                      </p>
                    </>
                  ) : dayOtMinutes > 0 && !day.isLeave ? null : (
                    <>
                      {isRequestedLeave ? (
                        <p className="text-[10px] sm:text-xs font-semibold truncate leading-tight text-amber-700 dark:text-amber-300">
                          AL · Req
                        </p>
                      ) : (
                        <p
                          className={`text-[10px] sm:text-xs font-semibold truncate leading-tight ${style.codeText}`}
                        >
                          {day.isLeave ? day.label : hasAnyPattern ? day.label : ''}
                        </p>
                      )}
                      {!hasAnyPattern && !day.isLeave && dayEvents.length === 0 && (
                        <p className="hidden sm:block text-[10px] text-slate-400 dark:text-slate-500 truncate">
                          Tap to add
                        </p>
                      )}
                    </>
                  )}
                  {isPartlyUsed && (
                    <p className="text-[9px] sm:text-[10px] font-semibold text-amber-700 dark:text-amber-300 truncate leading-tight">
                      {baseOffKind === 'leave' ? 'Leave · Partly used' : 'Partly used'}
                    </p>
                  )}
                  {dayOtMinutes > 0 && (
                    <p className="text-[9px] sm:text-[10px] font-bold font-mono-tabular text-violet-700 dark:text-violet-300 truncate leading-tight">
                      +{formatMinutesAsHours(dayOtMinutes)} OT
                    </p>
                  )}
                  {dayCommitments.length > 0 && (
                    <div className="flex items-center gap-1 min-w-0">
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${getShiftColorStyle(dayCommitments[0].color).dot}`}
                      />
                      <span className="text-[9px] sm:text-[10px] font-medium text-slate-600 dark:text-slate-300 truncate leading-tight">
                        {dayCommitments[0].title}
                        {dayCommitments.length > 1 ? ` +${dayCommitments.length - 1}` : ''}
                      </span>
                    </div>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Shift Types Colour + Label Key */}
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400 px-1">
        <div className="flex flex-wrap items-center gap-2">
          {shiftTypes.map((st) => {
            const style = getShiftColorStyle(st.color);
            return (
              <div
                key={st.id}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border ${style.cellBg} ${style.cellBorder}`}
              >
                <span className={`w-2 h-2 rounded-full ${style.dot}`} />
                <span className={`font-semibold ${style.codeText}`}>{st.name}</span>
                {!st.isOff && (
                  <span className="font-mono-tabular text-slate-600 dark:text-slate-300">
                    {st.startTime}–{st.endTime}
                  </span>
                )}
              </div>
            );
          })}
          {rosterCodes
            .filter((rc) => rc.color)
            .slice(0, 8)
            .map((rc) => {
              const style = getShiftColorStyle(rc.color!);
              return (
                <div
                  key={`rc_${rc.id}`}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border ${style.cellBg} ${style.cellBorder}`}
                >
                  <span className={`w-2 h-2 rounded-full ${style.dot}`} />
                  <span className={`font-semibold ${style.codeText}`}>{rc.label}</span>
                  {rc.startTime && rc.endTime && (
                    <span className="font-mono-tabular text-slate-600 dark:text-slate-300">
                      {rc.startTime}–{rc.endTime}
                    </span>
                  )}
                </div>
              );
            })}
        </div>
        <span>Tap any day to add, edit, or override shifts.</span>
      </div>

      {/* SINGLE-DAY DETAILS, MULTI-SHIFT & OVERRIDE SHEET */}
      {selectedDate && selectedDay && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm p-0 sm:p-4">
          <div className="w-full max-w-lg max-h-[93vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#111726] p-5 sm:p-6 space-y-5">
            {/* Sheet header */}
            <div className="flex items-start justify-between gap-3 pb-4 border-b border-slate-200/70 dark:border-white/[0.07]">
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-slate-50">
                  {formatFullDate(selectedDate)}
                </h2>
                {activePatternForSelectedDate && (
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {activePatternForSelectedDate.patternName}:{' '}
                    <strong className="text-slate-700 dark:text-slate-200">
                      {selectedDay.baseShiftLabel || 'None'}
                    </strong>
                    {selectedDay.cycleIndex !== null
                      ? ` (Day ${selectedDay.cycleIndex + 1} of ${activePatternForSelectedDate.cycleDays.length})`
                      : ''}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSelectedDate(null)}
                aria-label="Close day details"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Stage 2 Warnings on This Day (Clashes & Short Rest — inline, dismissible per day) */}
            {selectedDayWarnings.active.length > 0 && (
              <div
                role="alert"
                className={`rounded-2xl border p-3.5 space-y-2 ${
                  selectedDayWarnings.active.some((w) => w.severity === 'high')
                    ? 'border-rose-500/45 bg-rose-500/10'
                    : 'border-amber-500/45 bg-amber-500/10'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div
                    className={`flex items-center gap-2 text-xs font-bold ${
                      selectedDayWarnings.active.some((w) => w.severity === 'high')
                        ? 'text-rose-700 dark:text-rose-300'
                        : 'text-amber-800 dark:text-amber-300'
                    }`}
                  >
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>
                      {selectedDayWarnings.active.length === 1
                        ? selectedDayWarnings.active[0].title
                        : `${selectedDayWarnings.active.length} warnings on this day`}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={!isOnline || updatingWarningDay}
                    onClick={() => void handleDismissSelectedDayWarnings()}
                    className="min-h-[32px] px-2.5 rounded-lg border border-slate-900/15 dark:border-white/15 bg-white/70 dark:bg-black/20 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-black/30 cursor-pointer disabled:opacity-40"
                  >
                    {updatingWarningDay ? 'Saving...' : 'Dismiss for this day'}
                  </button>
                </div>
                <div className="space-y-1.5">
                  {selectedDayWarnings.active.map((w) => (
                    <div key={w.key} className="text-xs leading-snug">
                      {selectedDayWarnings.active.length > 1 && (
                        <p
                          className={`font-semibold ${
                            w.severity === 'high'
                              ? 'text-rose-800 dark:text-rose-200'
                              : 'text-amber-900 dark:text-amber-200'
                          }`}
                        >
                          {w.title}
                        </p>
                      )}
                      <p
                        className={
                          w.severity === 'high'
                            ? 'text-rose-800 dark:text-rose-200'
                            : 'text-amber-900 dark:text-amber-200'
                        }
                      >
                        {w.detail}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {selectedDayWarnings.dismissed.length > 0 && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200/70 dark:border-white/[0.08] bg-slate-50/70 dark:bg-white/[0.02] px-3 py-2 text-xs text-slate-500 dark:text-slate-400">
                <span>
                  {selectedDayWarnings.dismissed.length}{' '}
                  {selectedDayWarnings.dismissed.length === 1 ? 'warning' : 'warnings'} dismissed
                  for this day
                </span>
                <button
                  type="button"
                  disabled={!isOnline || updatingWarningDay}
                  onClick={() => void handleRestoreSelectedDayWarnings()}
                  className="font-semibold text-amber-600 dark:text-amber-400 hover:underline cursor-pointer disabled:opacity-40"
                >
                  Show again
                </button>
              </div>
            )}

            {/* Whole-day Rest / Annual Leave & Partly-Used Summary */}
            {selectedDayFreeSummary && selectedDayFreeSummary.baseKind !== 'none' && (
              <div
                className={`rounded-2xl border px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2 ${
                  selectedDayFreeSummary.isPartlyUsed
                    ? 'border-amber-500/35 bg-amber-500/10 text-amber-900 dark:text-amber-200'
                    : 'border-teal-500/30 bg-teal-500/10 text-teal-900 dark:text-teal-200'
                }`}
              >
                <span className="font-semibold">
                  {selectedDayFreeSummary.baseKind === 'leave'
                    ? selectedDayFreeSummary.isPartlyUsed
                      ? `${selectedDay.label || 'Annual leave'} · Partly used`
                      : `${selectedDay.label || 'Annual leave'} · Full day`
                    : selectedDayFreeSummary.isPartlyUsed
                      ? 'Rest day · Partly used'
                      : 'Rest day · Full day'}
                </span>
                <span className="font-mono-tabular font-semibold">
                  {formatMinutesAsHours(selectedDayFreeSummary.freeMinutes)} waking free time
                </span>
              </div>
            )}

            {/* Repeating Commitments on This Date */}
            {(monthCommitmentsByDate[selectedDate] ?? []).length > 0 && (
              <div className="space-y-1.5">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300">
                  <Repeat className="w-3.5 h-3.5 text-sky-500" />
                  <span>
                    Repeating commitments ({(monthCommitmentsByDate[selectedDate] ?? []).length})
                  </span>
                </span>
                <div className="space-y-1.5">
                  {(monthCommitmentsByDate[selectedDate] ?? []).map((occ) => {
                    const cStyle = getShiftColorStyle(occ.color);
                    return (
                      <div
                        key={occ.commitmentId}
                        className={`rounded-2xl border px-3.5 py-2.5 text-xs flex items-center justify-between gap-2 ${cStyle.cellBg} ${cStyle.cellBorder}`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className={`w-2 h-2 rounded-full shrink-0 ${cStyle.dot}`} />
                            <p className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {occ.title}
                            </p>
                          </div>
                          <p className="font-mono-tabular text-slate-600 dark:text-slate-300 mt-0.5 pl-3.5">
                            {occ.startTime}–{occ.endTime}
                            {occ.isShared ? ' · Shared' : ' · Private'}
                            {occ.note ? ` · ${occ.note}` : ''}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Events & Plans on This Date */}
            {(eventsByDate[selectedDate] ?? []).length > 0 && (
              <div className="space-y-1.5">
                <span className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Plans &amp; reminders ({(eventsByDate[selectedDate] ?? []).length})
                </span>
                <div className="space-y-1.5">
                  {(eventsByDate[selectedDate] ?? []).map((ev) => (
                    <div
                      key={ev.id}
                      className="rounded-2xl border border-teal-500/30 bg-teal-500/[0.08] px-3.5 py-2.5 text-xs flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {ev.title}
                        </p>
                        <p className="font-mono-tabular text-slate-600 dark:text-slate-300 mt-0.5">
                          {formatUtcInHomeTimeHHMM(ev.startMs, timeZone)}–
                          {formatUtcInHomeTimeHHMM(ev.endMs, timeZone)}
                          {ev.isShared ? ' · Shared' : ' · Private'}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Imported Roster Shifts / Trips on This Date */}
            {(importedByDate[selectedDate] ?? []).length > 0 && (
              <div className="space-y-2">
                <span className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Imported shifts &amp; duties ({(importedByDate[selectedDate] ?? []).length})
                </span>
                {impEditNotice && (
                  <p role="status" className="text-xs font-medium text-teal-600 dark:text-teal-400">
                    {impEditNotice}
                  </p>
                )}
                {(importedByDate[selectedDate] ?? []).map((ps) => {
                  const sMs = parseUtcOrLocalTimestamp(ps.startAt, timeZone);
                  const eMs = parseUtcOrLocalTimestamp(ps.endAt, timeZone);
                  const colorRes = resolveUnifiedShiftColor({
                    storedColor: ps.color,
                    code: ps.code,
                    title: ps.title,
                    shiftCategory: ps.shiftCategory,
                    isAwayFromHome: ps.isAwayFromHome,
                    shiftTypes,
                    rosterCodes,
                  });
                  const pStyle = getShiftColorStyle(colorRes.color);
                  const isEditingThis = editingImportedId === ps.id;
                  const matchingCount = isEditingThis ? findMatchingImportedShifts(ps).length : 0;

                  return (
                    <div
                      key={ps.id}
                      className={`rounded-2xl border p-3.5 space-y-3 ${pStyle.cellBg} ${pStyle.cellBorder}`}
                    >
                      <div className="flex items-center justify-between gap-2.5">
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className={`w-2 h-2 rounded-full shrink-0 ${pStyle.dot}`} />
                            <span className={`text-sm font-bold truncate ${pStyle.codeText}`}>
                              {ps.title}
                            </span>
                            {ps.code && (
                              <span className="text-[11px] font-mono-tabular font-semibold px-1.5 py-0.5 rounded-md bg-slate-900/10 dark:bg-white/10 text-slate-700 dark:text-slate-200">
                                {ps.code}
                              </span>
                            )}
                            <span className="text-xs text-slate-500 dark:text-slate-400">
                              · {pStyle.label}
                              {' · '}
                              {ps.source === 'screenshot' ? 'Screenshot' : ps.source === 'ics' ? '.ics' : 'Duty'}
                              {ps.isAwayFromHome ? ' · Away from home' : ''}
                            </span>
                          </div>
                          {colorRes.isCustomColor && colorRes.matchedShiftType && !isEditingThis && (
                            <div className="flex flex-wrap items-center gap-2 text-[11px]">
                              <span className="px-2 py-0.5 rounded-md bg-slate-900/10 dark:bg-white/10 font-semibold text-slate-700 dark:text-slate-200">
                                Imported colour ({pStyle.label})
                              </span>
                              <button
                                type="button"
                                disabled={!isOnline || resettingColorId === ps.id}
                                onClick={() =>
                                  void handleResetImportedShiftColor(
                                    ps.id,
                                    colorRes.matchedShiftType!.color
                                  )
                                }
                                className="text-amber-700 dark:text-amber-300 font-semibold underline underline-offset-2 cursor-pointer disabled:opacity-40"
                              >
                                {resettingColorId === ps.id
                                  ? 'Resetting...'
                                  : `Reset to ${colorRes.matchedShiftType.name} colour (${getShiftColorStyle(colorRes.matchedShiftType.color).label})`}
                              </button>
                            </div>
                          )}
                          {!Number.isNaN(sMs) && !Number.isNaN(eMs) && (
                            <p className="text-xs font-mono-tabular text-slate-600 dark:text-slate-300">
                              {formatUtcInHomeDateTime(sMs, timeZone)} →{' '}
                              {formatUtcInHomeDateTime(eMs, timeZone)}
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={!isOnline}
                            onClick={() =>
                              isEditingThis ? setEditingImportedId(null) : startEditImportedShift(ps)
                            }
                            aria-label={`Edit ${ps.title}`}
                            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-500 hover:text-amber-600 dark:hover:text-amber-400 hover:bg-amber-500/10 cursor-pointer disabled:opacity-40"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            disabled={!isOnline}
                            onClick={() => void deletePartnerShiftOnly(uid, ps.id)}
                            aria-label={`Delete ${ps.title}`}
                            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 cursor-pointer disabled:opacity-40"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      {isEditingThis && (
                        <div className="pt-3 border-t border-slate-900/10 dark:border-white/10 space-y-3">
                          <div className="grid grid-cols-3 gap-2">
                            <div className="col-span-2">
                              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                                Displayed name
                              </label>
                              <input
                                value={impEditTitle}
                                onChange={(e) => setImpEditTitle(e.target.value)}
                                maxLength={60}
                                placeholder="e.g. Early"
                                className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-white/15 bg-white dark:bg-[#0B0F1A] px-3 text-sm text-slate-900 dark:text-slate-100"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                                Code
                              </label>
                              <input
                                value={impEditCode}
                                onChange={(e) => setImpEditCode(e.target.value)}
                                maxLength={16}
                                placeholder="e.g. E1"
                                className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-white/15 bg-white dark:bg-[#0B0F1A] px-3 text-sm font-mono-tabular uppercase text-slate-900 dark:text-slate-100"
                              />
                            </div>
                          </div>

                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                              Colour
                            </label>
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {SHIFT_COLORS.map((c) => {
                                const active = impEditColor === c.id;
                                return (
                                  <button
                                    key={c.id}
                                    type="button"
                                    onClick={() => setImpEditColor(c.id)}
                                    aria-label={`Set colour to ${c.label}`}
                                    title={c.label}
                                    className={`w-7 h-7 rounded-lg flex items-center justify-center cursor-pointer transition-transform ${c.swatch} ${
                                      active
                                        ? 'ring-2 ring-offset-1 ring-slate-900 dark:ring-white ring-offset-white dark:ring-offset-[#111726] scale-105'
                                        : 'opacity-70 hover:opacity-100'
                                    }`}
                                  >
                                    {active && <Check className="w-3.5 h-3.5 text-white" />}
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          {matchingCount > 1 && (
                            <div className="grid grid-cols-2 gap-2">
                              <button
                                type="button"
                                onClick={() => setImpEditScope('single')}
                                className={`min-h-[38px] px-2.5 rounded-xl border text-xs font-semibold cursor-pointer ${
                                  impEditScope === 'single'
                                    ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900 border-transparent'
                                    : 'bg-white/70 dark:bg-[#0B0F1A] border-slate-200 dark:border-white/15 text-slate-700 dark:text-slate-300'
                                }`}
                              >
                                This day only
                              </button>
                              <button
                                type="button"
                                onClick={() => setImpEditScope('batch')}
                                className={`min-h-[38px] px-2.5 rounded-xl border text-xs font-semibold cursor-pointer ${
                                  impEditScope === 'batch'
                                    ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900 border-transparent'
                                    : 'bg-white/70 dark:bg-[#0B0F1A] border-slate-200 dark:border-white/15 text-slate-700 dark:text-slate-300'
                                }`}
                              >
                                All matching ({matchingCount})
                              </button>
                            </div>
                          )}

                          {impEditError && (
                            <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
                              {impEditError}
                            </p>
                          )}

                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingImportedId(null)}
                              className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-white/15 bg-white/80 dark:bg-[#0B0F1A] text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={!isOnline || savingImpEdit}
                              onClick={() => void handleSaveImportedShiftEdit(ps)}
                              className="min-h-[38px] px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold cursor-pointer disabled:opacity-40"
                            >
                              {savingImpEdit
                                ? 'Saving...'
                                : impEditScope === 'batch' && matchingCount > 1
                                  ? `Save to all ${matchingCount}`
                                  : 'Save'}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Existing Shifts List on This Date */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-500 dark:text-slate-400">
                  Scheduled shifts ({selectedDay.shifts.length})
                </span>
                {selectedDay.paidMinutes > 0 && (
                  <span className="font-mono-tabular font-semibold text-slate-700 dark:text-slate-200">
                    {formatMinutesAsHours(selectedDay.paidMinutes)} paid total
                  </span>
                )}
              </div>

              {leaveEditNotice && (
                <p role="status" className="text-xs font-medium text-teal-600 dark:text-teal-400">
                  {leaveEditNotice}
                </p>
              )}

              {selectedDay.shifts.length === 0 ? (
                selectedDay.overrideType === 'annual_leave' ? (
                  (() => {
                    const alColor = resolveAnnualLeaveColor(rosterCodes, shiftTypes, selectedDay.label);
                    const alStyle = getShiftColorStyle(alColor);
                    const matchingLeaveCount = editingLeave
                      ? findMatchingAnnualLeaveDates(selectedDay.label || 'Annual Leave').length
                      : 0;
                    const matchedLeaveRc = findMatchingAnnualLeaveCode(
                      selectedDay.label || 'Annual Leave'
                    );
                    return (
                      <div
                        className={`rounded-2xl border p-3.5 space-y-3 ${alStyle.cellBg} ${alStyle.cellBorder}`}
                      >
                        <div className="flex items-center justify-between gap-2.5">
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className={`w-2 h-2 rounded-full shrink-0 ${alStyle.dot}`} />
                              <span className={`text-sm font-bold truncate ${alStyle.codeText}`}>
                                {selectedDay.label || 'Annual Leave'}
                              </span>
                              <span className="text-[11px] font-mono-tabular font-semibold px-1.5 py-0.5 rounded-md bg-slate-900/10 dark:bg-white/10 text-slate-700 dark:text-slate-200">
                                {matchedLeaveRc?.code || 'AL'}
                              </span>
                              <span className="text-xs text-slate-500 dark:text-slate-400">
                                · {alStyle.label}
                                {overridesMap[selectedDate]?.leaveStatus === 'requested'
                                  ? ' · Requested'
                                  : ' · Approved'}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              Tap edit to change the code, displayed name, or colour for this day or all matching leave days.
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={!isOnline}
                            onClick={() =>
                              editingLeave ? setEditingLeave(false) : startEditAnnualLeave()
                            }
                            aria-label="Edit Annual Leave"
                            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-500 hover:text-amber-600 dark:hover:text-amber-400 hover:bg-amber-500/10 cursor-pointer disabled:opacity-40 shrink-0"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                        </div>

                        {editingLeave && (
                          <div className="pt-3 border-t border-slate-900/10 dark:border-white/10 space-y-3">
                            <div className="grid grid-cols-3 gap-2">
                              <div className="col-span-2">
                                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                                  Displayed name
                                </label>
                                <input
                                  value={leaveEditLabel}
                                  onChange={(e) => setLeaveEditLabel(e.target.value)}
                                  maxLength={60}
                                  placeholder="e.g. Annual Leave"
                                  className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-white/15 bg-white dark:bg-[#0B0F1A] px-3 text-sm text-slate-900 dark:text-slate-100"
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                                  Code
                                </label>
                                <input
                                  value={leaveEditCode}
                                  onChange={(e) => setLeaveEditCode(e.target.value)}
                                  maxLength={16}
                                  placeholder="AL"
                                  className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-white/15 bg-white dark:bg-[#0B0F1A] px-3 text-sm font-mono-tabular uppercase text-slate-900 dark:text-slate-100"
                                />
                              </div>
                            </div>

                            <div>
                              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                                Colour
                              </label>
                              <div className="flex items-center gap-1.5 flex-wrap">
                                {SHIFT_COLORS.map((c) => {
                                  const active = leaveEditColor === c.id;
                                  return (
                                    <button
                                      key={c.id}
                                      type="button"
                                      onClick={() => setLeaveEditColor(c.id)}
                                      aria-label={`Set Annual Leave colour to ${c.label}`}
                                      title={c.label}
                                      className={`w-7 h-7 rounded-lg flex items-center justify-center cursor-pointer transition-transform ${c.swatch} ${
                                        active
                                          ? 'ring-2 ring-offset-1 ring-slate-900 dark:ring-white ring-offset-white dark:ring-offset-[#111726] scale-105'
                                          : 'opacity-70 hover:opacity-100'
                                      }`}
                                    >
                                      {active && <Check className="w-3.5 h-3.5 text-white" />}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>

                            {matchingLeaveCount > 1 && (
                              <div className="grid grid-cols-2 gap-2">
                                <button
                                  type="button"
                                  onClick={() => setLeaveEditScope('single')}
                                  className={`min-h-[38px] px-2.5 rounded-xl border text-xs font-semibold cursor-pointer ${
                                    leaveEditScope === 'single'
                                      ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900 border-transparent'
                                      : 'bg-white/70 dark:bg-[#0B0F1A] border-slate-200 dark:border-white/15 text-slate-700 dark:text-slate-300'
                                  }`}
                                >
                                  This day only
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setLeaveEditScope('batch')}
                                  className={`min-h-[38px] px-2.5 rounded-xl border text-xs font-semibold cursor-pointer ${
                                    leaveEditScope === 'batch'
                                      ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900 border-transparent'
                                      : 'bg-white/70 dark:bg-[#0B0F1A] border-slate-200 dark:border-white/15 text-slate-700 dark:text-slate-300'
                                  }`}
                                >
                                  All matching ({matchingLeaveCount})
                                </button>
                              </div>
                            )}

                            {leaveEditError && (
                              <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
                                {leaveEditError}
                              </p>
                            )}

                            <div className="flex items-center justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setEditingLeave(false)}
                                className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-white/15 bg-white/80 dark:bg-[#0B0F1A] text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                disabled={!isOnline || savingLeaveEdit}
                                onClick={() => void handleSaveAnnualLeaveEdit()}
                                className="min-h-[38px] px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold cursor-pointer disabled:opacity-40"
                              >
                                {savingLeaveEdit
                                  ? 'Saving...'
                                  : leaveEditScope === 'batch' && matchingLeaveCount > 1
                                    ? `Save to all ${matchingLeaveCount}`
                                    : 'Save'}
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })()
                ) : (
                  <div className="rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-slate-50 dark:bg-[#0B0F1A] px-3.5 py-3 text-xs text-slate-500 dark:text-slate-400">
                    {selectedDay.isLeave
                      ? `Marked as ${selectedDay.label}. Add a one-off shift below or revert leave.`
                      : 'No pattern or manual shifts on this date yet. Add a shift below.'}
                  </div>
                )
              ) : (
                <div className="space-y-2">
                  {selectedDay.shifts.map((sh) => {
                    const colorRes = resolveUnifiedShiftColor({
                      storedColor: sh.color,
                      code: sh.code,
                      label: sh.label,
                      shiftTypes,
                      rosterCodes,
                    });
                    const style = getShiftColorStyle(colorRes.color);
                    const manualDoc = sh.manualShiftId
                      ? selectedDayManualDocs.find((m) => m.id === sh.manualShiftId)
                      : undefined;

                    return (
                      <div
                        key={sh.id}
                        className={`rounded-2xl border p-3.5 flex items-center justify-between gap-2.5 ${style.cellBg} ${style.cellBorder}`}
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className={`w-2 h-2 rounded-full shrink-0 ${style.dot}`} />
                            <span className={`text-sm font-bold truncate ${style.codeText}`}>
                              {sh.label}
                            </span>
                            <span className="text-xs text-slate-500 dark:text-slate-400">
                              · {sh.source === 'manual' ? 'Manual' : sh.source === 'override' ? 'Override' : 'Pattern'}
                            </span>
                          </div>
                          {manualDoc && colorRes.isCustomColor && colorRes.matchedShiftType && (
                            <div className="flex flex-wrap items-center gap-2 text-[11px]">
                              <span className="px-2 py-0.5 rounded-md bg-slate-900/10 dark:bg-white/10 font-semibold text-slate-700 dark:text-slate-200">
                                Custom colour ({style.label})
                              </span>
                              <button
                                type="button"
                                disabled={!isOnline || resettingColorId === manualDoc.id}
                                onClick={() =>
                                  void handleResetManualShiftColor(
                                    manualDoc.id,
                                    colorRes.matchedShiftType!.color
                                  )
                                }
                                className="text-amber-700 dark:text-amber-300 font-semibold underline underline-offset-2 cursor-pointer disabled:opacity-40"
                              >
                                {resettingColorId === manualDoc.id
                                  ? 'Resetting...'
                                  : `Reset to ${colorRes.matchedShiftType.name} colour (${getShiftColorStyle(colorRes.matchedShiftType.color).label})`}
                              </button>
                            </div>
                          )}
                          <p className="text-xs font-mono-tabular text-slate-600 dark:text-slate-300">
                            {sh.startTime}–{sh.endTime}
                            {sh.crossesMidnight ? ` (ends ${sh.endDate})` : ''} ·{' '}
                            {formatMinutesAsHours(sh.paidMinutes)} paid
                            {sh.unpaidBreakMinutes > 0 ? ` · ${sh.unpaidBreakMinutes}m break` : ''}
                          </p>
                          {sh.dstDeltaMinutes !== 0 && (
                            <p className="text-xs font-medium text-amber-700 dark:text-amber-300 flex items-center gap-1 mt-0.5">
                              <Moon className="w-3 h-3" />
                              Clock change (
                              {sh.dstDeltaMinutes > 0
                                ? `+${formatMinutesAsHours(sh.dstDeltaMinutes)}`
                                : `-${formatMinutesAsHours(Math.abs(sh.dstDeltaMinutes))}`}{' '}
                              elapsed)
                            </p>
                          )}
                        </div>

                        {manualDoc && (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => startEditingManual(manualDoc)}
                              aria-label={`Edit ${manualDoc.title}`}
                              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-white/10 cursor-pointer"
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              disabled={!isOnline}
                              onClick={() => void handleDeleteManualShift(manualDoc.id)}
                              aria-label={`Delete ${manualDoc.title}`}
                              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-500 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer disabled:opacity-40"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Logged Overtime on This Date */}
            {selectedDayOvertimeDocs.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-violet-700 dark:text-violet-300">
                    Overtime logged ({selectedDayOvertimeDocs.length})
                  </span>
                  <span className="font-mono-tabular font-semibold text-violet-700 dark:text-violet-300">
                    +
                    {formatMinutesAsHours(
                      selectedDayOvertimeDocs.reduce((sum, ot) => sum + ot.minutes, 0)
                    )}
                  </span>
                </div>
                <div className="space-y-2">
                  {selectedDayOvertimeDocs.map((ot) => (
                    <div
                      key={ot.id}
                      className="rounded-2xl border border-violet-500/30 bg-violet-500/[0.08] p-3.5 flex items-center justify-between gap-2.5"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="w-2 h-2 rounded-full shrink-0 bg-violet-500" />
                          <span className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                            {ot.label || 'Overtime'}
                          </span>
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            · {ot.compensation === 'toil' ? 'TOIL' : 'Paid'}
                          </span>
                        </div>
                        <p className="text-xs font-mono-tabular text-slate-600 dark:text-slate-300 mt-1">
                          {ot.startTime && ot.endTime ? `${ot.startTime}–${ot.endTime} · ` : ''}
                          +{formatMinutesAsHours(ot.minutes)}
                          {ot.note ? ` · ${ot.note}` : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={!isOnline}
                        onClick={() => void handleDeleteOvertime(ot.id)}
                        aria-label={`Delete ${ot.label || 'overtime'}`}
                        className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 cursor-pointer disabled:opacity-40 shrink-0"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Action Mode Switcher inside Day Sheet */}
            <div className="grid grid-cols-3 gap-1.5 pt-1">
              <button
                type="button"
                onClick={() => setSheetTab('manual')}
                className={`min-h-[44px] rounded-2xl text-xs font-bold border transition-colors cursor-pointer px-2 ${
                  sheetTab === 'manual'
                    ? 'bg-amber-500 text-slate-950 border-transparent'
                    : 'border-slate-200 dark:border-white/[0.1] text-slate-600 dark:text-slate-300'
                }`}
              >
                {editingManualId ? 'Edit shift' : 'Add shift'}
              </button>
              <button
                type="button"
                onClick={() => setSheetTab('overtime')}
                className={`min-h-[44px] rounded-2xl text-xs font-bold border transition-colors cursor-pointer px-2 ${
                  sheetTab === 'overtime'
                    ? 'bg-violet-500 text-white border-transparent'
                    : 'border-slate-200 dark:border-white/[0.1] text-slate-600 dark:text-slate-300'
                }`}
              >
                + Overtime
              </button>
              <button
                type="button"
                onClick={() => setSheetTab('override')}
                className={`min-h-[44px] rounded-2xl text-xs font-bold border transition-colors cursor-pointer px-2 ${
                  sheetTab === 'override'
                    ? 'bg-amber-500 text-slate-950 border-transparent'
                    : 'border-slate-200 dark:border-white/[0.1] text-slate-600 dark:text-slate-300'
                }`}
              >
                Swap / Leave
              </button>
            </div>

            {sheetTab === 'manual' ? (
              <form onSubmit={(e) => void handleSaveManualShift(e)} className="space-y-3.5">
                {workingTemplates.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {workingTemplates.map((st) => {
                      const style = getShiftColorStyle(st.color);
                      return (
                        <button
                          key={st.id}
                          type="button"
                          onClick={() => {
                            setMsTitle(st.name);
                            setMsCode(st.code);
                            setMsStartTime(st.startTime || '09:00');
                            setMsEndTime(st.endTime || '17:00');
                            setMsBreakMins(st.unpaidBreakMinutes);
                            setMsColor(st.color);
                          }}
                          className={`min-h-[36px] px-2.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${style.cellBg} ${style.cellBorder} ${style.codeText}`}
                        >
                          <span className={`w-2 h-2 rounded-full ${style.dot}`} />
                          <span>
                            {st.name} {st.startTime}–{st.endTime}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="min-w-0 sm:col-span-2">
                    <label
                      htmlFor="ds-shift-label"
                      className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5"
                    >
                      Shift label
                    </label>
                    <input
                      id="ds-shift-label"
                      required
                      maxLength={60}
                      value={msTitle}
                      onChange={(e) => setMsTitle(e.target.value)}
                      placeholder="e.g. Evening cover, Split shift"
                      className="w-full min-w-0 max-w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B0F1A] px-3 text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="min-w-0">
                    <label
                      htmlFor="ds-shift-code"
                      className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5"
                    >
                      Short code
                    </label>
                    <input
                      id="ds-shift-code"
                      maxLength={6}
                      value={msCode}
                      onChange={(e) => setMsCode(e.target.value.toUpperCase())}
                      placeholder="SHF"
                      className="w-full min-w-0 max-w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B0F1A] px-3 text-sm font-mono-tabular uppercase text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="min-w-0">
                    <label
                      htmlFor="ds-shift-start"
                      className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5"
                    >
                      Start time
                    </label>
                    <input
                      id="ds-shift-start"
                      type="time"
                      required
                      value={msStartTime}
                      onChange={(e) => setMsStartTime(e.target.value)}
                      className="w-full min-w-0 max-w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B0F1A] px-3 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="min-w-0">
                    <label
                      htmlFor="ds-shift-end"
                      className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5"
                    >
                      End time
                    </label>
                    <input
                      id="ds-shift-end"
                      type="time"
                      required
                      value={msEndTime}
                      onChange={(e) => setMsEndTime(e.target.value)}
                      className="w-full min-w-0 max-w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B0F1A] px-3 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="min-w-0">
                    <label
                      htmlFor="ds-shift-break"
                      className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5"
                    >
                      Unpaid break (mins)
                    </label>
                    <input
                      id="ds-shift-break"
                      type="number"
                      min={0}
                      max={240}
                      value={msBreakMins}
                      onChange={(e) =>
                        setMsBreakMins(Math.max(0, Math.min(240, Number(e.target.value) || 0)))
                      }
                      className="w-full min-w-0 max-w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B0F1A] px-3 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>

                {manualIntervalPreview && (
                  <div className="space-y-2.5 text-xs text-slate-600 dark:text-slate-300">
                    <div className="flex flex-wrap items-center justify-between gap-2 font-mono-tabular">
                      <span className="inline-flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                        {formatMinutesAsHours(manualIntervalPreview.paidMinutes)} paid
                        {manualIntervalPreview.crossesMidnight ? ' · Overnight (+1d)' : ''}
                        {manualIntervalPreview.dstDeltaMinutes !== 0
                          ? ` · DST ${manualIntervalPreview.dstDeltaMinutes > 0 ? `+${formatMinutesAsHours(manualIntervalPreview.dstDeltaMinutes)}` : `-${formatMinutesAsHours(Math.abs(manualIntervalPreview.dstDeltaMinutes))}`}`
                          : ''}
                      </span>
                      <span className="font-sans text-slate-500 dark:text-slate-400">
                        Colour: <strong className="text-slate-800 dark:text-slate-100">{getShiftColorStyle(msColor).label}</strong>
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {SHIFT_COLORS.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => setMsColor(c.id)}
                          aria-label={c.label}
                          className={`min-w-[36px] min-h-[36px] rounded-xl flex items-center justify-center cursor-pointer ${c.swatch} ${
                            msColor === c.id
                              ? 'ring-2 ring-offset-2 ring-slate-900 dark:ring-white ring-offset-white dark:ring-offset-[#111726]'
                              : 'opacity-75 hover:opacity-100'
                          }`}
                        >
                          {msColor === c.id && <Check className="w-4 h-4 text-white" />}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {manualCandidateClashes.length > 0 && (
                  <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                    <span>
                      Overlaps {manualCandidateClashes[0].shiftA.label} (
                      {manualCandidateClashes[0].shiftA.startTime}–
                      {manualCandidateClashes[0].shiftA.endTime}) by{' '}
                      <strong>
                        {formatMinutesAsHours(manualCandidateClashes[0].overlapMinutes)}
                      </strong>
                      . You can still save — both shifts will be kept.
                    </span>
                  </div>
                )}

                {msError && (
                  <p className="text-xs text-rose-600 dark:text-rose-400" role="alert">
                    {msError}
                  </p>
                )}

                <div className="flex items-center justify-between gap-2 pt-1">
                  {editingManualId ? (
                    <button
                      type="button"
                      onClick={() => setEditingManualId(null)}
                      className="min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-white/[0.1] text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
                    >
                      Cancel edit
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        const dt = selectedDate;
                        setSelectedDate(null);
                        onOpenQuickAdd(dt);
                      }}
                      className="text-xs font-semibold text-amber-600 dark:text-amber-400 hover:underline cursor-pointer"
                    >
                      Add multiple days instead
                    </button>
                  )}

                  <button
                    type="submit"
                    disabled={savingMs || !isOnline}
                    className="min-h-[44px] px-5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Plus className="w-4 h-4" />
                    <span>
                      {savingMs
                        ? 'Saving...'
                        : editingManualId
                          ? 'Update shift'
                          : 'Add shift to day'}
                    </span>
                  </button>
                </div>
              </form>
            ) : sheetTab === 'overtime' ? (
              <form onSubmit={(e) => void handleSaveOvertime(e)} className="space-y-4">
                <div>
                  <p className="text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                    Quick add hours
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {QUICK_OT_HOURS.map((hrs) => {
                      const active =
                        overtimeIntervalPreview &&
                        overtimeIntervalPreview.paidMinutes === hrs * 60;
                      return (
                        <button
                          key={hrs}
                          type="button"
                          onClick={() => setOtEndTime(addMinutesToHHMM(otStartTime, hrs * 60))}
                          className={`min-h-[38px] px-3 rounded-xl border text-xs font-mono-tabular font-bold transition-colors cursor-pointer ${
                            active
                              ? 'bg-violet-500 text-white border-transparent'
                              : 'border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B0F1A] text-slate-700 dark:text-slate-200 hover:border-violet-500/40'
                          }`}
                        >
                          +{hrs}h
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="min-w-0">
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                      Start time
                    </label>
                    <input
                      type="time"
                      required
                      value={otStartTime}
                      onChange={(e) => setOtStartTime(e.target.value)}
                      className="w-full min-w-0 max-w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B0F1A] px-3 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="min-w-0">
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                      End time
                    </label>
                    <input
                      type="time"
                      required
                      value={otEndTime}
                      onChange={(e) => setOtEndTime(e.target.value)}
                      className="w-full min-w-0 max-w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B0F1A] px-3 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>

                {overtimeIntervalPreview && (
                  <div className="rounded-xl bg-slate-50 dark:bg-[#0B0F1A] border border-slate-200 dark:border-white/[0.08] px-3 py-2 text-xs font-mono-tabular text-slate-600 dark:text-slate-300 flex items-center gap-2">
                    <Clock className="w-3.5 h-3.5 text-violet-500 shrink-0" />
                    <span>
                      +{formatMinutesAsHours(overtimeIntervalPreview.paidMinutes)} overtime
                      {overtimeIntervalPreview.crossesMidnight ? ' · Overnight (+1d)' : ''}
                      {overtimeIntervalPreview.dstDeltaMinutes !== 0
                        ? ` · DST ${overtimeIntervalPreview.dstDeltaMinutes > 0 ? `+${formatMinutesAsHours(overtimeIntervalPreview.dstDeltaMinutes)}` : `-${formatMinutesAsHours(Math.abs(overtimeIntervalPreview.dstDeltaMinutes))}`}`
                        : ''}
                    </span>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Label
                    </label>
                    <input
                      maxLength={60}
                      value={otLabel}
                      onChange={(e) => setOtLabel(e.target.value)}
                      placeholder="Overtime"
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B0F1A] px-3 text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Type
                    </label>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(
                        [
                          { id: 'paid', label: 'Paid' },
                          { id: 'toil', label: 'TOIL' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setOtCompensation(opt.id)}
                          className={`min-h-[44px] rounded-xl border text-xs font-bold cursor-pointer ${
                            otCompensation === opt.id
                              ? 'bg-violet-500 text-white border-transparent'
                              : 'border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B0F1A] text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Private note (optional)
                  </label>
                  <input
                    maxLength={400}
                    value={otNote}
                    onChange={(e) => setOtNote(e.target.value)}
                    placeholder="Only visible to you"
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B0F1A] px-3.5 text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>

                {/* Live Free-Time Recalculation Preview (works solo & partnered) */}
                {overtimeImpact && (
                  <div className="rounded-2xl border border-slate-900/[0.08] dark:border-white/[0.08] bg-slate-50/80 dark:bg-[#0B1220]/80 p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-medium text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
                        <TrendingDown className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400 shrink-0" />
                        <span>Your waking free time</span>
                      </p>
                      <span
                        className={`text-xs font-bold font-mono-tabular ${
                          overtimeImpact.myFreeDeltaMinutes < 0
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {formatSignedMinutes(overtimeImpact.myFreeDeltaMinutes)}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-xs font-mono-tabular text-slate-700 dark:text-slate-200">
                      <span className="opacity-75">
                        {formatMinutesAsHours(overtimeImpact.myFreeBeforeTotalMinutes)}
                      </span>
                      <ArrowRight className="w-3 h-3 text-slate-400 shrink-0" />
                      <span className="font-bold text-slate-900 dark:text-white">
                        {formatMinutesAsHours(overtimeImpact.myFreeAfterTotalMinutes)}
                      </span>
                      {overtimeImpact.myFreeDayDiffs.length > 1 && (
                        <span className="text-[11px] font-sans text-slate-500 dark:text-slate-400">
                          (incl. next-day sleep)
                        </span>
                      )}
                    </div>
                  </div>
                )}

                {/* Live Partner Time-Together Preview (mirrors Shift Swap preview) */}
                <SwapImpactPreviewCard
                  impact={overtimeImpact?.partnerImpact ?? null}
                  partnerDisplayName={partnerDisplayName}
                  hasPartner={hasPartner}
                  swappedDates={selectedDate ? [selectedDate] : []}
                  compact
                  contextLabel="adding overtime"
                />

                <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <Lock className="w-3.5 h-3.5 text-violet-500 shrink-0" />
                  <span>
                    Overtime entries are private and add to your monthly overtime counter.
                  </span>
                </div>

                {otError && (
                  <p className="text-xs text-rose-600 dark:text-rose-400" role="alert">
                    {otError}
                  </p>
                )}

                <div className="flex justify-end pt-1">
                  <button
                    type="submit"
                    disabled={savingOt || !isOnline || !overtimeIntervalPreview}
                    className="min-h-[44px] px-5 rounded-xl bg-violet-500 hover:bg-violet-400 text-white text-sm font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Plus className="w-4 h-4" />
                    <span>{savingOt ? 'Adding...' : 'Add overtime'}</span>
                  </button>
                </div>
              </form>
            ) : (
              <form onSubmit={(e) => void handleSaveOverride(e)} className="space-y-4">
                <div className="grid grid-cols-2 gap-2">
                  {OVERRIDE_OPTIONS.map((opt) => {
                    const active = ovType === opt.type;
                    return (
                      <button
                        key={opt.type}
                        type="button"
                        onClick={() => setOvType(opt.type)}
                        className={`min-h-[50px] px-3 py-2 rounded-2xl border text-left transition-colors cursor-pointer ${
                          active
                            ? 'bg-amber-500 text-slate-950 border-transparent'
                            : 'border-slate-200 dark:border-white/[0.1] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/[0.04]'
                        }`}
                      >
                        <p className="text-xs font-bold">{opt.label}</p>
                        <p
                          className={`text-[11px] ${
                            active
                              ? 'text-slate-900/80'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {opt.hint}
                        </p>
                      </button>
                    );
                  })}
                </div>

                {(ovType === 'swap' || ovType === 'overtime') && (
                  <>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        {ovType === 'swap'
                          ? 'Swap to shift type (or custom times)'
                          : 'Base on shift type (optional)'}
                      </label>
                      <select
                        value={ovShiftTypeId}
                        onChange={(e) => handleSelectOverrideShiftType(e.target.value)}
                        className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B0F1A] px-3 text-sm text-slate-900 dark:text-slate-100"
                      >
                        <option value="">Custom hours</option>
                        {shiftTypes.map((st) => (
                          <option key={st.id} value={st.id}>
                            {st.name}
                            {st.isOff ? ' (Off)' : ` (${st.startTime}–${st.endTime})`}
                          </option>
                        ))}
                      </select>
                    </div>

                    {!(ovType === 'swap' && ovShiftTypeId && typesMap[ovShiftTypeId]?.isOff) && (
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div className="min-w-0">
                          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                            Start time
                          </label>
                          <input
                            type="time"
                            required
                            value={ovStartTime}
                            onChange={(e) => setOvStartTime(e.target.value)}
                            className="w-full min-w-0 max-w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B0F1A] px-3 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                          />
                        </div>
                        <div className="min-w-0">
                          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                            End time
                          </label>
                          <input
                            type="time"
                            required
                            value={ovEndTime}
                            onChange={(e) => setOvEndTime(e.target.value)}
                            className="w-full min-w-0 max-w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B0F1A] px-3 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                          />
                        </div>
                        <div className="min-w-0">
                          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                            Unpaid break (mins)
                          </label>
                          <input
                            type="number"
                            min={0}
                            max={240}
                            value={ovBreakMins}
                            onChange={(e) =>
                              setOvBreakMins(
                                Math.max(0, Math.min(240, Number(e.target.value) || 0))
                              )
                            }
                            className="w-full min-w-0 max-w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B0F1A] px-3 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                          />
                        </div>
                      </div>
                    )}

                    {overrideIntervalPreview && (
                      <div className="rounded-xl bg-slate-50 dark:bg-[#0B0F1A] border border-slate-200 dark:border-white/[0.08] px-3 py-2 text-xs font-mono-tabular text-slate-600 dark:text-slate-300 flex items-center gap-2">
                        <Clock className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                        <span>
                          {formatMinutesAsHours(overrideIntervalPreview.paidMinutes)} paid
                          {overrideIntervalPreview.crossesMidnight ? ' · Overnight (+1d)' : ''}
                          {overrideIntervalPreview.dstDeltaMinutes !== 0
                            ? ` · DST ${overrideIntervalPreview.dstDeltaMinutes > 0 ? `+${formatMinutesAsHours(overrideIntervalPreview.dstDeltaMinutes)}` : `-${formatMinutesAsHours(Math.abs(overrideIntervalPreview.dstDeltaMinutes))}`}`
                            : ''}
                        </span>
                      </div>
                    )}
                  </>
                )}

                {ovType === 'annual_leave' && (
                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                      Leave status
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setOvLeaveStatus('approved')}
                        className={`min-h-[42px] px-3 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
                          ovLeaveStatus === 'approved'
                            ? 'bg-emerald-500/15 border-emerald-500/60 text-emerald-800 dark:text-emerald-200'
                            : 'border-slate-200 dark:border-white/[0.1] text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        Approved (counts in balance)
                      </button>
                      <button
                        type="button"
                        onClick={() => setOvLeaveStatus('requested')}
                        className={`min-h-[42px] px-3 rounded-xl border border-dashed text-xs font-bold transition-colors cursor-pointer ${
                          ovLeaveStatus === 'requested'
                            ? 'bg-amber-500/15 border-amber-500/60 text-amber-800 dark:text-amber-200'
                            : 'border-slate-200 dark:border-white/[0.1] text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        Requested (pending)
                      </button>
                    </div>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Label (optional)
                  </label>
                  <input
                    maxLength={60}
                    value={ovCustomLabel}
                    onChange={(e) => setOvCustomLabel(e.target.value)}
                    placeholder={
                      ovType === 'annual_leave'
                        ? 'Annual leave'
                        : ovType === 'sickness'
                          ? 'Sickness'
                          : ovType === 'overtime'
                            ? 'Overtime'
                            : 'Swapped shift'
                    }
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B0F1A] px-3.5 text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Private note (optional)
                  </label>
                  <input
                    maxLength={400}
                    value={ovNote}
                    onChange={(e) => setOvNote(e.target.value)}
                    placeholder="Only visible to you"
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B0F1A] px-3.5 text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>

                {(ovType === 'swap' || ovType === 'overtime') && (
                  <SwapImpactPreviewCard
                    impact={swapTogetherImpact}
                    partnerDisplayName={partnerDisplayName}
                    hasPartner={hasPartner}
                    swappedDates={selectedDate ? [selectedDate] : []}
                    compact
                    contextLabel={ovType === 'overtime' ? 'overtime' : 'a shift swap'}
                  />
                )}

                <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <Lock className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                  <span>
                    Overrides (including sickness, leave and notes) are private and never delete
                    your manual shifts.
                  </span>
                </div>

                {ovError && (
                  <p className="text-xs text-rose-600 dark:text-rose-400" role="alert">
                    {ovError}
                  </p>
                )}

                <div className="flex items-center justify-between gap-2 pt-2">
                  {selectedDay.isOverridden ? (
                    <button
                      type="button"
                      disabled={savingOv || !isOnline}
                      onClick={() => void handleRevertOverride()}
                      className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-white/[0.1] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.05] text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <RotateCcw className="w-4 h-4" />
                      <span>Revert override</span>
                    </button>
                  ) : (
                    <div />
                  )}

                  <button
                    type="submit"
                    disabled={savingOv || !isOnline}
                    className="min-h-[44px] px-5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-bold cursor-pointer disabled:opacity-50"
                  >
                    {savingOv
                      ? 'Saving...'
                      : ovType === 'swap'
                        ? 'Save swap'
                        : 'Save override'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* CLEAR MONTH CONFIRMATION MODAL */}
      {showClearMonthModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="clear-month-title"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm p-0 sm:p-4"
        >
          <div className="w-full max-w-md rounded-t-3xl sm:rounded-3xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#111726] p-5 sm:p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2
                  id="clear-month-title"
                  className="text-lg font-bold text-slate-900 dark:text-slate-50"
                >
                  Clear {activeMonth.label}?
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Choose which entries to remove from this month.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowClearMonthModal(false)}
                aria-label="Close clear month dialog"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2">
              {monthClearable.manualShiftIds.length > 0 && (
                <label className="flex items-center justify-between gap-3 min-h-[44px] px-3.5 py-2 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#0B0F1A] cursor-pointer">
                  <span className="flex items-center gap-2.5 text-sm font-medium text-slate-800 dark:text-slate-100">
                    <input
                      type="checkbox"
                      checked={clearIncludeManual}
                      onChange={(e) => setClearIncludeManual(e.target.checked)}
                      className="w-4 h-4 accent-rose-600 rounded"
                    />
                    <span>Manual shifts</span>
                  </span>
                  <span className="text-xs font-mono-tabular font-bold text-slate-500 dark:text-slate-400">
                    {monthClearable.manualShiftIds.length}
                  </span>
                </label>
              )}

              {monthClearable.partnerShiftIds.length > 0 && (
                <label className="flex items-center justify-between gap-3 min-h-[44px] px-3.5 py-2 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#0B0F1A] cursor-pointer">
                  <span className="flex items-center gap-2.5 text-sm font-medium text-slate-800 dark:text-slate-100">
                    <input
                      type="checkbox"
                      checked={clearIncludeImported}
                      onChange={(e) => setClearIncludeImported(e.target.checked)}
                      className="w-4 h-4 accent-rose-600 rounded"
                    />
                    <span>Imported roster shifts</span>
                  </span>
                  <span className="text-xs font-mono-tabular font-bold text-slate-500 dark:text-slate-400">
                    {monthClearable.partnerShiftIds.length}
                  </span>
                </label>
              )}

              {monthClearable.overrideDates.length > 0 && (
                <label className="flex items-center justify-between gap-3 min-h-[44px] px-3.5 py-2 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#0B0F1A] cursor-pointer">
                  <span className="flex items-center gap-2.5 text-sm font-medium text-slate-800 dark:text-slate-100">
                    <input
                      type="checkbox"
                      checked={clearIncludeOverrides}
                      onChange={(e) => setClearIncludeOverrides(e.target.checked)}
                      className="w-4 h-4 accent-rose-600 rounded"
                    />
                    <span>Swaps, leave &amp; overrides</span>
                  </span>
                  <span className="text-xs font-mono-tabular font-bold text-slate-500 dark:text-slate-400">
                    {monthClearable.overrideDates.length}
                  </span>
                </label>
              )}

              {monthClearable.overtimeLogIds.length > 0 && (
                <label className="flex items-center justify-between gap-3 min-h-[44px] px-3.5 py-2 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#0B0F1A] cursor-pointer">
                  <span className="flex items-center gap-2.5 text-sm font-medium text-slate-800 dark:text-slate-100">
                    <input
                      type="checkbox"
                      checked={clearIncludeOvertime}
                      onChange={(e) => setClearIncludeOvertime(e.target.checked)}
                      className="w-4 h-4 accent-rose-600 rounded"
                    />
                    <span>Overtime entries</span>
                  </span>
                  <span className="text-xs font-mono-tabular font-bold text-slate-500 dark:text-slate-400">
                    {monthClearable.overtimeLogIds.length}
                  </span>
                </label>
              )}
            </div>

            {hasAnyPattern && (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Your repeating rota pattern will stay intact — edit or remove patterns in Setup.
              </p>
            )}

            {clearMonthError && (
              <p className="text-xs text-rose-600 dark:text-rose-400" role="alert">
                {clearMonthError}
              </p>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={clearingMonth}
                onClick={() => setShowClearMonthModal(false)}
                className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-white/[0.1] text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={clearingMonth || !isOnline}
                onClick={() => void handleConfirmClearMonth()}
                className="min-h-[44px] px-5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-4 h-4" />
                <span>{clearingMonth ? 'Clearing...' : 'Clear selected'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
