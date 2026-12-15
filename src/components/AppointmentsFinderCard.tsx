import React, { useMemo, useState } from 'react';
import {
  CalendarCheck2,
  ChevronDown,
  ChevronUp,
  Plus,
  Search,
} from 'lucide-react';
import type {
  DayOverride,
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
  ShiftType,
} from '../types';
import { createEventOrReminder } from '../services/firestoreService';
import { formatUserFriendlyError } from '../firebase';
import { getIsoDateInTimeZone, resolveWallClockToUtcMs } from '../utils/rotaEngine';
import {
  findClashFreeAppointmentSlots,
  parseAppointmentQuery,
  type AppointmentDayFilter,
  type AppointmentSlotSuggestion,
  type AppointmentTimeOfDay,
} from '../utils/clashEngine';

interface Props {
  uid: string;
  homeTimeZone: string;
  rotaConfig: RotaConfig | null;
  rotaPatterns: RotaPattern[];
  shiftTypes: ShiftType[];
  dayOverrides: DayOverride[];
  manualShifts: ManualShift[];
  myPartnerShifts: PartnerShift[];
  rosterCodes: RosterCode[];
  overtimeLogs: OvertimeLog[];
  leaveRequests: LeaveRequest[];
  privateEvents: PrivateEvent[];
  sharedEvents: SharedEvent[];
  partnerSharedEvents: SharedEvent[];
  privateCommitments: RepeatingCommitment[];
  sharedCommitments: RepeatingCommitment[];
  nightShiftSleepMinutes?: number;
  isOnline: boolean;
  onSelectDate: (dateIso: string) => void;
  onToast?: (msg: string) => void;
}

const DURATION_OPTIONS = [
  { mins: 30, label: '30m' },
  { mins: 60, label: '1h' },
  { mins: 90, label: '1.5h' },
  { mins: 120, label: '2h' },
  { mins: 180, label: '3h' },
];

const TIME_OPTIONS: Array<{ id: AppointmentTimeOfDay; label: string }> = [
  { id: 'any', label: 'Any time' },
  { id: 'morning', label: 'Morning' },
  { id: 'afternoon', label: 'Afternoon' },
  { id: 'evening', label: 'Evening' },
];

const DAY_OPTIONS: Array<{ id: AppointmentDayFilter; label: string }> = [
  { id: 'any', label: 'Any day' },
  { id: 'weekdays', label: 'Weekdays' },
  { id: 'weekends', label: 'Weekends' },
];

const HORIZON_OPTIONS = [14, 30, 60];

function formatSlotDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

