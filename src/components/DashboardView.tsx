import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarPlus,
  Check,
  ChevronRight,
  Heart,
  Plane,
  Repeat,
  Upload,
  WifiOff,
} from 'lucide-react';
import type {
  DayOverride,
  LeaveAllowanceConfig,
  LeaveRequest,
  LifeTask,
  ManualShift,
  NavSection,
  OvertimeLog,
  PartnerAvailability,
  PartnerShift,
  Partnership,
  RotaConfig,
  RotaPattern,
  SharedTrip,
  ShiftType,
  SleepLog,
  Trip,
} from '../types';
import {
  computeDashboardSummary,
  formatCountdownParts,
  formatMinutesAsHours,
} from '../utils/rotaEngine';
import { buildSevenDayTimeline } from '../utils/timelineMath';
import {
  computeTogetherInsights,
  extractAvailabilityBuffers,
  formatUtcInHomeDateTime,
  parseUtcOrLocalTimestamp,
} from '../utils/togetherEngine';
import { computeLeaveBalanceSummary } from '../utils/workAnalytics';
import {
  computeTripCountdown,
  formatTripCountdownLabel,
  parseChecklistItem,
} from '../utils/timeOffEngine';
import { SevenDayTimeline } from './SevenDayTimeline';
import { SharedBadge } from './SharedBadge';

interface Props {
  displayName: string;
  myAvailability: PartnerAvailability | null;
  shiftTypes: ShiftType[];
  rotaConfig: RotaConfig | null;
  rotaPatterns: RotaPattern[];
  dayOverrides: DayOverride[];
  manualShifts: ManualShift[];
  myPartnerShifts: PartnerShift[];
  overtimeLogs?: OvertimeLog[];
  leaveAllowance: LeaveAllowanceConfig | null;
  leaveRequests: LeaveRequest[];
  trips: Trip[];
  sharedTrips: SharedTrip[];
  sleepLogs: SleepLog[];
  lifeTasks: LifeTask[];
  partnership: Partnership | null;
  partnerDisplayName: string | null;
  partnerAvailability: PartnerAvailability | null;
  partnerShiftTypes: ShiftType[];
  partnerRotaConfig: RotaConfig | null;
  partnerRotaPatterns: RotaPattern[];
  partnerManualShifts: ManualShift[];
  partnerShifts: PartnerShift[];
  isOnline: boolean;
  offlineSavedAt: string | null;
  onNavigate: (section: NavSection, subTab?: string) => void;
  onInspectDate: (dateIso: string) => void;
  onOpenQuickAdd: (initialDate?: string) => void;
  onOpenPatternBuilder: () => void;
  onOpenRosterImport: (tab?: 'screenshot' | 'ics' | 'codes') => void;
}

function formatShortDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(dt);
}

