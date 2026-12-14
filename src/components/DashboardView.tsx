import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CalendarDays,
  CalendarPlus,
  Check,
  Clock,
  Repeat,
  Users,
  WifiOff,
} from 'lucide-react';
import type {
  DayOverride,
  ManualShift,
  NavSection,
  PartnerAvailability,
  PartnerShift,
  Partnership,
  ResolvedRotaDay,
  RotaConfig,
  ShiftType,
} from '../types';
import {
  computeDashboardSummary,
  computeNextTogetherWindow,
  formatCountdownParts,
  formatMinutesAsHours,
} from '../utils/rotaEngine';
import { getShiftColorStyle } from '../utils/shiftColors';

interface Props {
  displayName: string;
  shiftTypes: ShiftType[];
  rotaConfig: RotaConfig | null;
  dayOverrides: DayOverride[];
  manualShifts: ManualShift[];
  myPartnerShifts: PartnerShift[];
  partnership: Partnership | null;
  partnerDisplayName: string | null;
  partnerAvailability: PartnerAvailability | null;
  partnerShiftTypes: ShiftType[];
  partnerRotaConfig: RotaConfig | null;
  partnerManualShifts: ManualShift[];
  partnerShifts: PartnerShift[];
  isOnline: boolean;
  offlineSavedAt: string | null;
  onNavigate: (section: NavSection) => void;
  onInspectDate: (dateIso: string) => void;
  onOpenQuickAdd: (initialDate?: string) => void;
  onOpenPatternBuilder: () => void;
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

function formatWeekdayOnly(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    timeZone: 'UTC',
  }).format(dt);
}

function formatDayNumber(iso: string): string {
  return String(Number(iso.split('-')[2]));
}

function formatOverrideLabel(day: ResolvedRotaDay): string | null {
  if (!day.isOverridden || !day.overrideType) return null;
  switch (day.overrideType) {
    case 'swap':
      return 'Swapped';
    case 'sickness':
      return 'Sickness';
    case 'annual_leave':
      return 'Annual Leave';
    case 'overtime':
      return 'Overtime';
  }
}

