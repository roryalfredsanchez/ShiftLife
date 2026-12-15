import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Clock,
  Lock,
  Pencil,
  Plus,
  Repeat,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type { RepeatingCommitment, ShiftColor } from '../types';
import {
  deleteRepeatingCommitment,
  saveRepeatingCommitment,
  updateMinRestHours,
} from '../services/firestoreService';
import { formatUserFriendlyError } from '../firebase';
import { formatCommitmentDaysSummary } from '../utils/clashEngine';
import { getShiftColorStyle, SHIFT_COLORS } from '../utils/shiftColors';
import { SharedBadge } from './SharedBadge';

interface Props {
  uid: string;
  minRestHours?: number;
  privateCommitments: RepeatingCommitment[];
  sharedCommitments: RepeatingCommitment[];
  hasPartner: boolean;
  isOnline: boolean;
  onToast?: (msg: string) => void;
}

const WEEKDAY_BUTTONS: Array<{ value: number; short: string; label: string }> = [
  { value: 1, short: 'Mon', label: 'Monday' },
  { value: 2, short: 'Tue', label: 'Tuesday' },
  { value: 3, short: 'Wed', label: 'Wednesday' },
  { value: 4, short: 'Thu', label: 'Thursday' },
  { value: 5, short: 'Fri', label: 'Friday' },
  { value: 6, short: 'Sat', label: 'Saturday' },
  { value: 0, short: 'Sun', label: 'Sunday' },
];