export const DashboardView: React.FC<Props> = ({
  myAvailability,
  shiftTypes,
  rotaConfig,
  rotaPatterns,
  dayOverrides,
  manualShifts,
  myPartnerShifts,
  overtimeLogs = [],
  leaveAllowance,
  leaveRequests,
  trips,
  sharedTrips,
  sleepLogs,
  lifeTasks,
  partnership,
  partnerDisplayName,
  partnerAvailability,
  partnerShiftTypes,
  partnerRotaConfig,
  partnerRotaPatterns,
  partnerManualShifts,
  partnerShifts,
  isOnline,
  offlineSavedAt,
  onNavigate,
  onInspectDate,
  onOpenQuickAdd,
  onOpenPatternBuilder,
  onOpenRosterImport,
}) => {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [onboardingChoice, setOnboardingChoice] = useState<'pattern' | 'vary' | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const summary = useMemo(
    () =>
      computeDashboardSummary(
        nowMs,
        rotaConfig,
        shiftTypes,
        dayOverrides,
        manualShifts,
        rotaPatterns,
        myAvailability?.homeTimeZone
      ),
    [nowMs, rotaConfig, shiftTypes, dayOverrides, manualShifts, rotaPatterns, myAvailability?.homeTimeZone]
  );

  const partnerFirstName = useMemo(
    () => (partnerDisplayName ? partnerDisplayName.trim().split(/\s+/)[0] : null),
    [partnerDisplayName]
  );

  const partnerHasSchedule = Boolean(
    (((partnerRotaConfig && partnerRotaConfig.cycleDays.length > 0) ||
      partnerRotaPatterns.length > 0) &&
      partnerShiftTypes.length > 0) ||
      partnerManualShifts.length > 0 ||
      partnerShifts.length > 0
  );

  const myBuffers = useMemo(() => extractAvailabilityBuffers(myAvailability), [myAvailability]);
  const partnerBuffers = useMemo(
    () => extractAvailabilityBuffers(partnerAvailability),
    [partnerAvailability]
  );
  const homeTz = myAvailability?.homeTimeZone || summary.timeZone;

  const nextTogether = useMemo(() => {
    if (!partnership || !partnerHasSchedule) return null;
    const insights = computeTogetherInsights({
      nowMs,
      homeTimeZone: homeTz,
      mySchedule: {
        rotaConfig,
        rotaPatterns,
        shiftTypes,
        dayOverrides,
        manualShifts,
        partnerShifts: myPartnerShifts,
        overtimeLogs,
        buffers: myBuffers,
        homeTimeZone: homeTz,
      },
      partnerSchedule: {
        rotaConfig: partnerRotaConfig,
        rotaPatterns: partnerRotaPatterns,
        shiftTypes: partnerShiftTypes,
        manualShifts: partnerManualShifts,
        partnerShifts,
        buffers: partnerBuffers,
        homeTimeZone: partnerAvailability?.homeTimeZone || partnerRotaConfig?.timeZone || homeTz,
      },
    });
    return insights.nextTogetherWindow;
  }, [
    partnership,
    partnerHasSchedule,
    nowMs,
    homeTz,
    rotaConfig,
    rotaPatterns,
    shiftTypes,
    dayOverrides,
    manualShifts,
    myPartnerShifts,
    overtimeLogs,
    myBuffers,
    partnerRotaConfig,
    partnerRotaPatterns,
    partnerShiftTypes,
    partnerManualShifts,
    partnerShifts,
    partnerBuffers,
    partnerAvailability?.homeTimeZone,
  ]);

  const highlightShift = summary.activeShift ?? summary.nextShift;

  const timelineRows = useMemo(
    () =>
      buildSevenDayTimeline({
        nowMs,
        timeZone: homeTz,
        myRotaConfig: rotaConfig,
        myRotaPatterns: rotaPatterns,
        myShiftTypes: shiftTypes,
        myDayOverrides: dayOverrides,
        myManualShifts: manualShifts,
        myPartnerShifts,
        myOvertimeLogs: overtimeLogs,
        myBuffers,
        highlightShift: highlightShift
          ? {
              date: highlightShift.date,
              startUtcMs: highlightShift.startUtcMs,
              endUtcMs: highlightShift.endUtcMs,
            }
          : null,
        hasPartner: Boolean(partnership),
        partnerTimeZone: partnerAvailability?.homeTimeZone,
        partnerRotaConfig,
        partnerRotaPatterns,
        partnerShiftTypes,
        partnerManualShifts,
        partnerShifts,
        partnerBuffers,
      }),
    [
      nowMs,
      homeTz,
      rotaConfig,
      rotaPatterns,
      shiftTypes,
      dayOverrides,
      manualShifts,
      myPartnerShifts,
      overtimeLogs,
      myBuffers,
      highlightShift,
      partnership,
      partnerAvailability?.homeTimeZone,
      partnerRotaConfig,
      partnerRotaPatterns,
      partnerShiftTypes,
      partnerManualShifts,
      partnerShifts,
      partnerBuffers,
    ]
  );

  // Leave balance (including approved/requested leaveRequests + legacy dayOverrides)
  const leaveSummary = useMemo(() => {
    const base = computeLeaveBalanceSummary({
      todayIso: summary.todayDate,
      allowanceConfig: leaveAllowance,
      dayOverrides,
      rotaConfig,
      rotaPatterns,
      shiftTypes,
    });
    const extraDays = leaveRequests
      .filter(
        (r) =>
          r.status === 'approved' &&
          r.endDate >= base.leaveYearStart &&
          r.startDate <= base.leaveYearEnd
      )
      .reduce((acc, r) => acc + r.deductionAmount, 0);
    const remaining = Math.round((base.remaining - extraDays) * 10) / 10;
    return { remaining, unit: base.unit };
  }, [summary.todayDate, leaveAllowance, leaveRequests, dayOverrides, rotaConfig, rotaPatterns, shiftTypes]);

  // Next upcoming trip (private or shared)
  const nextTrip = useMemo(() => {
    const combined: Array<{
      id: string;
      title: string;
      destination: string;
      startDate: string;
      endDate: string;
      checklist: string[];
      isShared: boolean;
      doneCount: number;
      totalCount: number;
    }> = [];

    for (const t of trips) {
      if (t.endDate < summary.todayDate) continue;
      combined.push({
        id: t.id,
        title: t.title,
        destination: t.destination,
        startDate: t.startDate,
        endDate: t.endDate,
        checklist: t.checklist,
        isShared: false,
        doneCount: t.checklist.filter((c) => parseChecklistItem(c).done).length,
        totalCount: t.checklist.length,
      });
    }
    for (const st of sharedTrips) {
      if (st.endDate < summary.todayDate) continue;
      combined.push({
        id: st.id,
        title: st.title,
        destination: st.destination,
        startDate: st.startDate,
        endDate: st.endDate,
        checklist: st.checklist,
        isShared: true,
        doneCount: st.checklist.filter((c) => parseChecklistItem(c).done).length,
        totalCount: st.checklist.length,
      });
    }
    combined.sort((a, b) => a.startDate.localeCompare(b.startDate));
    return combined[0] ?? null;
  }, [trips, sharedTrips, summary.todayDate]);

  const avgSleep7d = useMemo(() => {
    const recent = [...sleepLogs]
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, 7);
    if (recent.length === 0) return null;
    return Math.round((recent.reduce((acc, s) => acc + s.durationHours, 0) / recent.length) * 10) / 10;
  }, [sleepLogs]);

  const openTasksCount = useMemo(
    () => lifeTasks.filter((t) => !t.completed).length,
    [lifeTasks]
  );

  const hasAnySchedule =
    summary.hasAnySchedule || rotaPatterns.length > 0 || myPartnerShifts.length > 0;

  const nextCrewDuty = useMemo(() => {
    const upcoming = myPartnerShifts
      .filter((s) => s.shiftCategory !== 'off')
      .map((s) => ({
        shift: s,
        startMs: parseUtcOrLocalTimestamp(s.startAt, homeTz),
        endMs: parseUtcOrLocalTimestamp(s.endAt, homeTz),
      }))
      .filter((x) => !Number.isNaN(x.startMs) && !Number.isNaN(x.endMs) && x.endMs > nowMs)
      .sort((a, b) => a.startMs - b.startMs);

    const active = upcoming.find((x) => x.startMs <= nowMs && x.endMs > nowMs) ?? null;
    const next = upcoming.find((x) => x.startMs > nowMs) ?? null;
    return { active, next };
  }, [myPartnerShifts, homeTz, nowMs]);

  const activeRemaining =
    summary.activeShiftRemainingMs !== null
      ? formatCountdownParts(summary.activeShiftRemainingMs)
      : nextCrewDuty.active
        ? formatCountdownParts(nextCrewDuty.active.endMs - nowMs)
        : null;
  const nextShiftCountdown =
    summary.nextShiftStartsInMs !== null
      ? formatCountdownParts(summary.nextShiftStartsInMs)
      : nextCrewDuty.next
        ? formatCountdownParts(nextCrewDuty.next.startMs - nowMs)
        : null;

  const statusLabel =
    summary.currentStatus === 'on_shift' || nextCrewDuty.active
      ? nextCrewDuty.active?.shift.isAwayFromHome || nextCrewDuty.active?.shift.kind === 'trip'
        ? 'Away'
        : 'On shift'
      : summary.currentStatus === 'on_leave'
        ? summary.todayDay?.isSickness
          ? 'Sickness'
          : 'On leave'
        : 'Off duty';

  const heroAuraClass = useMemo(() => {
    if (summary.currentStatus === 'on_shift' || nextCrewDuty.active) return 'hero-aurora-amber';
    if (
      summary.nextShift &&
      (summary.nextShift.crossesMidnight || /\bnight\b/i.test(summary.nextShift.label))
    ) {
      return 'hero-aurora-indigo';
    }
    if (summary.currentStatus === 'off' && nextTogether?.isNow) return 'hero-aurora-teal';
    return 'hero-aurora-amber';
  }, [summary.currentStatus, summary.nextShift, nextCrewDuty.active, nextTogether?.isNow]);

  return (
    <div className="space-y-6">
      {/* Minimal Context Header */}
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-medium tabular-nums text-slate-600 dark:text-slate-300 truncate">
          <span className="font-semibold text-slate-900 dark:text-white">
            {formatShortDate(summary.todayDate)}
          </span>
          <span aria-hidden="true" className="mx-1.5 opacity-40">
            ·
          </span>
          <span
            className={
              summary.currentStatus === 'off'
                ? 'font-semibold text-teal-700 dark:text-teal-300'
                : summary.currentStatus === 'on_shift'
                  ? 'font-semibold text-amber-600 dark:text-amber-400'
                  : 'font-semibold text-indigo-600 dark:text-indigo-300'
            }
          >
            {statusLabel}
          </span>
        </p>

        {hasAnySchedule && (
          <button
            type="button"
            disabled={!isOnline}
            onClick={() => onOpenQuickAdd()}
            className="tap-press min-h-[42px] px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 whitespace-nowrap shrink-0 shadow-sm shadow-amber-500/20"
          >
            <CalendarPlus className="w-4 h-4" strokeWidth={2} />
            <span>Add shift</span>
          </button>
        )}
      </div>

      {/* Offline Notice */}
      {!isOnline && (
        <div className="flex items-center gap-2.5 rounded-2xl bg-slate-900/[0.04] dark:bg-white/[0.05] px-4 py-2.5 text-xs text-slate-600 dark:text-slate-300">
          <WifiOff className="w-4 h-4 shrink-0 text-slate-500 dark:text-slate-400" strokeWidth={1.75} />
          <span className="tabular-nums">
            Offline schedule
            {offlineSavedAt
              ? ` · Synced ${new Date(offlineSavedAt).toLocaleString('en-GB', {
                  day: 'numeric',
                  month: 'short',
                  hour: '2-digit',
                  minute: '2-digit',
                })}`
              : ''}
          </span>
        </div>
      )}

      {/* Clash Alert */}
      {summary.upcomingClashes.length > 0 && (
        <div
          role="alert"
          className="rounded-2xl bg-rose-500/10 border border-rose-500/25 px-4 py-3 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2.5 text-xs sm:text-sm text-rose-900 dark:text-rose-200 min-w-0">
            <AlertTriangle className="w-4 h-4 shrink-0 text-rose-500" strokeWidth={1.8} />
            <span className="truncate tabular-nums">
              {summary.upcomingClashes.length}{' '}
              {summary.upcomingClashes.length === 1 ? 'shift clash' : 'shift clashes'} ·{' '}
              {formatShortDate(summary.upcomingClashes[0].date)}
            </span>
          </div>
          <button
            type="button"
            onClick={() => onInspectDate(summary.upcomingClashes[0].date)}
            className="tap-press min-h-[38px] px-3 rounded-xl text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-500/10 cursor-pointer whitespace-nowrap shrink-0"
          >
            Review
          </button>
        </div>
      )}

      {/* EMPTY SCHEDULE ONBOARDING */}
      {!hasAnySchedule ? (
        <section className="hero-aurora-amber rounded-3xl border border-slate-200/80 dark:border-white/10 bg-white/95 dark:bg-[#0F1A2E]/95 p-6 sm:p-8 space-y-6 shadow-sm">
          <h1
            className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white"
            style={{ textWrap: 'balance' }}
          >
            How do your shifts work?
          </h1>

          <div
            className="grid grid-cols-1 sm:grid-cols-2 gap-3.5"
            role="radiogroup"
            aria-label="Schedule style"
          >
            <button
              type="button"
              role="radio"
              aria-checked={onboardingChoice === 'pattern'}
              onClick={() => setOnboardingChoice('pattern')}
              className={`tap-press min-h-[108px] p-5 rounded-2xl border text-left flex flex-col justify-between gap-3 cursor-pointer ${
                onboardingChoice === 'pattern'
                  ? 'border-amber-500 bg-amber-500/12 shadow-sm'
                  : 'border-slate-900/10 dark:border-white/10 bg-white/80 dark:bg-[#091224]/80'
              }`}
            >
              <div className="flex items-center justify-between">
                <Repeat
                  className={`w-5 h-5 ${
                    onboardingChoice === 'pattern'
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                  strokeWidth={1.8}
                />
                <span
                  className={`w-5 h-5 rounded-full border flex items-center justify-center ${
                    onboardingChoice === 'pattern'
                      ? 'border-amber-500 bg-amber-500 text-slate-950'
                      : 'border-slate-300 dark:border-slate-600'
                  }`}
                >
                  {onboardingChoice === 'pattern' && <Check className="w-3.5 h-3.5" strokeWidth={2.5} />}
                </span>
              </div>
              <div>
                <p className="text-base font-semibold text-slate-900 dark:text-white">
                  Repeating pattern
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  4 on 4 off, 5 on 2 off, 2-2-3, or custom.
                </p>
              </div>
            </button>

            <button
              type="button"
              role="radio"
              aria-checked={onboardingChoice === 'vary'}
              onClick={() => setOnboardingChoice('vary')}
              className={`tap-press min-h-[108px] p-5 rounded-2xl border text-left flex flex-col justify-between gap-3 cursor-pointer ${
                onboardingChoice === 'vary'
                  ? 'border-amber-500 bg-amber-500/12 shadow-sm'
                  : 'border-slate-900/10 dark:border-white/10 bg-white/80 dark:bg-[#091224]/80'
              }`}
            >
              <div className="flex items-center justify-between">
                <CalendarPlus
                  className={`w-5 h-5 ${
                    onboardingChoice === 'vary'
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                  strokeWidth={1.8}
                />
                <span
                  className={`w-5 h-5 rounded-full border flex items-center justify-center ${
                    onboardingChoice === 'vary'
                      ? 'border-amber-500 bg-amber-500 text-slate-950'
                      : 'border-slate-300 dark:border-slate-600'
                  }`}
                >
                  {onboardingChoice === 'vary' && <Check className="w-3.5 h-3.5" strokeWidth={2.5} />}
                </span>
              </div>
              <div>
                <p className="text-base font-semibold text-slate-900 dark:text-white">
                  Shifts vary
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Add shifts manually or import from a photo or .ics.
                </p>
              </div>
            </button>
          </div>

          <div className="pt-1">
            {onboardingChoice === 'pattern' && (
              <button
                type="button"
                disabled={!isOnline}
                onClick={onOpenPatternBuilder}
                className="tap-press w-full sm:w-auto min-h-[48px] px-6 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <Repeat className="w-4 h-4" strokeWidth={2} />
                <span>Set up pattern</span>
              </button>
            )}

            {onboardingChoice === 'vary' && (
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  disabled={!isOnline}
                  onClick={() => onOpenQuickAdd()}
                  className="tap-press w-full sm:w-auto min-h-[48px] px-6 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <CalendarPlus className="w-4 h-4" strokeWidth={2} />
                  <span>Add shifts</span>
                </button>
                <button
                  type="button"
                  disabled={!isOnline}
                  onClick={() => onOpenRosterImport('screenshot')}
                  className="tap-press w-full sm:w-auto min-h-[48px] px-5 rounded-xl border border-slate-900/10 dark:border-white/10 bg-white dark:bg-[#101C32] text-slate-900 dark:text-slate-100 text-sm font-medium inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <Upload className="w-4 h-4 text-teal-600 dark:text-teal-400" strokeWidth={1.9} />
                  <span>Import photo or .ics</span>
                </button>
              </div>
            )}
          </div>
        </section>
      ) : (
        <>
          {/* 1. NEXT SHIFT HERO */}
          <section
            aria-label="Next shift"
            className={`${heroAuraClass} rounded-3xl border border-slate-200/80 dark:border-white/10 bg-white/95 dark:bg-[#0F1A2E]/95 p-5 sm:p-7 shadow-sm space-y-5`}
          >
            {summary.activeShift && activeRemaining && (
              <div className="flex flex-wrap items-baseline justify-between gap-2 pb-4 border-b border-slate-900/[0.08] dark:border-white/[0.08]">
                <p className="text-sm text-slate-700 dark:text-slate-200 tabular-nums">
                  <span className="font-semibold text-amber-600 dark:text-amber-400">Now</span>
                  <span aria-hidden="true" className="mx-1.5 opacity-40">·</span>
                  <span className="font-semibold text-slate-900 dark:text-white">
                    {summary.activeShift.label}
                  </span>
                  <span aria-hidden="true" className="mx-1.5 opacity-40">·</span>
                  <span>
                    {summary.activeShift.startTime}–{summary.activeShift.endTime}
                    {summary.activeShift.crossesMidnight ? ' (+1d)' : ''}
                  </span>
                </p>
                <p className="font-display text-sm font-bold tabular-nums text-amber-600 dark:text-amber-400">
                  Ends in {activeRemaining.compact}
                </p>
              </div>
            )}

            {summary.nextShift && nextShiftCountdown ? (
              <div className="space-y-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      Next shift
                    </p>
                    <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                      <span className="text-amber-600 dark:text-amber-400">
                        {summary.nextShift.label}
                      </span>
                      <span className="text-base sm:text-lg font-medium text-slate-600 dark:text-slate-300 tabular-nums">
                        {formatShortDate(summary.nextShift.date)} · {summary.nextShift.startTime}–
                        {summary.nextShift.endTime}
                        {summary.nextShift.crossesMidnight ? ' (+1d)' : ''}
                      </span>
                    </h1>
                  </div>

                  <button
                    type="button"
                    onClick={() => onInspectDate(summary.nextShift!.date)}
                    className="tap-press min-h-[40px] px-3 rounded-xl text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-900/[0.05] dark:hover:bg-white/[0.06] inline-flex items-center gap-0.5 cursor-pointer shrink-0"
                  >
                    <span>Edit</span>
                    <ChevronRight className="w-4 h-4" strokeWidth={1.8} />
                  </button>
                </div>

                <div
                  className="flex items-baseline gap-5 sm:gap-9 pt-1"
                  aria-label="Countdown to next shift"
                >
                  {[
                    { val: nextShiftCountdown.days, unit: 'd' },
                    { val: nextShiftCountdown.hours, unit: 'h' },
                    { val: nextShiftCountdown.minutes, unit: 'm' },
                    { val: nextShiftCountdown.seconds, unit: 's' },
                  ].map((part) => (
                    <div key={part.unit} className="flex items-baseline gap-1">
                      <span className="font-display text-4xl sm:text-6xl font-bold tabular-nums tracking-tight text-slate-900 dark:text-white leading-none">
                        {String(part.val).padStart(2, '0')}
                      </span>
                      <span className="font-display text-base sm:text-xl font-medium text-slate-400 dark:text-slate-500">
                        {part.unit}
                      </span>
                    </div>
                  ))}
                </div>

                <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 tabular-nums">
                  {formatMinutesAsHours(summary.nextShift.paidMinutes)}
                  {summary.nextShift.unpaidBreakMinutes > 0
                    ? ` · ${summary.nextShift.unpaidBreakMinutes}m break`
                    : ''}
                  {summary.nextShift.dstDeltaMinutes !== 0
                    ? ` · Clock change (${
                        summary.nextShift.dstDeltaMinutes > 0
                          ? `+${formatMinutesAsHours(summary.nextShift.dstDeltaMinutes)}`
                          : `-${formatMinutesAsHours(Math.abs(summary.nextShift.dstDeltaMinutes))}`
                      })`
                    : ''}
                </p>
              </div>
            ) : nextCrewDuty.next && nextShiftCountdown ? (
              <div className="space-y-5">
                <div className="space-y-1">
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Next duty
                  </p>
                  <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                    <span className="text-amber-600 dark:text-amber-400">
                      {nextCrewDuty.next.shift.title}
                    </span>
                    <span className="text-base sm:text-lg font-medium text-slate-600 dark:text-slate-300 tabular-nums">
                      {formatUtcInHomeDateTime(nextCrewDuty.next.startMs, homeTz)} →{' '}
                      {formatUtcInHomeDateTime(nextCrewDuty.next.endMs, homeTz)}
                    </span>
                  </h1>
                </div>

                <div
                  className="flex items-baseline gap-5 sm:gap-9 pt-1"
                  aria-label="Countdown to next duty"
                >
                  {[
                    { val: nextShiftCountdown.days, unit: 'd' },
                    { val: nextShiftCountdown.hours, unit: 'h' },
                    { val: nextShiftCountdown.minutes, unit: 'm' },
                    { val: nextShiftCountdown.seconds, unit: 's' },
                  ].map((part) => (
                    <div key={part.unit} className="flex items-baseline gap-1">
                      <span className="font-display text-4xl sm:text-6xl font-bold tabular-nums tracking-tight text-slate-900 dark:text-white leading-none">
                        {String(part.val).padStart(2, '0')}
                      </span>
                      <span className="font-display text-base sm:text-xl font-medium text-slate-400 dark:text-slate-500">
                        {part.unit}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Next shift</p>
                <p className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                  No upcoming shifts
                </p>
              </div>
            )}
          </section>

          {/* 2. 7-DAY TIMELINE */}
          <section className="rounded-3xl border border-slate-200/80 dark:border-white/10 bg-white/95 dark:bg-[#0F1A2E]/95 p-5 sm:p-6 shadow-sm">
            <SevenDayTimeline
              rows={timelineRows}
              hasPartner={Boolean(partnership)}
              partnerFirstName={partnerFirstName}
              onInspectDate={onInspectDate}
              onOpenCalendar={() => onNavigate('schedule', 'calendar')}
            />
          </section>

          {/* 3. FOCUSED HIGHLIGHTS (MAX 2 RELEVANT CARDS + COMPACT STRIP) */}
          <div className="space-y-3">
            {(partnership || nextTrip) && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {partnership && (
                  <button
                    type="button"
                    onClick={() => onNavigate('together', 'plans')}
                    className="tap-press group rounded-3xl border border-teal-200/70 dark:border-teal-400/20 bg-white/95 dark:bg-[#0F1A2E]/95 p-4 text-left transition hover:border-teal-400/60 shadow-sm cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Heart className="h-4 w-4 text-teal-600 dark:text-teal-300 shrink-0" />
                        <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                          Next time together
                        </span>
                        <SharedBadge />
                      </div>
                      <ChevronRight className="h-4 w-4 text-slate-400 transition group-hover:translate-x-0.5" />
                    </div>
                    <p className="mt-2 font-display text-lg font-bold tabular-nums text-slate-900 dark:text-white truncate">
                      {nextTogether
                        ? nextTogether.isNow
                          ? `Now with ${partnerFirstName || 'partner'}`
                          : nextTogether.isFullDayOff
                            ? formatShortDate(nextTogether.date)
                            : `${formatShortDate(nextTogether.date)} · ${nextTogether.startTimeLabel}`
                        : partnerHasSchedule
                          ? 'Open Together'
                          : `Waiting for ${partnerFirstName || 'partner'}`}
                    </p>
                  </button>
                )}

                {nextTrip && (
                  <button
                    type="button"
                    onClick={() => onNavigate('time_off', 'trips')}
                    className="tap-press group rounded-3xl border border-amber-200/70 dark:border-amber-400/20 bg-white/95 dark:bg-[#0F1A2E]/95 p-4 text-left transition hover:border-amber-400/60 shadow-sm cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <Plane className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
                        <span className="text-xs font-semibold text-slate-600 dark:text-slate-300 truncate">
                          {nextTrip.title}
                        </span>
                        {nextTrip.isShared && <SharedBadge />}
                      </div>
                      <ChevronRight className="h-4 w-4 text-slate-400 transition group-hover:translate-x-0.5 shrink-0" />
                    </div>
                    <div className="mt-2 flex items-baseline justify-between gap-2">
                      <p className="font-display text-lg font-bold tabular-nums text-slate-900 dark:text-white">
                        {formatTripCountdownLabel(computeTripCountdown(nextTrip, summary.todayDate))}
                      </p>
                      {nextTrip.totalCount > 0 && (
                        <span className="text-xs tabular-nums text-slate-500 dark:text-slate-400">
                          {nextTrip.doneCount}/{nextTrip.totalCount} packed
                        </span>
                      )}
                    </div>
                  </button>
                )}
              </div>
            )}

            {/* Compact 3-Metric Strip */}
            <div className="grid grid-cols-3 rounded-3xl border border-slate-200/80 dark:border-white/10 bg-white/95 dark:bg-[#0F1A2E]/95 divide-x divide-slate-200/70 dark:divide-white/[0.07] shadow-sm overflow-hidden">
              <button
                type="button"
                onClick={() => onNavigate('time_off', 'leave')}
                className="tap-press p-4 text-left hover:bg-slate-50 dark:hover:bg-white/[0.03] cursor-pointer"
              >
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Leave left
                </p>
                <p className="mt-1 font-display text-xl font-bold tabular-nums text-slate-900 dark:text-white">
                  {leaveSummary.remaining}
                  <span className="ml-1 text-xs font-medium text-slate-500 dark:text-slate-400">
                    {leaveSummary.unit === 'hours' ? 'h' : 'd'}
                  </span>
                </p>
              </button>

              <button
                type="button"
                onClick={() => onNavigate('you', 'wellbeing')}
                className="tap-press p-4 text-left hover:bg-slate-50 dark:hover:bg-white/[0.03] cursor-pointer"
              >
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  7d sleep
                </p>
                <p className="mt-1 font-display text-xl font-bold tabular-nums text-slate-900 dark:text-white">
                  {avgSleep7d !== null ? `${avgSleep7d}h` : '—'}
                </p>
              </button>

              <button
                type="button"
                onClick={() => onNavigate('you', 'life')}
                className="tap-press p-4 text-left hover:bg-slate-50 dark:hover:bg-white/[0.03] cursor-pointer"
              >
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Open tasks
                </p>
                <p className="mt-1 font-display text-xl font-bold tabular-nums text-slate-900 dark:text-white">
                  {openTasksCount}
                </p>
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
