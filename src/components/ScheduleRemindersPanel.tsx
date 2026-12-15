import React, { useMemo, useState } from 'react';
import {
  Bell,
  CalendarClock,
  CheckCircle2,
  Circle,
  Lock,
  Plus,
  Share2,
  Trash2,
} from 'lucide-react';
import type {
  DayOverride,
  ManualShift,
  PartnerShift,
  Partnership,
  PrivateEvent,
  RotaConfig,
  RotaPattern,
  SharedEvent,
  ShiftType,
} from '../types';
import {
  createEventOrReminder,
  deleteEventOrReminder,
  moveEventPrivacy,
  toggleEventCompleted,
} from '../services/firestoreService';
import {
  DEFAULT_TIME_ZONE,
  generateRotaRange,
  getIsoDateInTimeZone,
} from '../utils/rotaEngine';
import { formatUtcInHomeTimeHHMM, parseUtcOrLocalTimestamp } from '../utils/togetherEngine';
import { SharedBadge } from './SharedBadge';

interface Props {
  uid: string;
  homeTimeZone?: string;
  shiftTypes: ShiftType[];
  rotaConfig: RotaConfig | null;
  rotaPatterns: RotaPattern[];
  dayOverrides: DayOverride[];
  manualShifts: ManualShift[];
  myPartnerShifts: PartnerShift[];
  privateEvents: PrivateEvent[];
  sharedEvents: SharedEvent[];
  partnerSharedEvents: SharedEvent[];
  partnership: Partnership | null;
  partnerDisplayName: string | null;
  isOnline: boolean;
  mode?: 'all' | 'private' | 'shared';
  onInspectDate?: (dateIso: string) => void;
  onToast?: (message: string) => void;
}

interface ShiftLinkOption {
  date: string;
  label: string;
}

function formatShortDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

function extractReminderDateAndTime(startAt: string, tz: string): { dateIso: string; timeLabel: string } {
  const trimmed = (startAt || '').trim();
  const localMatch = trimmed.match(/^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}))?/);
  if (localMatch && !trimmed.endsWith('Z') && !/[+-]\d{2}:\d{2}$/.test(trimmed)) {
    const timePart = localMatch[2] || '';
    return {
      dateIso: localMatch[1],
      timeLabel: timePart && timePart !== '00:00' ? timePart : '',
    };
  }
  const ms = parseUtcOrLocalTimestamp(trimmed, tz);
  if (!Number.isNaN(ms)) {
    const dateIso = getIsoDateInTimeZone(ms, tz);
    const hhmm = formatUtcInHomeTimeHHMM(ms, tz);
    return { dateIso, timeLabel: hhmm !== '00:00' ? hhmm : '' };
  }
  return { dateIso: '', timeLabel: '' };
}

