import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarPlus,
  Check,
  ChevronRight,
  Repeat,
  Upload,
  WifiOff,
} from 'lucide-react';
import type {
  DayOverride,
  ManualShift,
  NavSection,
  PartnerAvailability,
  PartnerShift,
  Partnership,
  RotaConfig,
  RotaPattern,
  ShiftType,
} from '../types';
import {
  computeDashboardSummary,
  formatCountdownParts,
  formatMinutesAsHours,
} from '../utils/rotaEngine';
import {
  buildSevenDayTimeline,
  findUpcomingDaysOffRuns,
} from '../utils/timelineMath';
import {
  computeTogetherInsights,
  extractAvailabilityBuffers,
  formatUtcInHomeDateTime,
  parseUtcOrLocalTimestamp,
} from '../utils/togetherEngine';
import { SevenDayTimeline } from './SevenDayTimeline';

interface Props {
  displayName: string;
  myAvailability: PartnerAvailability | null;
  shiftTypes: ShiftType[];
  rotaConfig: RotaConfig | null;
  rotaPatterns: RotaPattern[];
  dayOverrides: DayOverride[];
  manualShifts: ManualShift[];
  myPartnerShifts: PartnerShift[];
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
  onNavigate: (section: NavSection) => void;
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

function formatRangeDates(startIso: string, endIso: string): string {
  if (startIso === endIso) return formatShortDate(startIso);
  return `${formatShortDate(startIso)} – ${formatShortDate(endIso)}`;
}

function formatRelativeStart(startsInDays: number, isCurrent: boolean): string {
  if (isCurrent) return 'Now';
  if (startsInDays === 1) return 'Tomorrow';
  return `In ${startsInDays} days`;
}

export const DashboardView: React.FC<Props> = ({
  myAvailability,
  shiftTypes,
  rotaConfig,
  rotaPatterns,
  dayOverrides,
  manualShifts,
  myPartnerShifts,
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
  // Neither onboarding option is pre-selected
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
        rotaPatterns
      ),
    [nowMs, rotaConfig, shiftTypes, dayOverrides, manualShifts, rotaPatterns]
  );

  const partnerFirstName = useMemo(
    () => (partnerDisplayName ? partnerDisplayName.trim().split(/\s+/)[0] : null),
    [partnerDisplayName]
  );