export const CommitmentsAndRestSetup: React.FC<Props> = ({
  uid,
  minRestHours,
  privateCommitments,
  sharedCommitments,
  hasPartner,
  isOnline,
  onToast,
}) => {
  // Minimum rest time state (no default — blank/0 means off)
  const effectiveRest =
    typeof minRestHours === 'number' && minRestHours > 0 ? minRestHours : 0;
  const [restInput, setRestInput] = useState<string>(effectiveRest > 0 ? String(effectiveRest) : '');
  const [savingRest, setSavingRest] = useState(false);
  const [restError, setRestError] = useState<string | null>(null);

  useEffect(() => {
    setRestInput(effectiveRest > 0 ? String(effectiveRest) : '');
  }, [effectiveRest]);

  // Repeating commitment editor state
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingWasShared, setEditingWasShared] = useState(false);
  const [title, setTitle] = useState('');
  const [daysOfWeek, setDaysOfWeek] = useState<number[]>([1, 2, 3, 4, 5]);
  const [startTime, setStartTime] = useState('15:00');
  const [endTime, setEndTime] = useState('15:45');
  const [endDate, setEndDate] = useState('');
  const [color, setColor] = useState<ShiftColor>('violet');
  const [note, setNote] = useState('');
  const [isShared, setIsShared] = useState(false);
  const [savingCommitment, setSavingCommitment] = useState(false);
  const [commitmentError, setCommitmentError] = useState<string | null>(null);

  const combinedCommitments = useMemo(() => {
    const tagged = [
      ...privateCommitments.map((c) => ({ ...c, isShared: false })),
      ...sharedCommitments.map((c) => ({ ...c, isShared: true })),
    ];
    return tagged.sort((a, b) => a.title.localeCompare(b.title));
  }, [privateCommitments, sharedCommitments]);

  const handleSaveMinRest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline) return;
    setRestError(null);
    const trimmed = restInput.trim();
    if (!trimmed) {
      setSavingRest(true);
      try {
        await updateMinRestHours(uid, 0);
        onToast?.('Minimum rest warning turned off.');
      } catch (err) {
        setRestError(formatUserFriendlyError(err));
      } finally {
        setSavingRest(false);
      }
      return;
    }

    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 24) {
      setRestError('Enter a number between 1 and 24 hours, or clear to turn off.');
      return;
    }

    setSavingRest(true);
    try {
      await updateMinRestHours(uid, parsed);
      onToast?.(
        parsed > 0
          ? `Short-rest warnings set for gaps under ${parsed}h.`
          : 'Minimum rest warning turned off.'
      );
    } catch (err) {
      setRestError(formatUserFriendlyError(err));
    } finally {
      setSavingRest(false);
    }
  };

  const handleClearMinRest = async () => {
    if (!isOnline) return;
    setRestError(null);
    setSavingRest(true);
    try {
      await updateMinRestHours(uid, 0);
      setRestInput('');
      onToast?.('Minimum rest warning turned off.');
    } catch (err) {
      setRestError(formatUserFriendlyError(err));
    } finally {
      setSavingRest(false);
    }
  };

  const resetForm = () => {
    setFormOpen(false);
    setEditingId(null);
    setEditingWasShared(false);
    setTitle('');
    setDaysOfWeek([1, 2, 3, 4, 5]);
    setStartTime('15:00');
    setEndTime('15:45');
    setEndDate('');
    setColor('violet');
    setNote('');
    setIsShared(false);
    setCommitmentError(null);
  };

  const openEdit = (item: RepeatingCommitment & { isShared: boolean }) => {
    setFormOpen(true);
    setEditingId(item.id);
    setEditingWasShared(item.isShared);
    setTitle(item.title);
    setDaysOfWeek(item.daysOfWeek);
    setStartTime(item.startTime);
    setEndTime(item.endTime);
    setEndDate(item.endDate || '');
    setColor(item.color);
    setNote(item.note || '');
    setIsShared(item.isShared);
    setCommitmentError(null);
  };

  const toggleDay = (dayVal: number) => {
    setDaysOfWeek((prev) =>
      prev.includes(dayVal) ? prev.filter((d) => d !== dayVal) : [...prev, dayVal]
    );
  };

  const handleSaveCommitment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline) return;
    setCommitmentError(null);

    if (!title.trim()) {
      setCommitmentError('Add a short name (for example, School pickup or Physio class).');
      return;
    }
    if (daysOfWeek.length === 0) {
      setCommitmentError('Select at least one day of the week.');
      return;
    }

    setSavingCommitment(true);
    try {
      await saveRepeatingCommitment(
        uid,
        {
          title: title.trim(),
          daysOfWeek,
          startTime,
          endTime,
          startDate: '',
          endDate: endDate.trim(),
          color,
          note: note.trim(),
        },
        isShared,
        editingId ?? undefined,
        editingId ? editingWasShared : undefined
      );
      onToast?.(editingId ? 'Repeating commitment updated.' : 'Repeating commitment saved.');
      resetForm();
    } catch (err) {
      setCommitmentError(formatUserFriendlyError(err));
    } finally {
      setSavingCommitment(false);
    }
  };

  const handleDeleteCommitment = async (item: RepeatingCommitment & { isShared: boolean }) => {
    if (!isOnline) return;
    try {
      await deleteRepeatingCommitment(uid, item.id, item.isShared);
      if (editingId === item.id) resetForm();
      onToast?.(`Removed "${item.title}".`);
    } catch (err) {
      setCommitmentError(formatUserFriendlyError(err));
    }
  };

  return (
    <div className="space-y-5">
      {/* 1. MINIMUM REST TIME BETWEEN SHIFTS (NO DEFAULT) */}
      <section className="rounded-3xl border border-slate-200/80 dark:border-white/[0.08] bg-white/95 dark:bg-[#0F1A2E]/95 p-5 sm:p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <Clock className="w-4 h-4 text-amber-500 shrink-0" />
              <h2 className="font-display text-base sm:text-lg font-semibold text-slate-900 dark:text-white">
                Minimum rest between shifts
              </h2>
              <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 dark:bg-white/[0.06] px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                <Lock className="w-3 h-3" />
                Private
              </span>
            </div>
            <p className="mt-1 text-xs sm:text-sm text-slate-500 dark:text-slate-400">
              Flag days where a late finish is followed by an early start with less than your chosen rest gap. Off until you set a number.
            </p>
          </div>
          <span
            className={`shrink-0 rounded-xl px-2.5 py-1 text-xs font-semibold ${
              effectiveRest > 0
                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                : 'bg-slate-100 dark:bg-white/[0.06] text-slate-500 dark:text-slate-400'
            }`}
          >
            {effectiveRest > 0 ? `${effectiveRest}h min` : 'Off'}
          </span>
        </div>

        <form onSubmit={(e) => void handleSaveMinRest(e)} className="flex flex-wrap items-end gap-2.5">
          <div className="w-36">
            <label
              htmlFor="min-rest-hours-input"
              className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1"
            >
              Minimum rest (hours)
            </label>
            <input
              id="min-rest-hours-input"
              type="number"
              min={0}
              max={24}
              step={0.5}
              value={restInput}
              onChange={(e) => setRestInput(e.target.value)}
              placeholder="Not set"
              className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0A1120] px-3 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
            />
          </div>

          <button
            type="submit"
            disabled={!isOnline || savingRest}
            className="tap-press min-h-[42px] px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs sm:text-sm font-semibold cursor-pointer disabled:opacity-50"
          >
            {savingRest ? 'Saving...' : 'Save'}
          </button>

          {effectiveRest > 0 && (
            <button
              type="button"
              disabled={!isOnline || savingRest}
              onClick={() => void handleClearMinRest()}
              className="tap-press min-h-[42px] px-3.5 rounded-xl border border-slate-200 dark:border-white/[0.1] text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.06] cursor-pointer disabled:opacity-50"
            >
              Turn off
            </button>
          )}
        </form>

        {restError && (
          <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">
            {restError}
          </p>
        )}
      </section>

      {/* 2. REPEATING COMMITMENTS (PRIVATE BY DEFAULT) */}
      <section className="rounded-3xl border border-slate-200/80 dark:border-white/[0.08] bg-white/95 dark:bg-[#0F1A2E]/95 p-5 sm:p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <Repeat className="w-4 h-4 text-violet-500 shrink-0" />
              <h2 className="font-display text-base sm:text-lg font-semibold text-slate-900 dark:text-white">
                Repeating commitments
              </h2>
            </div>
            <p className="mt-1 text-xs sm:text-sm text-slate-500 dark:text-slate-400">
              School pickups, classes, or caring duties. Shown on your calendar and checked for clashes. Private unless you share them.
            </p>
          </div>
          {!formOpen && (
            <button
              type="button"
              disabled={!isOnline}
              onClick={() => {
                resetForm();
                setFormOpen(true);
              }}
              className="tap-press min-h-[40px] px-3.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-50"
            >
              <Plus className="w-4 h-4" />
              Add
            </button>
          )}
        </div>

        {formOpen && (
          <form
            onSubmit={(e) => void handleSaveCommitment(e)}
            className="rounded-2xl border border-slate-200/90 dark:border-white/[0.1] bg-slate-50/80 dark:bg-[#0A1120]/70 p-4 space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                {editingId ? 'Edit commitment' : 'New repeating commitment'}
              </h3>
              <button
                type="button"
                onClick={resetForm}
                aria-label="Close form"
                className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Title
                </label>
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  maxLength={80}
                  placeholder="e.g. School pickup, Physio, Caring duty"
                  className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0F1A2E] px-3.5 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <span className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                  Days of the week
                </span>
                <div className="grid grid-cols-7 gap-1.5">
                  {WEEKDAY_BUTTONS.map((day) => {
                    const active = daysOfWeek.includes(day.value);
                    return (
                      <button
                        key={day.value}
                        type="button"
                        aria-pressed={active}
                        aria-label={day.label}
                        onClick={() => toggleDay(day.value)}
                        className={`min-h-[40px] rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                          active
                            ? 'bg-amber-500 text-slate-950'
                            : 'bg-white dark:bg-[#0F1A2E] border border-slate-200 dark:border-white/[0.08] text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {day.short}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Start
                  </label>
                  <input
                    type="time"
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                    required
                    className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0F1A2E] px-3 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    End
                  </label>
                  <input
                    type="time"
                    value={endTime}
                    onChange={(e) => setEndTime(e.target.value)}
                    required
                    className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0F1A2E] px-3 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div className="col-span-2 sm:col-span-1">
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    End date (optional)
                  </label>
                  <input
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0F1A2E] px-3 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex items-center gap-1.5">
                  {SHIFT_COLORS.map((c) => {
                    const active = color === c.id;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setColor(c.id)}
                        aria-label={`Colour ${c.label}`}
                        className={`w-6 h-6 rounded-lg flex items-center justify-center cursor-pointer ${c.swatch} ${
                          active
                            ? 'ring-2 ring-offset-1 ring-slate-900 dark:ring-white ring-offset-white dark:ring-offset-[#0A1120]'
                            : 'opacity-70 hover:opacity-100'
                        }`}
                      >
                        {active && <Check className="w-3 h-3 text-white" />}
                      </button>
                    );
                  })}
                </div>

                {/* Private by default; explicit opt-in share toggle */}
                <button
                  type="button"
                  onClick={() => setIsShared((prev) => !prev)}
                  className={`min-h-[38px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                    isShared
                      ? 'border-teal-500/40 bg-teal-500/12 text-teal-700 dark:text-teal-300'
                      : 'border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0F1A2E] text-slate-700 dark:text-slate-200'
                  }`}
                >
                  {isShared ? (
                    <>
                      <Users className="w-3.5 h-3.5" />
                      Shared with partner
                    </>
                  ) : (
                    <>
                      <Lock className="w-3.5 h-3.5" />
                      Private (only you)
                    </>
                  )}
                </button>
              </div>

              {isShared && !hasPartner && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  No partner linked yet — this stays private until you link in Together.
                </p>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Note (optional)
                </label>
                <input
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  maxLength={300}
                  placeholder="Optional details"
                  className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0F1A2E] px-3.5 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            {commitmentError && (
              <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">
                {commitmentError}
              </p>
            )}

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={resetForm}
                className="min-h-[40px] px-4 rounded-xl border border-slate-200 dark:border-white/[0.1] text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!isOnline || savingCommitment}
                className="tap-press min-h-[40px] px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs sm:text-sm font-semibold cursor-pointer disabled:opacity-50"
              >
                {savingCommitment ? 'Saving...' : editingId ? 'Save changes' : 'Save commitment'}
              </button>
            </div>
          </form>
        )}

        {combinedCommitments.length === 0 ? (
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            No repeating commitments yet. Add weekly routines like school runs or classes to see clashes automatically.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-white/[0.06]">
            {combinedCommitments.map((item) => {
              const style = getShiftColorStyle(item.color);
              return (
                <div
                  key={`${item.isShared ? 's' : 'p'}:${item.id}`}
                  className="py-3 first:pt-1 last:pb-1 flex items-center justify-between gap-3"
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <span className={`mt-1.5 w-2.5 h-2.5 rounded-full shrink-0 ${style.dot}`} />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                          {item.title}
                        </span>
                        {item.isShared ? (
                          <SharedBadge label="Shared" />
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 dark:bg-white/[0.06] px-2 py-0.5 text-[10px] font-medium text-slate-500 dark:text-slate-400">
                            <Lock className="w-2.5 h-2.5" />
                            Private
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {formatCommitmentDaysSummary(item.daysOfWeek)} ·{' '}
                        <span className="font-mono-tabular">
                          {item.startTime}–{item.endTime}
                        </span>
                        {item.endDate ? ` · Ends ${item.endDate}` : ''}
                      </p>
                      {item.note && (
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {item.note}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={!isOnline}
                      onClick={() => openEdit(item)}
                      aria-label={`Edit ${item.title}`}
                      className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.06] cursor-pointer disabled:opacity-40"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={!isOnline}
                      onClick={() => void handleDeleteCommitment(item)}
                      aria-label={`Delete ${item.title}`}
                      className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 cursor-pointer disabled:opacity-40"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
