import React, { useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Clock,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import type {
  DayOverride,
  ManualShift,
  OvertimeCompensation,
  OvertimeLog,
  PartnerShift,
  RotaConfig,
  RotaPattern,
  ShiftType,
} from '../types';
import { deleteOvertimeLog, saveOvertimeLog } from '../services/firestoreService';
import {
  addDays,
  computeWallClockShiftMetrics,
  DEFAULT_TIME_ZONE,
  formatMinutesAsHours,
  getIsoDateInTimeZone,
  parseIsoDate,
} from '../utils/rotaEngine';
import {
  computeHoursSummaryForRange,
  getMonthRange,
  getWeekRange,
  getYearRange,
  type HoursPeriodMode,
} from '../utils/workAnalytics';

interface Props {
  uid: string;
  homeTimeZone?: string;
  shiftTypes: ShiftType[];
  rotaConfig: RotaConfig | null;
  rotaPatterns: RotaPattern[];
  dayOverrides: DayOverride[];
  manualShifts: ManualShift[];
  partnerShifts: PartnerShift[];
  overtimeLogs: OvertimeLog[];
  isOnline: boolean;
}

type SectionTab = 'hours' | 'overtime';

function formatReadableDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

function formatCompactHours(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes));
  if (safe === 0) return '0h';
  const h = safe / 60;
  return Number.isInteger(h) ? `${h}h` : `${h.toFixed(1)}h`;
}