export const ScheduleRemindersPanel: React.FC<Props> = ({
  uid,
  homeTimeZone,
  shiftTypes,
  rotaConfig,
  rotaPatterns,
  dayOverrides,
  manualShifts,
  myPartnerShifts,
  privateEvents,
  sharedEvents,
  partnerSharedEvents,
  partnership,
  partnerDisplayName,
  isOnline,
  mode = 'all',
  onInspectDate,
  onToast,
}) => {
  const tz = homeTimeZone || rotaConfig?.timeZone || rotaPatterns[0]?.timeZone || DEFAULT_TIME_ZONE;
  const todayIso = useMemo(() => getIsoDateInTimeZone(Date.now(), tz), [tz]);
  const partnerFirstName = partnerDisplayName?.trim().split(/\s+/)[0] || 'Partner';

  const [showForm, setShowForm] = useState(false);
  const [title, setTitle] = useState('');
  const [date, setDate] = useState(todayIso);
  const [time, setTime] = useState('09:00');
  const [selectedShiftLink, setSelectedShiftLink] = useState('');
  const [shareWithPartner, setShareWithPartner] = useState(mode === 'shared');
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Resolve available shifts on the selected date so user can optionally link the reminder to a shift
  const shiftOptionsForDate = useMemo<ShiftLinkOption[]>(() => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return [];
    const options: ShiftLinkOption[] = [];
    const seen = new Set<string>();

    const resolvedDay = generateRotaRange(
      date,
      1,
      rotaConfig,
      shiftTypes,
      dayOverrides,
      manualShifts,
      rotaPatterns,
      tz
    )[0];

    if (resolvedDay) {
      for (const sh of resolvedDay.shifts) {
        const label = `${sh.label} (${sh.startTime}–${sh.endTime})`;
        if (!seen.has(label)) {
          seen.add(label);
          options.push({ date, label });
        }
      }
    }

    for (const ps of myPartnerShifts) {
      if (ps.shiftCategory === 'off') continue;
      const startMs = parseUtcOrLocalTimestamp(ps.startAt, tz);
      const endMs = parseUtcOrLocalTimestamp(ps.endAt, tz);
      if (Number.isNaN(startMs) || Number.isNaN(endMs)) continue;
      if (getIsoDateInTimeZone(startMs, tz) !== date) continue;
      const label = `${ps.title} (${formatUtcInHomeTimeHHMM(startMs, tz)}–${formatUtcInHomeTimeHHMM(endMs, tz)})`;
      if (!seen.has(label)) {
        seen.add(label);
        options.push({ date, label });
      }
    }

    return options;
  }, [date, rotaConfig, shiftTypes, dayOverrides, manualShifts, rotaPatterns, myPartnerShifts, tz]);

  // Filtered reminders list based on mode ('private' in Schedule, 'shared' in Together, or 'all')
  const mergedReminders = useMemo(() => {
    type ReminderItem = (PrivateEvent | SharedEvent) & {
      isShared: boolean;
      isPartnerOwned: boolean;
    };
    const items: ReminderItem[] = [];

    if (mode !== 'shared') {
      for (const ev of privateEvents) {
        if (ev.kind === 'reminder') {
          items.push({ ...ev, isShared: false, isPartnerOwned: false });
        }
      }
    }
    if (mode !== 'private') {
      for (const ev of sharedEvents) {
        if (ev.kind === 'reminder') {
          items.push({ ...ev, isShared: true, isPartnerOwned: false });
        }
      }
      if (partnership) {
        for (const ev of partnerSharedEvents) {
          if (ev.kind === 'reminder') {
            items.push({ ...ev, isShared: true, isPartnerOwned: true });
          }
        }
      }
    }

    return items.sort((a, b) => {
      if (Boolean(a.completed) !== Boolean(b.completed)) {
        return a.completed ? 1 : -1;
      }
      return (a.startAt || '').localeCompare(b.startAt || '');
    });
  }, [privateEvents, sharedEvents, partnerSharedEvents, partnership, mode]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline || !title.trim() || !date) return;
    if (mode === 'shared' && !partnership) return;
    const isSharedTarget =
      mode === 'shared' ? true : mode === 'private' ? false : Boolean(partnership && shareWithPartner);
    setSaving(true);
    try {
      const matchedShift = shiftOptionsForDate.find((opt) => opt.label === selectedShiftLink);
      await createEventOrReminder(uid, {
        title: title.trim(),
        kind: 'reminder',
        startAt: time ? `${date}T${time}` : `${date}T00:00`,
        endAt: '',
        location: '',
        note: '',
        isShared: isSharedTarget,
        linkedShiftDate: matchedShift ? matchedShift.date : '',
        linkedShiftLabel: matchedShift ? matchedShift.label : '',
      });
      setTitle('');
      setSelectedShiftLink('');
      setShareWithPartner(mode === 'shared');
      setShowForm(false);
      onToast?.(
        isSharedTarget
          ? `Shared reminder added with ${partnerFirstName}.`
          : 'Private reminder added.'
      );
    } catch {
      onToast?.('Could not save reminder.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleDone = async (item: (typeof mergedReminders)[number]) => {
    if (!isOnline || item.isPartnerOwned) return;
    setBusyId(item.id);
    try {
      await toggleEventCompleted(uid, item.id, item.isShared, !item.completed);
    } finally {
      setBusyId(null);
    }
  };

  const handleTogglePrivacy = async (item: (typeof mergedReminders)[number]) => {
    if (!isOnline || !partnership || item.isPartnerOwned) return;
    setBusyId(item.id);
    try {
      await moveEventPrivacy(uid, item, item.isShared);
      onToast?.(
        item.isShared
          ? 'Moved reminder to private.'
          : `Shared reminder with ${partnerFirstName}.`
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (item: (typeof mergedReminders)[number]) => {
    if (!isOnline || item.isPartnerOwned) return;
    setBusyId(item.id);
    try {
      await deleteEventOrReminder(uid, item.id, item.isShared);
    } finally {
      setBusyId(null);
    }
  };

  const headingText =
    mode === 'private'
      ? 'Private reminders'
      : mode === 'shared'
        ? 'Shared reminders'
        : 'Reminders';
  const openCount = mergedReminders.filter((r) => !r.completed).length;

  return (
    <section className="rounded-3xl border border-slate-200/80 dark:border-white/[0.08] bg-white/95 dark:bg-[#0F1A2E]/95 p-5 sm:p-6 shadow-sm space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Bell className={`w-4 h-4 shrink-0 ${mode === 'shared' ? 'text-teal-500' : 'text-amber-500'}`} />
            <h2 className="font-display text-base sm:text-lg font-semibold text-slate-900 dark:text-white truncate">
              {headingText}
            </h2>
            {openCount > 0 && (
              <span className="text-xs font-semibold tabular-nums text-slate-500 dark:text-slate-400">
                · {openCount}
              </span>
            )}
          </div>
          {mode === 'private' && (
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">
              <Lock className="w-3 h-3 shrink-0" />
              <span>Private unless you share one</span>
            </p>
          )}
          {mode === 'shared' && partnership && (
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Visible to you and {partnerFirstName}
            </p>
          )}
        </div>
        <button
          type="button"
          disabled={!isOnline || (mode === 'shared' && !partnership)}
          onClick={() => setShowForm((v) => !v)}
          className="tap-press min-h-[40px] px-3.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>{showForm ? 'Close' : 'Add reminder'}</span>
        </button>
      </div>

      {showForm && (
        <form
          onSubmit={(e) => void handleCreate(e)}
          className="rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-slate-50 dark:bg-[#081020] p-4 space-y-3"
        >
          <input
            type="text"
            required
            maxLength={120}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Reminder title (e.g. Pack uniform, MOT, Pick up prescription)"
            className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0F1A2E] px-3.5 text-sm text-slate-900 dark:text-white"
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="min-w-0">
              <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Date</label>
              <input
                type="date"
                required
                value={date}
                onChange={(e) => {
                  setDate(e.target.value);
                  setSelectedShiftLink('');
                }}
                className="w-full min-w-0 max-w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0F1A2E] px-2.5 text-sm tabular-nums text-slate-900 dark:text-white"
              />
            </div>
            <div className="min-w-0">
              <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Time</label>
              <input
                type="time"
                value={time}
                onChange={(e) => setTime(e.target.value)}
                className="w-full min-w-0 max-w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0F1A2E] px-2.5 text-sm tabular-nums text-slate-900 dark:text-white"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
              Link to shift (optional)
            </label>
            <select
              value={selectedShiftLink}
              onChange={(e) => setSelectedShiftLink(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0F1A2E] px-3 text-sm text-slate-900 dark:text-white"
            >
              <option value="">No shift linked</option>
              {shiftOptionsForDate.map((opt) => (
                <option key={opt.label} value={opt.label}>
                  {opt.label}
                </option>
              ))}
            </select>
            {shiftOptionsForDate.length === 0 && (
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                No shifts scheduled on {formatShortDate(date)}.
              </p>
            )}
          </div>

          {mode === 'all' && partnership && (
            <label className="flex min-h-[36px] items-center gap-2.5 text-xs text-slate-700 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={shareWithPartner}
                onChange={(e) => setShareWithPartner(e.target.checked)}
                className="h-4 w-4 accent-teal-500"
              />
              <span>Share with {partnerFirstName} (private by default)</span>
            </label>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving || !title.trim() || !isOnline}
              className="tap-press min-h-[44px] px-5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-semibold cursor-pointer disabled:opacity-50"
            >
              {saving ? 'Saving…' : 'Save reminder'}
            </button>
          </div>
        </form>
      )}

      {mergedReminders.length === 0 ? (
        <p className="text-sm text-slate-500 dark:text-slate-400 py-1">
          {mode === 'shared'
            ? partnership
              ? `No shared reminders with ${partnerFirstName} yet.`
              : 'Link with a partner in Plans to share reminders.'
            : 'No reminders yet.'}
        </p>
      ) : (
        <div className="divide-y divide-slate-200/70 dark:divide-white/[0.06]">
          {mergedReminders.map((item) => {
            const isBusy = busyId === item.id;
            return (
              <div
                key={`${item.isShared ? 'sh' : 'pr'}_${item.isPartnerOwned ? 'p' : 'm'}_${item.id}`}
                className="py-3 first:pt-0 last:pb-0 flex items-start justify-between gap-2.5"
              >
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  <button
                    type="button"
                    disabled={item.isPartnerOwned || isBusy || !isOnline}
                    onClick={() => void handleToggleDone(item)}
                    aria-label={item.completed ? 'Mark not done' : 'Mark done'}
                    className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:text-teal-500 disabled:opacity-50 cursor-pointer"
                  >
                    {item.completed ? (
                      <CheckCircle2 className="w-5 h-5 text-teal-500" />
                    ) : (
                      <Circle className="w-5 h-5" />
                    )}
                  </button>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`text-sm font-semibold ${
                          item.completed
                            ? 'line-through text-slate-400 dark:text-slate-500'
                            : 'text-slate-900 dark:text-white'
                        }`}
                      >
                        {item.title}
                      </span>
                      {item.isShared && (
                        <SharedBadge
                          label={item.isPartnerOwned ? `From ${partnerFirstName}` : 'Shared'}
                        />
                      )}
                    </div>

                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {(() => {
                        const parsed = extractReminderDateAndTime(item.startAt, tz);
                        return parsed.dateIso ? (
                          <button
                            type="button"
                            onClick={() => onInspectDate?.(parsed.dateIso)}
                            className="hover:text-teal-600 dark:hover:text-teal-300 cursor-pointer"
                          >
                            {formatShortDate(parsed.dateIso)}
                            {parsed.timeLabel ? ` · ${parsed.timeLabel}` : ''}
                          </button>
                        ) : null;
                      })()}

                      {item.linkedShiftLabel && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 dark:bg-white/[0.08] px-1.5 py-0.5 text-[11px] font-medium text-slate-700 dark:text-slate-200">
                          <CalendarClock className="w-3 h-3 text-teal-500" />
                          <span>{item.linkedShiftLabel}</span>
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {!item.isPartnerOwned && (
                  <div className="flex items-center gap-1 shrink-0">
                    {partnership && (
                      <button
                        type="button"
                        disabled={isBusy || !isOnline}
                        onClick={() => void handleTogglePrivacy(item)}
                        title={
                          item.isShared
                            ? 'Make private'
                            : `Share with ${partnerFirstName}`
                        }
                        aria-label={item.isShared ? 'Make reminder private' : 'Share reminder'}
                        className={`min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl cursor-pointer transition ${
                          item.isShared
                            ? 'bg-teal-500/12 text-teal-600 dark:text-teal-300'
                            : 'text-slate-400 hover:text-teal-600 dark:hover:text-teal-300'
                        }`}
                      >
                        {item.isShared ? (
                          <Lock className="w-4 h-4" />
                        ) : (
                          <Share2 className="w-4 h-4" />
                        )}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={isBusy || !isOnline}
                      onClick={() => void handleDelete(item)}
                      aria-label={`Delete ${item.title}`}
                      className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 cursor-pointer disabled:opacity-40"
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
    </section>
  );
};