export const DashboardView: React.FC<Props> = ({
  displayName,
  shiftTypes,
  rotaConfig,
  dayOverrides,
  manualShifts,
  myPartnerShifts,
  partnership,
  partnerDisplayName,
  partnerAvailability,
  partnerShiftTypes,
  partnerRotaConfig,
  partnerManualShifts,
  partnerShifts,
  isOnline,
  offlineSavedAt,
  onNavigate,
  onInspectDate,
  onOpenQuickAdd,
  onOpenPatternBuilder,
}) => {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  // Neither onboarding option is pre-selected
  const [onboardingChoice, setOnboardingChoice] = useState<'pattern' | 'vary' | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const summary = useMemo(
    () => computeDashboardSummary(nowMs, rotaConfig, shiftTypes, dayOverrides, manualShifts),
    [nowMs, rotaConfig, shiftTypes, dayOverrides, manualShifts]
  );

  const partnerHasSchedule = Boolean(
    (partnerRotaConfig && partnerRotaConfig.cycleDays.length > 0 && partnerShiftTypes.length > 0) ||
      partnerManualShifts.length > 0 ||
      partnerShifts.length > 0
  );

  const nextTogether = useMemo(() => {
    if (!partnership || !partnerHasSchedule) return null;
    return computeNextTogetherWindow(
      nowMs,
      {
        rotaConfig,
        shiftTypes,
        dayOverrides,
        manualShifts,
        partnerShifts: myPartnerShifts,
      },
      {
        rotaConfig: partnerRotaConfig,
        shiftTypes: partnerShiftTypes,
        manualShifts: partnerManualShifts,
        partnerShifts,
      },
      30
    );
  }, [
    partnership,
    partnerHasSchedule,
    nowMs,
    rotaConfig,
    shiftTypes,
    dayOverrides,
    manualShifts,
    myPartnerShifts,
    partnerRotaConfig,
    partnerShiftTypes,
    partnerManualShifts,
    partnerShifts,
  ]);

  const activeRemaining =
    summary.activeShiftRemainingMs !== null
      ? formatCountdownParts(summary.activeShiftRemainingMs)
      : null;
  const nextShiftCountdown =
    summary.nextShiftStartsInMs !== null
      ? formatCountdownParts(summary.nextShiftStartsInMs)
      : null;
  const togetherCountdown = nextTogether
    ? formatCountdownParts(nextTogether.isNow ? nextTogether.remainingMs : nextTogether.startsInMs)
    : null;

  const statusLabel =
    summary.currentStatus === 'on_shift'
      ? 'On shift'
      : summary.currentStatus === 'on_leave'
        ? summary.todayDay?.isSickness
          ? 'On leave · Sickness'
          : 'On leave'
        : 'Off duty';

  return (
    <div className="space-y-5">
      {/* Compact Header */}
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {formatShortDate(summary.todayDate)} · {summary.timeZone}
          </p>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-slate-50 mt-0.5 truncate">
            {displayName.split(' ')[0]}
          </h1>
        </div>

        {summary.hasAnySchedule && (
          <button
            type="button"
            disabled={!isOnline}
            onClick={() => onOpenQuickAdd()}
            className="min-h-[44px] px-4 rounded-2xl bg-amber-500 hover:bg-amber-400 active:scale-[0.98] text-slate-950 text-sm font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            <CalendarPlus className="w-4 h-4" />
            <span>Add shifts</span>
          </button>
        )}
      </div>

      {/* Offline Saved-Rota Indicator */}
      {!isOnline && (
        <div className="rounded-2xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 flex items-center gap-2.5 text-xs sm:text-sm text-amber-900 dark:text-amber-200">
          <WifiOff className="w-4 h-4 shrink-0 text-amber-500" />
          <span>
            Viewing saved schedule offline
            {offlineSavedAt
              ? ` · Last synced ${new Date(offlineSavedAt).toLocaleString('en-GB', {
                  day: 'numeric',
                  month: 'short',
                  hour: '2-digit',
                  minute: '2-digit',
                })}`
              : ''}
          </span>
        </div>
      )}

      {/* Upcoming Clash Alert */}
      {summary.upcomingClashes.length > 0 && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-start sm:items-center gap-2.5 text-xs sm:text-sm text-rose-900 dark:text-rose-200">
            <AlertTriangle className="w-4 h-4 shrink-0 text-rose-500 mt-0.5 sm:mt-0" />
            <span>
              <strong>
                {summary.upcomingClashes.length}{' '}
                {summary.upcomingClashes.length === 1 ? 'shift clash' : 'shift clashes'}
              </strong>{' '}
              ahead (first on{' '}
              <span className="font-mono-tabular font-semibold">
                {formatShortDate(summary.upcomingClashes[0].date)}
              </span>
              ). Manual shifts are kept safe.
            </span>
          </div>
          <button
            type="button"
            onClick={() => onInspectDate(summary.upcomingClashes[0].date)}
            className="min-h-[40px] px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold shrink-0 cursor-pointer whitespace-nowrap"
          >
            Review clash
          </button>
        </div>
      )}

      {/* NEW USER ONBOARDING: Two equal choices, neither pre-selected */}
      {!summary.hasAnySchedule ? (
        <section className="rounded-3xl border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-[#111726] p-6 sm:p-8 space-y-6">
          <div className="space-y-1.5">
            <h2
              className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-slate-50"
              style={{ textWrap: 'balance' }}
            >
              How do your shifts work?
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              Choose how to start. You can always combine both later.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5" role="radiogroup" aria-label="Schedule style">
            <button
              type="button"
              role="radio"
              aria-checked={onboardingChoice === 'pattern'}
              onClick={() => setOnboardingChoice('pattern')}
              className={`min-h-[120px] p-5 rounded-2xl border text-left flex flex-col justify-between gap-3 transition-all cursor-pointer ${
                onboardingChoice === 'pattern'
                  ? 'border-amber-500 bg-amber-500/10 ring-1 ring-amber-500'
                  : 'border-slate-200 dark:border-white/[0.08] bg-slate-50/70 dark:bg-[#171F33] hover:border-slate-300 dark:hover:border-white/[0.18]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <Repeat
                  className={`w-5 h-5 ${
                    onboardingChoice === 'pattern'
                      ? 'text-amber-500'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                />
                <span
                  className={`w-5 h-5 rounded-full border flex items-center justify-center ${
                    onboardingChoice === 'pattern'
                      ? 'border-amber-500 bg-amber-500 text-slate-950'
                      : 'border-slate-300 dark:border-slate-600'
                  }`}
                >
                  {onboardingChoice === 'pattern' && <Check className="w-3.5 h-3.5" />}
                </span>
              </div>
              <div>
                <p className="text-base font-bold text-slate-900 dark:text-slate-50">
                  I work a repeating pattern
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                  Pick from presets like 4 on 4 off, 6 on 3 off, 5 on 2 off, 2-2-3, or build any
                  custom cycle.
                </p>
              </div>
            </button>

            <button
              type="button"
              role="radio"
              aria-checked={onboardingChoice === 'vary'}
              onClick={() => setOnboardingChoice('vary')}
              className={`min-h-[120px] p-5 rounded-2xl border text-left flex flex-col justify-between gap-3 transition-all cursor-pointer ${
                onboardingChoice === 'vary'
                  ? 'border-amber-500 bg-amber-500/10 ring-1 ring-amber-500'
                  : 'border-slate-200 dark:border-white/[0.08] bg-slate-50/70 dark:bg-[#171F33] hover:border-slate-300 dark:hover:border-white/[0.18]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <CalendarPlus
                  className={`w-5 h-5 ${
                    onboardingChoice === 'vary'
                      ? 'text-amber-500'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                />
                <span
                  className={`w-5 h-5 rounded-full border flex items-center justify-center ${
                    onboardingChoice === 'vary'
                      ? 'border-amber-500 bg-amber-500 text-slate-950'
                      : 'border-slate-300 dark:border-slate-600'
                  }`}
                >
                  {onboardingChoice === 'vary' && <Check className="w-3.5 h-3.5" />}
                </span>
              </div>
              <div>
                <p className="text-base font-bold text-slate-900 dark:text-slate-50">
                  My shifts vary
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                  Add one-off shifts, overnights, split days, or several irregular days quickly on
                  any date.
                </p>
              </div>
            </button>
          </div>

          <div className="pt-1 flex flex-col sm:flex-row sm:items-center gap-3">
            {onboardingChoice === 'pattern' && (
              <button
                type="button"
                disabled={!isOnline}
                onClick={onOpenPatternBuilder}
                className="w-full sm:w-auto min-h-[48px] px-6 rounded-2xl bg-amber-500 hover:bg-amber-400 active:scale-[0.98] text-slate-950 text-sm font-bold inline-flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-50"
              >
                <Repeat className="w-4 h-4" />
                <span>Set up a repeating pattern</span>
              </button>
            )}

            {onboardingChoice === 'vary' && (
              <button
                type="button"
                disabled={!isOnline}
                onClick={() => onOpenQuickAdd()}
                className="w-full sm:w-auto min-h-[48px] px-6 rounded-2xl bg-amber-500 hover:bg-amber-400 active:scale-[0.98] text-slate-950 text-sm font-bold inline-flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-50"
              >
                <CalendarPlus className="w-4 h-4" />
                <span>Add shifts</span>
              </button>
            )}

            {onboardingChoice === null && (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Select an option above to continue.
              </p>
            )}
          </div>
        </section>
      ) : (
        <>
          {/* TOP HERO CARD: NEXT SHIFT & LIVE COUNTDOWN */}
          <section className="rounded-3xl border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-[#111726] p-5 sm:p-7 space-y-5">
            {/* Active Shift Strip when currently on shift */}
            {summary.activeShift && activeRemaining && (
              <div className="pb-4 border-b border-slate-200/70 dark:border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    className={`px-3 py-1 rounded-xl border text-xs font-bold shrink-0 ${
                      getShiftColorStyle(summary.activeShift.color).cellBg
                    } ${getShiftColorStyle(summary.activeShift.color).cellBorder} ${
                      getShiftColorStyle(summary.activeShift.color).codeText
                    }`}
                  >
                    {summary.activeShift.label}
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-900 dark:text-slate-50">
                      On shift now
                    </p>
                    <p className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400">
                      {summary.activeShift.startTime}–{summary.activeShift.endTime}
                      {summary.activeShift.crossesMidnight ? ' (+1d)' : ''} ·{' '}
                      {formatMinutesAsHours(summary.activeShift.paidMinutes)} paid
                    </p>
                  </div>
                </div>
                <div className="sm:text-right">
                  <p className="text-xs text-slate-500 dark:text-slate-400">Ends in</p>
                  <p className="text-2xl font-extrabold font-mono-tabular text-amber-600 dark:text-amber-400 leading-tight">
                    {activeRemaining.compact}
                  </p>
                </div>
              </div>
            )}

            {/* Primary Focal Anchor: Next Shift + Big Countdown Numbers */}
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 inline-flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-amber-500" />
                  <span>Next shift</span>
                </span>
                {summary.nextShift && (
                  <button
                    type="button"
                    onClick={() => onInspectDate(summary.nextShift!.date)}
                    className="text-xs font-semibold text-amber-600 dark:text-amber-400 hover:underline cursor-pointer"
                  >
                    Details
                  </button>
                )}
              </div>

              {summary.nextShift && nextShiftCountdown ? (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center gap-3">
                    <span
                      className={`px-3 py-1 rounded-xl border text-sm font-bold ${
                        getShiftColorStyle(summary.nextShift.color).cellBg
                      } ${getShiftColorStyle(summary.nextShift.color).cellBorder} ${
                        getShiftColorStyle(summary.nextShift.color).codeText
                      }`}
                    >
                      {summary.nextShift.label}
                    </span>
                    <span className="text-sm sm:text-base font-semibold text-slate-700 dark:text-slate-200 font-mono-tabular">
                      {formatShortDate(summary.nextShift.date)} · {summary.nextShift.startTime}–
                      {summary.nextShift.endTime}
                      {summary.nextShift.crossesMidnight ? ' (+1d)' : ''}
                    </span>
                  </div>

                  {/* Large Clear Tabular Countdown */}
                  <div className="grid grid-cols-4 gap-2 sm:gap-3 max-w-md">
                    {[
                      { val: nextShiftCountdown.days, unit: 'days' },
                      { val: nextShiftCountdown.hours, unit: 'hrs' },
                      { val: nextShiftCountdown.minutes, unit: 'min' },
                      { val: nextShiftCountdown.seconds, unit: 'sec' },
                    ].map((part) => (
                      <div
                        key={part.unit}
                        className="rounded-2xl bg-slate-100/80 dark:bg-[#171F33] px-3 py-3 text-center"
                      >
                        <p className="text-2xl sm:text-4xl font-extrabold font-mono-tabular tracking-tight text-slate-900 dark:text-slate-50 leading-none">
                          {String(part.val).padStart(2, '0')}
                        </p>
                        <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mt-1.5">
                          {part.unit}
                        </p>
                      </div>
                    ))}
                  </div>

                  <p className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400">
                    {formatMinutesAsHours(summary.nextShift.paidMinutes)} paid
                    {summary.nextShift.unpaidBreakMinutes > 0
                      ? ` · ${summary.nextShift.unpaidBreakMinutes}m unpaid break`
                      : ''}
                    {summary.nextShift.dstDeltaMinutes !== 0
                      ? ` · Clock change (${summary.nextShift.dstDeltaMinutes > 0 ? `+${formatMinutesAsHours(summary.nextShift.dstDeltaMinutes)}` : `-${formatMinutesAsHours(Math.abs(summary.nextShift.dstDeltaMinutes))}`})`
                      : ''}
                  </p>
                </div>
              ) : (
                <div className="space-y-3 py-1">
                  <p className="text-xl font-bold text-slate-700 dark:text-slate-200">
                    No upcoming shifts scheduled
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={!isOnline}
                      onClick={() => onOpenQuickAdd()}
                      className="min-h-[42px] px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold cursor-pointer disabled:opacity-40"
                    >
                      Add shifts
                    </button>
                    {!rotaConfig && (
                      <button
                        type="button"
                        disabled={!isOnline}
                        onClick={onOpenPatternBuilder}
                        className="min-h-[42px] px-4 rounded-xl border border-slate-200 dark:border-white/[0.1] text-slate-700 dark:text-slate-200 text-xs font-semibold cursor-pointer disabled:opacity-40"
                      >
                        Set up a repeating pattern
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </section>

          {/* NEXT TIME TOGETHER CARD (Shown directly below Next Shift once partner linking exists) */}
          {partnership && (
            <section className="rounded-3xl border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-[#111726] p-5 sm:p-6 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 inline-flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-amber-500" />
                  <span>Next time together · {partnerDisplayName || 'Partner'}</span>
                </span>
                <button
                  type="button"
                  onClick={() => onNavigate('together')}
                  className="text-xs font-semibold text-amber-600 dark:text-amber-400 hover:underline inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  <span>Together</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>

              {!partnerHasSchedule ? (
                <div className="space-y-1">
                  <p className="text-lg font-bold text-slate-900 dark:text-slate-50">
                    Waiting for {partnerDisplayName || 'your partner'}&rsquo;s schedule
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Once {partnerDisplayName || 'your partner'} adds shifts, your next shared free
                    window will appear here automatically.
                    {partnerAvailability?.status
                      ? ` Currently ${partnerAvailability.status}.`
                      : ''}
                  </p>
                </div>
              ) : nextTogether && togetherCountdown ? (
                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                  <div className="space-y-1">
                    <p className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-slate-50 font-mono-tabular">
                      {nextTogether.isNow
                        ? 'Together now'
                        : togetherCountdown.days > 0
                          ? `In ${togetherCountdown.days}d ${String(togetherCountdown.hours).padStart(2, '0')}h`
                          : `In ${String(togetherCountdown.hours).padStart(2, '0')}h ${String(togetherCountdown.minutes).padStart(2, '0')}m`}
                    </p>
                    <p className="text-sm font-medium text-slate-600 dark:text-slate-300 font-mono-tabular">
                      {nextTogether.isFullDayOff
                        ? `${formatShortDate(nextTogether.date)} · Both off all day`
                        : `${formatShortDate(nextTogether.date)} · ${nextTogether.startTimeLabel}–${nextTogether.endTimeLabel}`}
                    </p>
                  </div>
                  <p className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400">
                    {nextTogether.isNow
                      ? `${formatMinutesAsHours(Math.round(nextTogether.remainingMs / 60000))} remaining`
                      : `${formatMinutesAsHours(nextTogether.durationMinutes)} free together`}
                  </p>
                </div>
              ) : (
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  No shared daytime window found in the next 30 days.
                </p>
              )}
            </section>
          )}

          {/* 2-COLUMN COMPACT CONTROL METRICS (Status + Next Days Off) */}
          <section className="grid grid-cols-2 gap-3 sm:gap-4">
            <div className="rounded-3xl border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-[#111726] p-4 sm:p-5 flex flex-col justify-between gap-3">
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Status</p>
                <p className="text-xl sm:text-2xl font-extrabold tracking-tight text-slate-900 dark:text-slate-50">
                  {statusLabel}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-snug line-clamp-2">
                  {summary.statusDetail}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onInspectDate(summary.todayDate)}
                className="text-left text-xs font-semibold text-amber-600 dark:text-amber-400 hover:underline cursor-pointer"
              >
                Edit today
              </button>
            </div>

            <div className="rounded-3xl border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-[#111726] p-4 sm:p-5 flex flex-col justify-between gap-3">
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Next days off
                </p>
                {summary.nextDaysOffRun ? (
                  <>
                    <p className="text-2xl sm:text-3xl font-extrabold tracking-tight font-mono-tabular text-slate-900 dark:text-slate-50">
                      {summary.nextDaysOffRun.lengthDays}{' '}
                      <span className="text-sm sm:text-base font-semibold text-slate-500 dark:text-slate-400 font-sans">
                        {summary.nextDaysOffRun.lengthDays === 1 ? 'day' : 'days'}
                      </span>
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {summary.nextDaysOffRun.isCurrent
                        ? 'Currently off'
                        : summary.nextDaysOffRun.startsInDays === 1
                          ? 'Starts tomorrow'
                          : summary.nextDaysOffRun.startsInDays === 0
                            ? 'After current shift'
                            : `In ${summary.nextDaysOffRun.startsInDays} days`}
                    </p>
                  </>
                ) : (
                  <p className="text-sm font-semibold text-slate-500 dark:text-slate-400">
                    None scheduled
                  </p>
                )}
              </div>
              {summary.nextDaysOffRun && (
                <button
                  type="button"
                  onClick={() => onInspectDate(summary.nextDaysOffRun!.startDate)}
                  className="text-left text-xs font-mono-tabular font-semibold text-amber-600 dark:text-amber-400 hover:underline cursor-pointer truncate"
                >
                  {formatShortDate(summary.nextDaysOffRun.startDate)}
                </button>
              )}
            </div>
          </section>

          {/* NEXT 7 DAYS (Each shift has its own colour AND explicit text label) */}
          <section className="rounded-3xl border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-[#111726] p-4 sm:p-6 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-50 inline-flex items-center gap-2">
                <CalendarDays className="w-4 h-4 text-amber-500" />
                <span>Next 7 days</span>
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('calendar')}
                className="min-h-[40px] px-3 rounded-xl text-xs sm:text-sm font-semibold text-amber-600 dark:text-amber-400 hover:bg-amber-500/10 inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
              >
                <span>Calendar</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-2">
              {summary.next7Days.map((day, idx) => {
                const style = getShiftColorStyle(day.color);
                const overrideText = formatOverrideLabel(day);
                const isToday = idx === 0;

                return (
                  <button
                    key={day.date}
                    type="button"
                    onClick={() => onInspectDate(day.date)}
                    className={`min-h-[64px] lg:min-h-[122px] px-3.5 py-3 lg:p-3 rounded-2xl border text-left flex lg:flex-col items-center lg:items-stretch justify-between gap-3 lg:gap-2 transition-colors cursor-pointer ${style.cellBg} ${style.cellBorder} ${
                      day.hasClashes
                        ? 'ring-2 ring-rose-500'
                        : isToday
                          ? 'ring-2 ring-amber-500'
                          : ''
                    }`}
                  >
                    {/* Date column */}
                    <div className="flex items-baseline lg:items-start lg:justify-between gap-2 shrink-0 w-20 lg:w-full">
                      <span
                        className={`text-lg lg:text-xl font-extrabold font-mono-tabular leading-none ${
                          isToday
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-slate-900 dark:text-slate-50'
                        }`}
                      >
                        {formatDayNumber(day.date)}
                      </span>
                      <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                        {isToday ? 'Today' : formatWeekdayOnly(day.date)}
                      </span>
                    </div>

                    {/* Shift Colour + Text Label + Times */}
                    <div className="flex-1 min-w-0 lg:w-full space-y-0.5">
                      {day.shifts.length > 1 ? (
                        <>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {day.shifts.slice(0, 2).map((sh) => {
                              const shStyle = getShiftColorStyle(sh.color);
                              return (
                                <span
                                  key={sh.id}
                                  className={`text-xs font-bold truncate ${shStyle.codeText}`}
                                >
                                  {sh.label}
                                </span>
                              );
                            })}
                          </div>
                          <p className="text-xs font-mono-tabular text-slate-600 dark:text-slate-300 truncate">
                            {day.shifts
                              .slice(0, 2)
                              .map((sh) => `${sh.startTime}–${sh.endTime}`)
                              .join(' · ')}
                          </p>
                        </>
                      ) : day.shifts.length === 1 ? (
                        <>
                          <p className={`text-sm font-bold truncate ${style.codeText}`}>
                            {day.shifts[0].label}
                          </p>
                          <p className="text-xs font-mono-tabular text-slate-600 dark:text-slate-300">
                            {day.shifts[0].startTime}–{day.shifts[0].endTime}
                            {day.shifts[0].crossesMidnight ? ' +1d' : ''}
                          </p>
                        </>
                      ) : (
                        <>
                          <p className={`text-sm font-bold truncate ${style.codeText}`}>
                            {day.isLeave ? day.label : 'Off'}
                          </p>
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            {day.isLeave ? 'Leave' : 'Rest day'}
                          </p>
                        </>
                      )}

                      {day.hasClashes && (
                        <p className="text-[11px] font-bold text-rose-600 dark:text-rose-400">
                          Clash
                        </p>
                      )}
                      {!day.hasClashes && overrideText && (
                        <p className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                          {overrideText}
                        </p>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        </>
      )}
    </div>
  );
};