export const HoursAndLeaveView: React.FC<Props> = ({
  uid,
  homeTimeZone,
  shiftTypes,
  rotaConfig,
  rotaPatterns,
  dayOverrides,
  manualShifts,
  partnerShifts,
  overtimeLogs,
  isOnline,
}) => {
  const timeZone =
    homeTimeZone || rotaConfig?.timeZone || rotaPatterns[0]?.timeZone || DEFAULT_TIME_ZONE;
  const todayIso = getIsoDateInTimeZone(Date.now(), timeZone);
  const todayParts = parseIsoDate(todayIso);

  const [activeTab, setActiveTab] = useState<SectionTab>('hours');

  // --- HOURS TAB STATE ---
  const [periodMode, setPeriodMode] = useState<HoursPeriodMode>('week');
  const [weekAnchorIso, setWeekAnchorIso] = useState<string>(todayIso);
  const [selectedMonth, setSelectedMonth] = useState<{ year: number; month: number }>({
    year: todayParts.year,
    month: todayParts.month,
  });
  const [selectedYear, setSelectedYear] = useState<number>(todayParts.year);

  const periodBounds = useMemo(() => {
    if (periodMode === 'week') return getWeekRange(weekAnchorIso);
    if (periodMode === 'month') return getMonthRange(selectedMonth.year, selectedMonth.month);
    return getYearRange(selectedYear);
  }, [periodMode, weekAnchorIso, selectedMonth, selectedYear]);

  const hoursSummary = useMemo(
    () =>
      computeHoursSummaryForRange({
        startDate: periodBounds.startDate,
        endDate: periodBounds.endDate,
        periodMode,
        rotaConfig,
        rotaPatterns,
        shiftTypes,
        dayOverrides,
        manualShifts,
        partnerShifts,
        overtimeLogs,
        timeZone,
      }),
    [
      periodBounds,
      periodMode,
      rotaConfig,
      rotaPatterns,
      shiftTypes,
      dayOverrides,
      manualShifts,
      partnerShifts,
      overtimeLogs,
      timeZone,
    ]
  );

  const maxBucketMinutes = useMemo(
    () => Math.max(60, ...hoursSummary.buckets.map((b) => b.totalMinutes)),
    [hoursSummary.buckets]
  );

  const stepPeriod = (delta: number) => {
    if (periodMode === 'week') {
      setWeekAnchorIso((prev) => addDays(prev, delta * 7));
    } else if (periodMode === 'month') {
      setSelectedMonth((prev) => {
        const dt = new Date(Date.UTC(prev.year, prev.month - 1 + delta, 1));
        return { year: dt.getUTCFullYear(), month: dt.getUTCMonth() + 1 };
      });
    } else {
      setSelectedYear((prev) => prev + delta);
    }
  };

  const resetPeriodToToday = () => {
    setWeekAnchorIso(todayIso);
    setSelectedMonth({ year: todayParts.year, month: todayParts.month });
    setSelectedYear(todayParts.year);
  };

  const isViewingCurrentPeriod = useMemo(
    () => todayIso >= periodBounds.startDate && todayIso <= periodBounds.endDate,
    [todayIso, periodBounds]
  );

  // --- OVERTIME TAB STATE (HOURS ONLY) ---
  const [editingOtId, setEditingOtId] = useState<string | null>(null);
  const [editingOtMultiplier, setEditingOtMultiplier] = useState<number>(1);
  const [otDate, setOtDate] = useState<string>(todayIso);
  const [otLabel, setOtLabel] = useState<string>('Overtime');
  const [otInputMode, setOtInputMode] = useState<'duration' | 'times'>('duration');
  const [otHours, setOtHours] = useState<string>('4');
  const [otMins, setOtMins] = useState<string>('0');
  const [otStartTime, setOtStartTime] = useState<string>('07:00');
  const [otEndTime, setOtEndTime] = useState<string>('11:00');
  const [otCompensation, setOtCompensation] = useState<OvertimeCompensation>('paid');
  const [otNote, setOtNote] = useState<string>('');
  const [savingOt, setSavingOt] = useState(false);
  const [otError, setOtError] = useState<string | null>(null);
  const [otSavedBanner, setOtSavedBanner] = useState<string | null>(null);

  const computedOtMinutes = useMemo(() => {
    if (otInputMode === 'times') {
      return computeWallClockShiftMetrics(otStartTime, otEndTime).naiveMinutes;
    }
    const h = Math.max(0, Math.min(24, Number(otHours) || 0));
    const m = Math.max(0, Math.min(59, Number(otMins) || 0));
    return Math.round(h * 60 + m);
  }, [otInputMode, otStartTime, otEndTime, otHours, otMins]);

  const currentMonthBounds = useMemo(
    () => getMonthRange(todayParts.year, todayParts.month),
    [todayParts.year, todayParts.month]
  );
  const currentYearBounds = useMemo(() => getYearRange(todayParts.year), [todayParts.year]);

  const overtimeTotals = useMemo(() => {
    let monthMins = 0;
    let yearMins = 0;
    let yearPaidMins = 0;
    let yearToilMins = 0;

    for (const log of overtimeLogs) {
      if (log.date >= currentMonthBounds.startDate && log.date <= currentMonthBounds.endDate) {
        monthMins += log.minutes;
      }
      if (log.date >= currentYearBounds.startDate && log.date <= currentYearBounds.endDate) {
        yearMins += log.minutes;
        if (log.compensation === 'toil') yearToilMins += log.minutes;
        else yearPaidMins += log.minutes;
      }
    }

    for (const ov of dayOverrides) {
      if (ov.overrideType !== 'overtime' || !ov.startTime || !ov.endTime) continue;
      const { naiveMinutes } = computeWallClockShiftMetrics(ov.startTime, ov.endTime);
      const paid = Math.max(0, naiveMinutes - ov.unpaidBreakMinutes);
      if (ov.date >= currentMonthBounds.startDate && ov.date <= currentMonthBounds.endDate) {
        monthMins += paid;
      }
      if (ov.date >= currentYearBounds.startDate && ov.date <= currentYearBounds.endDate) {
        yearMins += paid;
        yearPaidMins += paid;
      }
    }

    return { monthMins, yearMins, yearPaidMins, yearToilMins };
  }, [overtimeLogs, dayOverrides, currentMonthBounds, currentYearBounds]);

  const sortedOvertimeLogs = useMemo(
    () => [...overtimeLogs].sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id)),
    [overtimeLogs]
  );

  const resetOtForm = () => {
    setEditingOtId(null);
    setEditingOtMultiplier(1);
    setOtDate(todayIso);
    setOtLabel('Overtime');
    setOtInputMode('duration');
    setOtHours('4');
    setOtMins('0');
    setOtStartTime('07:00');
    setOtEndTime('11:00');
    setOtCompensation('paid');
    setOtNote('');
    setOtError(null);
  };

  const startEditOt = (log: OvertimeLog) => {
    setEditingOtId(log.id);
    setEditingOtMultiplier(log.multiplier || 1);
    setOtDate(log.date);
    setOtLabel(log.label);
    if (log.startTime && log.endTime) {
      setOtInputMode('times');
      setOtStartTime(log.startTime);
      setOtEndTime(log.endTime);
    } else {
      setOtInputMode('duration');
      setOtHours(String(Math.floor(log.minutes / 60)));
      setOtMins(String(log.minutes % 60));
    }
    setOtCompensation(log.compensation);
    setOtNote(log.note);
    setOtError(null);
  };

  const handleSaveOvertime = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline) {
      setOtError('Reconnect to save overtime.');
      return;
    }
    if (computedOtMinutes < 1 || computedOtMinutes > 1440) {
      setOtError('Enter a duration between 1 minute and 24 hours.');
      return;
    }
    setSavingOt(true);
    setOtError(null);
    try {
      await saveOvertimeLog(uid, {
        id: editingOtId ?? undefined,
        date: otDate,
        label: otLabel.trim() || 'Overtime',
        startTime: otInputMode === 'times' ? otStartTime : '',
        endTime: otInputMode === 'times' ? otEndTime : '',
        minutes: computedOtMinutes,
        multiplier: editingOtId ? editingOtMultiplier : 1,
        compensation: otCompensation,
        note: otNote.trim(),
      });
      setOtSavedBanner(editingOtId ? 'Updated.' : 'Logged.');
      setTimeout(() => setOtSavedBanner(null), 3000);
      resetOtForm();
    } catch (err) {
      setOtError(err instanceof Error ? err.message : 'Unable to save overtime.');
    } finally {
      setSavingOt(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Compact Header & 2-Way Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
            Hours &amp; overtime
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Worked hours and overtime tracked in hours
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Hours sections"
          className="grid grid-cols-2 p-1 rounded-2xl bg-slate-200/70 dark:bg-[#111B2E] border border-slate-200/80 dark:border-white/[0.06]"
        >
          {(
            [
              { id: 'hours', label: 'Hours' },
              { id: 'overtime', label: 'Overtime' },
            ] as const
          ).map((t) => {
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => setActiveTab(t.id)}
                className={`min-h-[40px] px-4 rounded-xl text-xs sm:text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-white dark:bg-[#1B2942] text-slate-900 dark:text-slate-50 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* TAB 1: HOURS WORKED */}
      {activeTab === 'hours' && (
        <div className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="inline-grid grid-cols-3 p-1 rounded-xl bg-slate-200/60 dark:bg-[#111B2E] border border-slate-200/80 dark:border-white/[0.06] self-start">
              {(['week', 'month', 'year'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setPeriodMode(m)}
                  className={`min-h-[38px] px-4 rounded-lg text-xs font-medium capitalize transition-colors cursor-pointer ${
                    periodMode === m
                      ? 'bg-white dark:bg-[#1B2942] text-slate-900 dark:text-slate-50 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              {!isViewingCurrentPeriod && (
                <button
                  type="button"
                  onClick={resetPeriodToToday}
                  className="min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-white/[0.08] text-xs font-medium text-teal-600 dark:text-teal-400 hover:bg-slate-100 dark:hover:bg-white/[0.04] cursor-pointer"
                >
                  Current
                </button>
              )}
              <div className="flex items-center rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#111B2E]">
                <button
                  type="button"
                  onClick={() => stepPeriod(-1)}
                  aria-label={`Previous ${periodMode}`}
                  className="min-h-[42px] min-w-[42px] flex items-center justify-center text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="px-3 text-xs sm:text-sm font-medium font-mono-tabular text-slate-900 dark:text-slate-100 whitespace-nowrap">
                  {periodBounds.label}
                </span>
                <button
                  type="button"
                  onClick={() => stepPeriod(1)}
                  aria-label={`Next ${periodMode}`}
                  className="min-h-[42px] min-w-[42px] flex items-center justify-center text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>

          <section className="rounded-3xl border border-slate-200/80 dark:border-white/[0.07] bg-white dark:bg-[#111B2E] p-5 sm:p-6 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Total hours worked</p>
                <p className="text-4xl sm:text-5xl font-semibold tracking-tight font-mono-tabular text-slate-900 dark:text-slate-50 mt-1">
                  {formatMinutesAsHours(hoursSummary.totalWorkedMinutes)}
                </p>
                <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1.5 font-mono-tabular">
                  {formatMinutesAsHours(hoursSummary.regularMinutes + hoursSummary.importedMinutes)}{' '}
                  regular · {formatMinutesAsHours(hoursSummary.totalOvertimeMinutes)} overtime ·{' '}
                  {formatMinutesAsHours(hoursSummary.nightMinutes)} nights
                </p>
              </div>

              <div className="flex items-center gap-4 text-xs text-slate-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-teal-500/80" />
                  Regular
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-amber-500" />
                  Overtime
                </span>
              </div>
            </div>

            <div className="pt-2">
              <div
                className={`grid gap-2 items-end h-44 ${
                  periodMode === 'year'
                    ? 'grid-cols-12 gap-1 sm:gap-2'
                    : periodMode === 'week'
                      ? 'grid-cols-7'
                      : 'grid-cols-5'
                }`}
              >
                {hoursSummary.buckets.map((bucket) => {
                  const totalPct = Math.round((bucket.totalMinutes / maxBucketMinutes) * 100);
                  const otSharePct =
                    bucket.totalMinutes > 0
                      ? Math.round((bucket.overtimeMinutes / bucket.totalMinutes) * 100)
                      : 0;
                  const regSharePct = 100 - otSharePct;

                  return (
                    <div key={bucket.key} className="flex flex-col items-center h-full justify-end">
                      <span className="text-[10px] sm:text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400 mb-1.5 truncate max-w-full">
                        {bucket.totalMinutes > 0 ? formatCompactHours(bucket.totalMinutes) : ''}
                      </span>
                      <div className="w-full max-w-[38px] flex-1 flex items-end">
                        <div
                          style={{ height: `${bucket.totalMinutes > 0 ? Math.max(6, totalPct) : 2}%` }}
                          className={`w-full rounded-t-lg overflow-hidden flex flex-col justify-end transition-all ${
                            bucket.totalMinutes === 0
                              ? 'bg-slate-200/70 dark:bg-white/[0.05]'
                              : ''
                          }`}
                          title={`${bucket.label}: ${formatMinutesAsHours(bucket.totalMinutes)} (${formatMinutesAsHours(bucket.overtimeMinutes)} OT)`}
                        >
                          {bucket.overtimeMinutes > 0 && (
                            <div
                              style={{ height: `${otSharePct}%` }}
                              className="w-full bg-amber-500"
                            />
                          )}
                          {bucket.regularMinutes > 0 && (
                            <div
                              style={{ height: `${regSharePct}%` }}
                              className="w-full bg-teal-500/80 dark:bg-teal-400/75"
                            />
                          )}
                        </div>
                      </div>
                      <span className="text-[11px] text-slate-600 dark:text-slate-300 mt-2 font-medium truncate">
                        {bucket.label}
                      </span>
                      {bucket.sublabel && (
                        <span className="text-[10px] font-mono-tabular text-slate-400 dark:text-slate-500">
                          {bucket.sublabel}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-5 border-t border-slate-100 dark:border-white/[0.06]">
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Working days</p>
                <p className="text-xl font-semibold font-mono-tabular text-slate-900 dark:text-slate-50 mt-0.5">
                  {hoursSummary.workingDays}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                  {hoursSummary.shiftCount} {hoursSummary.shiftCount === 1 ? 'shift' : 'shifts'}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Days off</p>
                <p className="text-xl font-semibold font-mono-tabular text-slate-900 dark:text-slate-50 mt-0.5">
                  {hoursSummary.offDays}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">Rest &amp; leave</p>
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Annual leave</p>
                <p className="text-xl font-semibold font-mono-tabular text-teal-600 dark:text-teal-400 mt-0.5">
                  {hoursSummary.annualLeaveDays}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {hoursSummary.annualLeaveDays === 1 ? 'day' : 'days'}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Sickness</p>
                <p className="text-xl font-semibold font-mono-tabular text-slate-900 dark:text-slate-50 mt-0.5">
                  {hoursSummary.sicknessDays}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {hoursSummary.sicknessDays === 1 ? 'day' : 'days'}
                </p>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* TAB 2: OVERTIME (HOURS ONLY) */}
      {activeTab === 'overtime' && (
        <div className="space-y-5">
          <section className="rounded-3xl border border-slate-200/80 dark:border-white/[0.07] bg-white dark:bg-[#111B2E] p-5 sm:p-6">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">This month</p>
                <p className="text-2xl sm:text-3xl font-semibold font-mono-tabular text-slate-900 dark:text-slate-50 mt-0.5">
                  {formatMinutesAsHours(overtimeTotals.monthMins)}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">{todayParts.year} total</p>
                <p className="text-2xl sm:text-3xl font-semibold font-mono-tabular text-slate-900 dark:text-slate-50 mt-0.5">
                  {formatMinutesAsHours(overtimeTotals.yearMins)}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Extra hours</p>
                <p className="text-2xl sm:text-3xl font-semibold font-mono-tabular text-amber-600 dark:text-amber-400 mt-0.5">
                  {formatMinutesAsHours(overtimeTotals.yearPaidMins)}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">TOIL accrued</p>
                <p className="text-2xl sm:text-3xl font-semibold font-mono-tabular text-teal-600 dark:text-teal-400 mt-0.5">
                  {formatMinutesAsHours(overtimeTotals.yearToilMins)}
                </p>
              </div>
            </div>
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            <form
              onSubmit={(e) => void handleSaveOvertime(e)}
              className="lg:col-span-5 rounded-3xl border border-slate-200/80 dark:border-white/[0.07] bg-white dark:bg-[#111B2E] p-5 space-y-4"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50 flex items-center gap-2">
                  <Clock className="w-4 h-4 text-amber-500" />
                  <span>{editingOtId ? 'Edit overtime' : 'Log overtime'}</span>
                </h3>
                {editingOtId && (
                  <button
                    type="button"
                    onClick={resetOtForm}
                    className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                    Cancel
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                    Date
                  </label>
                  <input
                    type="date"
                    required
                    value={otDate}
                    onChange={(e) => setOtDate(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B1220] px-3 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                    Label
                  </label>
                  <input
                    maxLength={60}
                    required
                    value={otLabel}
                    onChange={(e) => setOtLabel(e.target.value)}
                    placeholder="Late finish, cover..."
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B1220] px-3 text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setOtInputMode('duration')}
                  className={`min-h-[40px] rounded-xl text-xs font-medium border cursor-pointer ${
                    otInputMode === 'duration'
                      ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-950 border-transparent'
                      : 'border-slate-200 dark:border-white/[0.1] text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Hours &amp; mins
                </button>
                <button
                  type="button"
                  onClick={() => setOtInputMode('times')}
                  className={`min-h-[40px] rounded-xl text-xs font-medium border cursor-pointer ${
                    otInputMode === 'times'
                      ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-950 border-transparent'
                      : 'border-slate-200 dark:border-white/[0.1] text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Start &amp; end
                </button>
              </div>

              {otInputMode === 'duration' ? (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                      Hours
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={24}
                      value={otHours}
                      onChange={(e) => setOtHours(e.target.value)}
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B1220] px-3 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                      Minutes
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={59}
                      value={otMins}
                      onChange={(e) => setOtMins(e.target.value)}
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B1220] px-3 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                      Start
                    </label>
                    <input
                      type="time"
                      value={otStartTime}
                      onChange={(e) => setOtStartTime(e.target.value)}
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B1220] px-3 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                      End
                    </label>
                    <input
                      type="time"
                      value={otEndTime}
                      onChange={(e) => setOtEndTime(e.target.value)}
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B1220] px-3 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setOtCompensation('paid')}
                  className={`min-h-[40px] rounded-xl text-xs font-medium border cursor-pointer ${
                    otCompensation === 'paid'
                      ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40'
                      : 'border-slate-200 dark:border-white/[0.1] text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Overtime hours
                </button>
                <button
                  type="button"
                  onClick={() => setOtCompensation('toil')}
                  className={`min-h-[40px] rounded-xl text-xs font-medium border cursor-pointer ${
                    otCompensation === 'toil'
                      ? 'bg-teal-500/15 text-teal-700 dark:text-teal-300 border-teal-500/40'
                      : 'border-slate-200 dark:border-white/[0.1] text-slate-600 dark:text-slate-300'
                  }`}
                >
                  TOIL
                </button>
              </div>

              <div>
                <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                  Note (optional)
                </label>
                <input
                  maxLength={300}
                  value={otNote}
                  onChange={(e) => setOtNote(e.target.value)}
                  placeholder="Optional note"
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B1220] px-3 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              {otError && (
                <p className="text-xs text-rose-600 dark:text-rose-400" role="alert">
                  {otError}
                </p>
              )}
              {otSavedBanner && (
                <p className="text-xs font-medium text-teal-600 dark:text-teal-400">
                  {otSavedBanner}
                </p>
              )}

              <button
                type="submit"
                disabled={savingOt || !isOnline || computedOtMinutes < 1}
                className="w-full min-h-[46px] rounded-2xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <Plus className="w-4 h-4" />
                <span>
                  {savingOt
                    ? 'Saving...'
                    : editingOtId
                      ? `Update (${formatMinutesAsHours(computedOtMinutes)})`
                      : `Log ${formatMinutesAsHours(computedOtMinutes)}`}
                </span>
              </button>
            </form>

            <div className="lg:col-span-7 rounded-3xl border border-slate-200/80 dark:border-white/[0.07] bg-white dark:bg-[#111B2E] p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                  Overtime log
                </h3>
                <span className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400">
                  {sortedOvertimeLogs.length}{' '}
                  {sortedOvertimeLogs.length === 1 ? 'entry' : 'entries'}
                </span>
              </div>

              {sortedOvertimeLogs.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-200 dark:border-white/[0.1] p-6 text-center">
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    No overtime logged yet.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-white/[0.06]">
                  {sortedOvertimeLogs.map((log) => (
                    <div
                      key={log.id}
                      className="py-3.5 flex items-center justify-between gap-3 first:pt-1 last:pb-1"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-baseline gap-x-2">
                          <span className="text-sm font-medium text-slate-900 dark:text-slate-100">
                            {log.label}
                          </span>
                          <span className="text-sm font-semibold font-mono-tabular text-amber-600 dark:text-amber-400">
                            {formatMinutesAsHours(log.minutes)}
                          </span>
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            {log.compensation === 'toil' ? 'TOIL' : 'Hours'}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular mt-0.5 truncate">
                          {formatReadableDate(log.date)}
                          {log.startTime && log.endTime
                            ? ` · ${log.startTime}–${log.endTime}`
                            : ''}
                          {log.note ? ` · ${log.note}` : ''}
                        </p>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => startEditOt(log)}
                          aria-label={`Edit ${log.label}`}
                          className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/[0.05] cursor-pointer"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          disabled={!isOnline}
                          onClick={() => void deleteOvertimeLog(uid, log.id)}
                          aria-label={`Delete ${log.label}`}
                          className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 cursor-pointer disabled:opacity-40"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