  const partnerHasSchedule = Boolean(
    ((partnerRotaConfig && partnerRotaConfig.cycleDays.length > 0) ||
      partnerRotaPatterns.length > 0) &&
      partnerShiftTypes.length > 0 ||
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
        myBuffers,
        highlightShift: highlightShift
          ? {
              date: highlightShift.date,
              startUtcMs: highlightShift.startUtcMs,
              endUtcMs: highlightShift.endUtcMs,
            }
          : null,
        hasPartner: Boolean(partnership),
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
      myBuffers,
      highlightShift,
      partnership,
      partnerRotaConfig,
      partnerRotaPatterns,
      partnerShiftTypes,
      partnerManualShifts,
      partnerShifts,
      partnerBuffers,
    ]
  );

  const upcomingDaysOffRuns = useMemo(
    () =>
      findUpcomingDaysOffRuns(
        nowMs,
        rotaConfig,
        shiftTypes,
        dayOverrides,
        manualShifts,
        3,
        60,
        rotaPatterns
      ),
    [nowMs, rotaConfig, shiftTypes, dayOverrides, manualShifts, rotaPatterns]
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
  const togetherCountdown = nextTogether
    ? formatCountdownParts(nextTogether.isNow ? nextTogether.remainingMs : nextTogether.startsInMs)
    : null;

  const statusLabel =
    summary.currentStatus === 'on_shift' || nextCrewDuty.active
      ? nextCrewDuty.active?.shift.isAwayFromHome || nextCrewDuty.active?.shift.kind === 'trip'
        ? 'Away on trip'
        : 'On shift'
      : summary.currentStatus === 'on_leave'
        ? summary.todayDay?.isSickness
          ? 'Sickness'
          : 'On leave'
        : 'Off duty';

  return (
    <div className="space-y-8 sm:space-y-10">
      {/* Minimal Top Context Row + Single Warm Amber Main Action */}
      <div className="flex items-center justify-between gap-4">
        <p className="text-sm text-slate-500 dark:text-slate-400 tabular-nums truncate">
          <span className="text-[#0F172A] dark:text-[#F1F4F8] font-medium">
            {formatShortDate(summary.todayDate)}
          </span>
          <span aria-hidden="true"> · </span>
          <span
            className={
              summary.currentStatus === 'off'
                ? 'text-teal-700 dark:text-teal-300'
                : summary.currentStatus === 'on_shift'
                  ? 'text-amber-700 dark:text-amber-400'
                  : 'text-slate-600 dark:text-slate-300'
            }
          >
            {statusLabel}
          </span>
        </p>

        {hasAnySchedule && (
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={!isOnline}
              onClick={() => onOpenRosterImport('screenshot')}
              className="tap-press min-h-[44px] px-3.5 rounded-xl border border-slate-900/10 dark:border-white/10 bg-white dark:bg-[#111B2E] text-[#0F172A] dark:text-[#F1F4F8] text-sm font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              <Upload className="w-4 h-4 text-teal-600 dark:text-teal-400" strokeWidth={1.8} />
              <span>Import</span>
            </button>
            <button
              type="button"
              disabled={!isOnline}
              onClick={() => onOpenQuickAdd()}
              className="tap-press min-h-[44px] px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-[#0B1220] text-sm font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              <CalendarPlus className="w-4 h-4" strokeWidth={1.9} />
              <span>Add shifts</span>
            </button>
          </div>
        )}
      </div>

      {/* Offline Notice (only when offline) */}
      {!isOnline && (
        <div className="flex items-center gap-2.5 text-xs sm:text-sm text-slate-600 dark:text-slate-300 py-2 border-y border-slate-900/[0.07] dark:border-white/[0.07]">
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

      {/* Clash Alert (only when real overlaps exist) */}
      {summary.upcomingClashes.length > 0 && (
        <div
          role="alert"
          className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-4 py-3 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2.5 text-xs sm:text-sm text-rose-900 dark:text-rose-200 min-w-0">
            <AlertTriangle className="w-4 h-4 shrink-0 text-rose-500" strokeWidth={1.75} />
            <span className="truncate tabular-nums">
              {summary.upcomingClashes.length}{' '}
              {summary.upcomingClashes.length === 1 ? 'shift clash' : 'shift clashes'} · first on{' '}
              {formatShortDate(summary.upcomingClashes[0].date)}
            </span>
          </div>
          <button
            type="button"
            onClick={() => onInspectDate(summary.upcomingClashes[0].date)}
            className="tap-press min-h-[40px] px-3 rounded-lg text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-500/10 cursor-pointer whitespace-nowrap shrink-0"
          >
            Review
          </button>
        </div>
      )}

      {/* NEW USER ONBOARDING (plain, calm, neither option pre-selected) */}
      {!hasAnySchedule ? (
        <section className="space-y-6 pt-2">
          <h1
            className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#0F172A] dark:text-[#F1F4F8]"
            style={{ textWrap: 'balance' }}
          >
            How do your shifts work?
          </h1>

          <div
            className="grid grid-cols-1 sm:grid-cols-2 gap-3"
            role="radiogroup"
            aria-label="Schedule style"
          >
            <button
              type="button"
              role="radio"
              aria-checked={onboardingChoice === 'pattern'}
              onClick={() => setOnboardingChoice('pattern')}
              className={`tap-press min-h-[104px] p-5 rounded-2xl border text-left flex flex-col justify-between gap-3 cursor-pointer ${
                onboardingChoice === 'pattern'
                  ? 'border-amber-500/70 bg-amber-500/[0.08]'
                  : 'border-slate-900/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111B2E]'
              }`}
            >
              <div className="flex items-center justify-between">
                <Repeat
                  className={`w-5 h-5 ${
                    onboardingChoice === 'pattern'
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                  strokeWidth={1.75}
                />
                <span
                  className={`w-5 h-5 rounded-full border flex items-center justify-center ${
                    onboardingChoice === 'pattern'
                      ? 'border-amber-500 bg-amber-500 text-[#0B1220]'
                      : 'border-slate-300 dark:border-slate-600'
                  }`}
                >
                  {onboardingChoice === 'pattern' && <Check className="w-3.5 h-3.5" strokeWidth={2.5} />}
                </span>
              </div>
              <div>
                <p className="text-base font-semibold text-[#0F172A] dark:text-[#F1F4F8]">
                  I work a repeating pattern
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  4 on 4 off, 6 on 3 off, 5 on 2 off, 2-2-3, or custom.
                </p>
              </div>
            </button>

            <button
              type="button"
              role="radio"
              aria-checked={onboardingChoice === 'vary'}
              onClick={() => setOnboardingChoice('vary')}
              className={`tap-press min-h-[104px] p-5 rounded-2xl border text-left flex flex-col justify-between gap-3 cursor-pointer ${
                onboardingChoice === 'vary'
                  ? 'border-amber-500/70 bg-amber-500/[0.08]'
                  : 'border-slate-900/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111B2E]'
              }`}
            >
              <div className="flex items-center justify-between">
                <CalendarPlus
                  className={`w-5 h-5 ${
                    onboardingChoice === 'vary'
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                  strokeWidth={1.75}
                />
                <span
                  className={`w-5 h-5 rounded-full border flex items-center justify-center ${
                    onboardingChoice === 'vary'
                      ? 'border-amber-500 bg-amber-500 text-[#0B1220]'
                      : 'border-slate-300 dark:border-slate-600'
                  }`}
                >
                  {onboardingChoice === 'vary' && <Check className="w-3.5 h-3.5" strokeWidth={2.5} />}
                </span>
              </div>
              <div>
                <p className="text-base font-semibold text-[#0F172A] dark:text-[#F1F4F8]">
                  My shifts vary
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Add one-off, overnight, or multiple shifts on any day.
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
                className="tap-press w-full sm:w-auto min-h-[48px] px-6 rounded-xl bg-amber-500 hover:bg-amber-400 text-[#0B1220] text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <Repeat className="w-4 h-4" strokeWidth={1.9} />
                <span>Set up a repeating pattern</span>
              </button>
            )}

            {onboardingChoice === 'vary' && (
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  disabled={!isOnline}
                  onClick={() => onOpenQuickAdd()}
                  className="tap-press w-full sm:w-auto min-h-[48px] px-6 rounded-xl bg-amber-500 hover:bg-amber-400 text-[#0B1220] text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <CalendarPlus className="w-4 h-4" strokeWidth={1.9} />
                  <span>Add shifts</span>
                </button>
                <button
                  type="button"
                  disabled={!isOnline}
                  onClick={() => onOpenRosterImport('screenshot')}
                  className="tap-press w-full sm:w-auto min-h-[48px] px-5 rounded-xl border border-slate-900/10 dark:border-white/10 bg-white dark:bg-[#111B2E] text-[#0F172A] dark:text-[#F1F4F8] text-sm font-medium inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <Upload className="w-4 h-4 text-teal-600 dark:text-teal-400" strokeWidth={1.8} />
                  <span>Import screenshot or .ics</span>
                </button>
              </div>
            )}
          </div>
        </section>
      ) : (
        <>
          {/* =============================================================== */}
          {/* 1. NEXT SHIFT WITH COUNTDOWN                                    */}
          {/* =============================================================== */}
          <section aria-label="Next shift" className="space-y-5">
            {/* Active Shift Line (shown cleanly above if currently on shift) */}
            {summary.activeShift && activeRemaining && (
              <div className="flex flex-wrap items-baseline justify-between gap-2 pb-4 border-b border-slate-900/[0.07] dark:border-white/[0.07]">
                <p className="text-sm text-slate-600 dark:text-slate-300 tabular-nums">
                  <span className="font-semibold text-amber-700 dark:text-amber-400">
                    On shift now
                  </span>
                  <span aria-hidden="true"> · </span>
                  <span className="font-medium text-[#0F172A] dark:text-[#F1F4F8]">
                    {summary.activeShift.label}
                  </span>
                  <span aria-hidden="true"> · </span>
                  <span>
                    {summary.activeShift.startTime}–{summary.activeShift.endTime}
                    {summary.activeShift.crossesMidnight ? ' (+1d)' : ''}
                  </span>
                </p>
                <p className="text-sm font-semibold tabular-nums text-amber-700 dark:text-amber-400">
                  Ends in {activeRemaining.compact}
                </p>
              </div>
            )}

            {summary.nextShift && nextShiftCountdown ? (
              <div className="space-y-4">
                <div className="flex items-baseline justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <p className="text-sm text-slate-500 dark:text-slate-400">Next shift</p>
                    <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-[#0F172A] dark:text-[#F1F4F8] flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                      <span className="text-amber-700 dark:text-amber-400">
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
                    className="tap-press min-h-[44px] px-2 -mr-2 rounded-xl text-sm font-medium text-slate-500 dark:text-slate-400 hover:text-[#0F172A] dark:hover:text-[#F1F4F8] inline-flex items-center gap-0.5 cursor-pointer shrink-0"
                  >
                    <span>Edit</span>
                    <ChevronRight className="w-4 h-4" strokeWidth={1.75} />
                  </button>
                </div>

                {/* Open, Aligned Tabular Countdown (no boxed tiles) */}
                <div
                  className="flex items-baseline gap-5 sm:gap-8 pt-1"
                  aria-label="Countdown to next shift"
                >
                  {[
                    { val: nextShiftCountdown.days, unit: 'd' },
                    { val: nextShiftCountdown.hours, unit: 'h' },
                    { val: nextShiftCountdown.minutes, unit: 'm' },
                    { val: nextShiftCountdown.seconds, unit: 's' },
                  ].map((part) => (
                    <div key={part.unit} className="flex items-baseline gap-1">
                      <span className="text-4xl sm:text-5xl font-semibold tabular-nums tracking-tight text-[#0F172A] dark:text-[#F1F4F8] leading-none">
                        {String(part.val).padStart(2, '0')}
                      </span>
                      <span className="text-base sm:text-lg font-normal text-slate-400 dark:text-slate-500">
                        {part.unit}
                      </span>
                    </div>
                  ))}
                </div>

                {/* Quiet Metadata + Optional Next Free Together Line */}
                <div className="space-y-2 pt-0.5">
                  <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 tabular-nums">
                    {formatMinutesAsHours(summary.nextShift.paidMinutes)} paid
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

                  {partnership && (
                    <button
                      type="button"
                      onClick={() => onNavigate('together')}
                      className="tap-press min-h-[44px] -ml-2 px-2 rounded-xl text-left inline-flex items-center gap-1.5 text-sm text-teal-700 dark:text-teal-300 hover:bg-teal-500/[0.08] cursor-pointer"
                    >
                      {nextTogether && togetherCountdown ? (
                        <span className="tabular-nums">
                          <span className="font-medium">
                            {nextTogether.isNow
                              ? `Free with ${partnerFirstName || 'partner'} now`
                              : `Next free with ${partnerFirstName || 'partner'}`}
                          </span>
                          <span aria-hidden="true"> · </span>
                          <span>
                            {nextTogether.isFullDayOff
                              ? `${formatShortDate(nextTogether.date)}, all day`
                              : `${formatShortDate(nextTogether.date)}, ${nextTogether.startTimeLabel}–${nextTogether.endTimeLabel}`}
                          </span>
                        </span>
                      ) : (
                        <span>
                          {partnerHasSchedule
                            ? `No shared free time in the next 30 days`
                            : `Waiting for ${partnerFirstName || 'partner'}’s schedule`}
                        </span>
                      )}
                      <ChevronRight className="w-4 h-4 shrink-0 opacity-75" strokeWidth={1.75} />
                    </button>
                  )}
                </div>
              </div>
            ) : nextCrewDuty.next && nextShiftCountdown ? (
              <div className="space-y-4">
                <div className="space-y-1">
                  <p className="text-sm text-slate-500 dark:text-slate-400">
                    {nextCrewDuty.next.shift.kind === 'trip' || nextCrewDuty.next.shift.isAwayFromHome
                      ? 'Next trip'
                      : 'Next duty'}
                  </p>
                  <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-[#0F172A] dark:text-[#F1F4F8] flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                    <span className="text-amber-700 dark:text-amber-400">
                      {nextCrewDuty.next.shift.title}
                    </span>
                    <span className="text-base sm:text-lg font-medium text-slate-600 dark:text-slate-300 tabular-nums">
                      {formatUtcInHomeDateTime(nextCrewDuty.next.startMs, homeTz)} →{' '}
                      {formatUtcInHomeDateTime(nextCrewDuty.next.endMs, homeTz)}
                    </span>
                  </h1>
                </div>

                <div
                  className="flex items-baseline gap-5 sm:gap-8 pt-1"
                  aria-label="Countdown to next duty"
                >
                  {[
                    { val: nextShiftCountdown.days, unit: 'd' },
                    { val: nextShiftCountdown.hours, unit: 'h' },
                    { val: nextShiftCountdown.minutes, unit: 'm' },
                    { val: nextShiftCountdown.seconds, unit: 's' },
                  ].map((part) => (
                    <div key={part.unit} className="flex items-baseline gap-1">
                      <span className="text-4xl sm:text-5xl font-semibold tabular-nums tracking-tight text-[#0F172A] dark:text-[#F1F4F8] leading-none">
                        {String(part.val).padStart(2, '0')}
                      </span>
                      <span className="text-base sm:text-lg font-normal text-slate-400 dark:text-slate-500">
                        {part.unit}
                      </span>
                    </div>
                  ))}
                </div>

                {partnership && (
                  <button
                    type="button"
                    onClick={() => onNavigate('together')}
                    className="tap-press min-h-[44px] -ml-2 px-2 rounded-xl text-left inline-flex items-center gap-1.5 text-sm text-teal-700 dark:text-teal-300 hover:bg-teal-500/[0.08] cursor-pointer"
                  >
                    {nextTogether && togetherCountdown ? (
                      <span className="tabular-nums">
                        <span className="font-medium">
                          {nextTogether.isNow
                            ? `Free with ${partnerFirstName || 'partner'} now`
                            : `Next free with ${partnerFirstName || 'partner'}`}
                        </span>
                        <span aria-hidden="true"> · </span>
                        <span>
                          {nextTogether.isFullDayOff
                            ? `${formatShortDate(nextTogether.date)}, all day`
                            : `${formatShortDate(nextTogether.date)}, ${nextTogether.startTimeLabel}–${nextTogether.endTimeLabel}`}
                        </span>
                      </span>
                    ) : (
                      <span>
                        {partnerHasSchedule
                          ? `No shared free time in the next 30 days`
                          : `Waiting for ${partnerFirstName || 'partner'}’s schedule`}
                      </span>
                    )}
                    <ChevronRight className="w-4 h-4 shrink-0 opacity-75" strokeWidth={1.75} />
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                <p className="text-sm text-slate-500 dark:text-slate-400">Next shift</p>
                <p className="text-2xl font-semibold tracking-tight text-[#0F172A] dark:text-[#F1F4F8]">
                  No upcoming shifts
                </p>
                {!rotaConfig && (
                  <button
                    type="button"
                    disabled={!isOnline}
                    onClick={onOpenPatternBuilder}
                    className="tap-press min-h-[44px] px-4 rounded-xl bg-slate-900/[0.06] dark:bg-white/[0.08] text-sm font-medium text-[#0F172A] dark:text-[#F1F4F8] inline-flex items-center gap-2 cursor-pointer disabled:opacity-40"
                  >
                    <Repeat className="w-4 h-4" strokeWidth={1.75} />
                    <span>Set up a repeating pattern</span>
                  </button>
                )}
              </div>
            )}
          </section>

          {/* =============================================================== */}
          {/* 2. SIGNATURE 7-DAY REAL-TIME TIMELINE                           */}
          {/* =============================================================== */}
          <div className="pt-8 border-t border-slate-900/[0.07] dark:border-white/[0.07]">
            <SevenDayTimeline
              rows={timelineRows}
              hasPartner={Boolean(partnership)}
              partnerFirstName={partnerFirstName}
              onInspectDate={onInspectDate}
              onOpenCalendar={() => onNavigate('calendar')}
            />
          </div>

          {/* =============================================================== */}
          {/* 3. UPCOMING DAYS OFF                                            */}
          {/* =============================================================== */}
          <section
            aria-label="Upcoming days off"
            className="pt-8 border-t border-slate-900/[0.07] dark:border-white/[0.07] space-y-4"
          >
            <h2 className="text-base sm:text-lg font-semibold tracking-tight text-[#0F172A] dark:text-[#F1F4F8]">
              Upcoming days off
            </h2>

            {upcomingDaysOffRuns.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400">
                No days off scheduled in the next 60 days.
              </p>
            ) : (
              <div className="divide-y divide-slate-900/[0.06] dark:divide-white/[0.06]">
                {upcomingDaysOffRuns.map((run, idx) => {
                  const isFirst = idx === 0;
                  return (
                    <button
                      key={run.startDate}
                      type="button"
                      onClick={() => onInspectDate(run.startDate)}
                      className="tap-press w-full min-h-[56px] py-3.5 flex items-center justify-between gap-4 text-left cursor-pointer rounded-xl -mx-2 px-2 hover:bg-slate-900/[0.03] dark:hover:bg-white/[0.03]"
                    >
                      <div className="flex items-baseline gap-4 min-w-0">
                        <span
                          className={`tabular-nums shrink-0 ${
                            isFirst
                              ? 'text-2xl sm:text-3xl font-semibold text-teal-700 dark:text-teal-300'
                              : 'text-lg font-semibold text-teal-700/80 dark:text-teal-300/80'
                          }`}
                        >
                          {run.lengthDays}{' '}
                          <span className="text-sm font-medium">
                            {run.lengthDays === 1 ? 'day' : 'days'}
                          </span>
                        </span>

                        <span className="text-sm font-medium text-[#0F172A] dark:text-[#F1F4F8] tabular-nums truncate">
                          {formatRangeDates(run.startDate, run.endDate)}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0 text-xs sm:text-sm text-slate-500 dark:text-slate-400 tabular-nums">
                        <span>{formatRelativeStart(run.startsInDays, run.isCurrent)}</span>
                        <ChevronRight className="w-4 h-4 opacity-60" strokeWidth={1.75} />
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
};