export const AppointmentsFinderCard: React.FC<Props> = ({
  uid,
  homeTimeZone,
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
  nightShiftSleepMinutes,
  isOnline,
  onSelectDate,
  onToast,
}) => {
  const [open, setOpen] = useState(false);
  const [queryText, setQueryText] = useState('');
  const [durationOverride, setDurationOverride] = useState<number | null>(null);
  const [timeOverride, setTimeOverride] = useState<AppointmentTimeOfDay | null>(null);
  const [dayOverride, setDayOverride] = useState<AppointmentDayFilter | null>(null);
  const [horizonDays, setHorizonDays] = useState<number>(30);
  const [savingSlotId, setSavingSlotId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const parsed = useMemo(() => parseAppointmentQuery(queryText), [queryText]);
  const effectiveDuration = durationOverride ?? parsed.durationMinutes;
  const effectiveTime = timeOverride ?? parsed.timeOfDay;
  const effectiveDay = dayOverride ?? parsed.dayFilter;

  const todayIso = useMemo(
    () => getIsoDateInTimeZone(Date.now(), homeTimeZone),
    [homeTimeZone]
  );

  const suggestions = useMemo(() => {
    if (!open) return [];
    return findClashFreeAppointmentSlots({
      todayIso,
      horizonDays,
      durationMinutes: effectiveDuration,
      timeOfDay: effectiveTime,
      dayFilter: effectiveDay,
      timeZone: homeTimeZone,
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
      nightShiftSleepMinutes,
      maxResults: 6,
    });
  }, [
    open,
    todayIso,
    horizonDays,
    effectiveDuration,
    effectiveTime,
    effectiveDay,
    homeTimeZone,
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
    nightShiftSleepMinutes,
  ]);

  const handleSaveSlot = async (slot: AppointmentSlotSuggestion) => {
    if (!isOnline) return;
    setSavingSlotId(slot.id);
    setErrorMsg(null);
    try {
      const startUtcMs = resolveWallClockToUtcMs(slot.date, slot.startTime, homeTimeZone, true);
      const endUtcMs = resolveWallClockToUtcMs(slot.date, slot.endTime, homeTimeZone, true);
      await createEventOrReminder(uid, {
        title: parsed.title || 'Appointment',
        kind: 'event',
        startAt: new Date(startUtcMs).toISOString(),
        endAt: new Date(endUtcMs).toISOString(),
        location: '',
        note: '',
        isShared: false,
      });
      onToast?.(`Saved "${parsed.title}" for ${formatSlotDate(slot.date)} (${slot.startTime}).`);
      onSelectDate(slot.date);
    } catch (err) {
      setErrorMsg(formatUserFriendlyError(err));
    } finally {
      setSavingSlotId(null);
    }
  };

  return (
    <section className="rounded-3xl border border-slate-200/80 dark:border-white/[0.08] bg-white/95 dark:bg-[#0F1A2E]/95 overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        className="w-full px-5 py-4 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 dark:hover:bg-white/[0.02] cursor-pointer"
      >
        <div className="flex items-center gap-3 min-w-0">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-teal-500/12 text-teal-600 dark:text-teal-300">
            <CalendarCheck2 className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <h2 className="font-display text-sm sm:text-base font-semibold text-slate-900 dark:text-white">
              Appointments finder
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              Suggests clash-free days for a task or appointment
            </p>
          </div>
        </div>
        {open ? (
          <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
        ) : (
          <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
        )}
      </button>

      {open && (
        <div className="px-5 pb-5 pt-1 space-y-4 border-t border-slate-100 dark:border-white/[0.06]">
          {/* Plain-English task input */}
          <div className="relative pt-3">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-[calc(50%+6px)] -translate-y-1/2 pointer-events-none" />
            <input
              value={queryText}
              onChange={(e) => {
                setQueryText(e.target.value);
                setDurationOverride(null);
                setTimeOverride(null);
                setDayOverride(null);
              }}
              placeholder="e.g. Dentist, 1 hour, weekday morning"
              className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0A1120] pl-10 pr-3.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
            />
          </div>

          {/* Compact filter selectors */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="inline-flex items-center rounded-xl bg-slate-100 dark:bg-[#0A1120] p-0.5">
              {DURATION_OPTIONS.map((opt) => (
                <button
                  key={opt.mins}
                  type="button"
                  onClick={() => setDurationOverride(opt.mins)}
                  className={`px-2.5 py-1.5 rounded-lg font-medium cursor-pointer transition-colors ${
                    effectiveDuration === opt.mins
                      ? 'bg-white dark:bg-[#1B2942] text-slate-900 dark:text-white shadow-2xs'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="inline-flex items-center rounded-xl bg-slate-100 dark:bg-[#0A1120] p-0.5">
              {TIME_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setTimeOverride(opt.id)}
                  className={`px-2.5 py-1.5 rounded-lg font-medium cursor-pointer transition-colors ${
                    effectiveTime === opt.id
                      ? 'bg-white dark:bg-[#1B2942] text-slate-900 dark:text-white shadow-2xs'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="inline-flex items-center rounded-xl bg-slate-100 dark:bg-[#0A1120] p-0.5">
              {DAY_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setDayOverride(opt.id)}
                  className={`px-2.5 py-1.5 rounded-lg font-medium cursor-pointer transition-colors ${
                    effectiveDay === opt.id
                      ? 'bg-white dark:bg-[#1B2942] text-slate-900 dark:text-white shadow-2xs'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="inline-flex items-center rounded-xl bg-slate-100 dark:bg-[#0A1120] p-0.5">
              {HORIZON_OPTIONS.map((days) => (
                <button
                  key={days}
                  type="button"
                  onClick={() => setHorizonDays(days)}
                  className={`px-2.5 py-1.5 rounded-lg font-medium cursor-pointer transition-colors ${
                    horizonDays === days
                      ? 'bg-white dark:bg-[#1B2942] text-slate-900 dark:text-white shadow-2xs'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {days}d
                </button>
              ))}
            </div>
          </div>

          {errorMsg && (
            <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">
              {errorMsg}
            </p>
          )}

          {suggestions.length === 0 ? (
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 py-2">
              No clash-free slots found in the next {horizonDays} days for these filters. Try widening the time of day or range.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-white/[0.06]">
              {suggestions.map((slot) => (
                <div
                  key={slot.id}
                  className="py-2.5 first:pt-1 last:pb-0 flex items-center justify-between gap-3"
                >
                  <button
                    type="button"
                    onClick={() => onSelectDate(slot.date)}
                    className="min-w-0 text-left cursor-pointer group"
                  >
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-semibold text-slate-900 dark:text-white group-hover:text-amber-600 dark:group-hover:text-amber-400">
                        {formatSlotDate(slot.date)}
                      </span>
                      <span className="text-xs font-mono-tabular font-semibold text-teal-700 dark:text-teal-300">
                        {slot.startTime}–{slot.endTime}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {slot.reason}
                    </p>
                  </button>

                  <button
                    type="button"
                    disabled={!isOnline || savingSlotId === slot.id}
                    onClick={() => void handleSaveSlot(slot)}
                    className="tap-press min-h-[36px] px-3 rounded-xl border border-slate-200 dark:border-white/[0.1] hover:bg-amber-500/12 hover:border-amber-500/30 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-40"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    {savingSlotId === slot.id ? 'Saving...' : 'Book'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
