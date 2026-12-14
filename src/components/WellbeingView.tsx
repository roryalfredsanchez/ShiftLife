import React, { useMemo, useState } from 'react';
import { Lock, Moon, Battery, Trash2, Plus } from 'lucide-react';
import type { SleepLog, SleepType, WellbeingCheckin, WellbeingMood } from '../types';
import {
  createSleepLog,
  createWellbeingCheckin,
  deleteSleepLog,
  deleteWellbeingCheckin,
} from '../services/firestoreService';
import { computeSleepDuration, formatShortDate, todayIsoDate } from '../utils/format';

interface Props {
  uid: string;
  sleepLogs: SleepLog[];
  checkins: WellbeingCheckin[];
}

const SLEEP_TYPE_LABELS: Record<SleepType, string> = {
  night: 'Night Sleep',
  day_recovery: 'Day Recovery Sleep',
  nap: 'Recovery Nap',
};

const MOOD_LABELS: Record<WellbeingMood, string> = {
  great: 'Energised',
  steady: 'Steady',
  stretched: 'Stretched',
  drained: 'Drained',
};

export const WellbeingView: React.FC<Props> = ({ uid, sleepLogs, checkins }) => {
  const [date, setDate] = useState(todayIsoDate());
  const [bedtime, setBedtime] = useState('08:30');
  const [wakeTime, setWakeTime] = useState('15:30');
  const [quality, setQuality] = useState(4);
  const [sleepType, setSleepType] = useState<SleepType>('day_recovery');
  const [sleepNotes, setSleepNotes] = useState('');
  const [savingSleep, setSavingSleep] = useState(false);

  const [checkDate, setCheckDate] = useState(todayIsoDate());
  const [energyLevel, setEnergyLevel] = useState(4);
  const [fatigueLevel, setFatigueLevel] = useState(2);
  const [mood, setMood] = useState<WellbeingMood>('steady');
  const [caffeineOk, setCaffeineOk] = useState(true);
  const [checkNotes, setCheckNotes] = useState('');
  const [savingCheck, setSavingCheck] = useState(false);

  const computedDuration = computeSleepDuration(bedtime, wakeTime);

  const stats = useMemo(() => {
    const recentSleep = sleepLogs.slice(0, 7);
    const recentChecks = checkins.slice(0, 7);
    const avgSleep =
      recentSleep.length > 0
        ? Math.round(
            (recentSleep.reduce((s, l) => s + l.durationHours, 0) / recentSleep.length) * 10
          ) / 10
        : null;
    const avgEnergy =
      recentChecks.length > 0
        ? Math.round(
            (recentChecks.reduce((s, c) => s + c.energyLevel, 0) / recentChecks.length) * 10
          ) / 10
        : null;
    const avgFatigue =
      recentChecks.length > 0
        ? Math.round(
            (recentChecks.reduce((s, c) => s + c.fatigueLevel, 0) / recentChecks.length) * 10
          ) / 10
        : null;
    return { avgSleep, avgEnergy, avgFatigue };
  }, [sleepLogs, checkins]);

  const handleLogSleep = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSleep(true);
    try {
      await createSleepLog(uid, {
        date,
        bedtime,
        wakeTime,
        durationHours: computedDuration,
        quality,
        sleepType,
        notes: sleepNotes,
      });
      setSleepNotes('');
    } finally {
      setSavingSleep(false);
    }
  };

  const handleLogCheckin = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingCheck(true);
    try {
      await createWellbeingCheckin(uid, {
        date: checkDate,
        energyLevel,
        fatigueLevel,
        mood,
        caffeineCutoffOk: caffeineOk,
        notes: checkNotes,
      });
      setCheckNotes('');
    } finally {
      setSavingCheck(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
          My Wellbeing
        </h2>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400 inline-flex items-center gap-1.5">
          <Lock className="w-3.5 h-3.5 text-amber-500 shrink-0" />
          <span>Strictly private · Sleep logs, energy, and fatigue ratings are never visible to your partner</span>
        </p>
      </div>

      {/* 7-day summary metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Recent avg sleep (last 7 logs)
          </p>
          <p className="mt-2 font-mono-tabular text-3xl font-bold text-slate-900 dark:text-slate-50">
            {stats.avgSleep !== null ? `${stats.avgSleep}h` : '—'}
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Average energy (1–5)
          </p>
          <p className="mt-2 font-mono-tabular text-3xl font-bold text-emerald-700 dark:text-emerald-400">
            {stats.avgEnergy !== null ? `${stats.avgEnergy} / 5` : '—'}
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Average fatigue (1–5)
          </p>
          <p className="mt-2 font-mono-tabular text-3xl font-bold text-amber-700 dark:text-amber-400">
            {stats.avgFatigue !== null ? `${stats.avgFatigue} / 5` : '—'}
          </p>
        </div>
      </div>

      {/* Two-column quick loggers */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Sleep logger */}
        <form
          onSubmit={(e) => void handleLogSleep(e)}
          className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Moon className="w-5 h-5 text-sky-500" />
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Log Sleep
              </h3>
            </div>
            <span className="font-mono-tabular text-sm font-semibold text-sky-700 dark:text-sky-400">
              {computedDuration} hrs
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Date</label>
              <input
                type="date"
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                Sleep window type
              </label>
              <select
                value={sleepType}
                onChange={(e) => setSleepType(e.target.value as SleepType)}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100"
              >
                <option value="night">Night Sleep</option>
                <option value="day_recovery">Day Recovery Sleep</option>
                <option value="nap">Recovery Nap</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                Asleep at
              </label>
              <input
                type="time"
                required
                value={bedtime}
                onChange={(e) => setBedtime(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                Woke at
              </label>
              <input
                type="time"
                required
                value={wakeTime}
                onChange={(e) => setWakeTime(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1.5">
              Sleep quality ({quality} / 5)
            </label>
            <div className="grid grid-cols-5 gap-2">
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setQuality(n)}
                  className={`min-h-[44px] rounded-xl font-mono-tabular text-sm font-semibold cursor-pointer transition-colors ${
                    quality === n
                      ? 'bg-sky-500 text-slate-950'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>

          <input
            maxLength={600}
            value={sleepNotes}
            onChange={(e) => setSleepNotes(e.target.value)}
            placeholder="Optional private note (blackout mask, noise, shift recovery...)"
            className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 text-sm text-slate-900 dark:text-slate-100"
          />

          <button
            type="submit"
            disabled={savingSleep}
            className="w-full min-h-[44px] rounded-xl bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
          >
            <Plus className="w-4 h-4" />
            <span>{savingSleep ? 'Saving...' : 'Save Sleep Log'}</span>
          </button>
        </form>

        {/* Energy & Fatigue Check-in */}
        <form
          onSubmit={(e) => void handleLogCheckin(e)}
          className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Battery className="w-5 h-5 text-emerald-500" />
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Energy &amp; Fatigue Check-in
              </h3>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Date</label>
              <input
                type="date"
                required
                value={checkDate}
                onChange={(e) => setCheckDate(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                Overall feel
              </label>
              <select
                value={mood}
                onChange={(e) => setMood(e.target.value as WellbeingMood)}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100"
              >
                <option value="great">Energised</option>
                <option value="steady">Steady</option>
                <option value="stretched">Stretched</option>
                <option value="drained">Drained</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1.5">
              Energy level ({energyLevel} / 5)
            </label>
            <div className="grid grid-cols-5 gap-2">
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setEnergyLevel(n)}
                  className={`min-h-[44px] rounded-xl font-mono-tabular text-sm font-semibold cursor-pointer transition-colors ${
                    energyLevel === n
                      ? 'bg-emerald-500 text-slate-950'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1.5">
              Fatigue level ({fatigueLevel} / 5 — 5 is exhausted)
            </label>
            <div className="grid grid-cols-5 gap-2">
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setFatigueLevel(n)}
                  className={`min-h-[44px] rounded-xl font-mono-tabular text-sm font-semibold cursor-pointer transition-colors ${
                    fatigueLevel === n
                      ? 'bg-amber-500 text-slate-950'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>

          <label className="flex items-center gap-3 min-h-[44px] cursor-pointer">
            <input
              type="checkbox"
              checked={caffeineOk}
              onChange={(e) => setCaffeineOk(e.target.checked)}
              className="w-5 h-5 rounded accent-amber-500"
            />
            <span className="text-sm text-slate-700 dark:text-slate-300">
              Stayed within caffeine cutoff before sleep window
            </span>
          </label>

          <input
            maxLength={600}
            value={checkNotes}
            onChange={(e) => setCheckNotes(e.target.value)}
            placeholder="Optional private note..."
            className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 text-sm text-slate-900 dark:text-slate-100"
          />

          <button
            type="submit"
            disabled={savingCheck}
            className="w-full min-h-[44px] rounded-xl bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
          >
            <Plus className="w-4 h-4" />
            <span>{savingCheck ? 'Saving...' : 'Save Check-in'}</span>
          </button>
        </form>
      </div>

      {/* History lists */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="space-y-3">
          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Recent Sleep Logs ({sleepLogs.length})
          </h3>
          {sleepLogs.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 text-sm text-slate-500 dark:text-slate-400">
              No sleep logs yet. Log your first recovery or night sleep above.
            </div>
          ) : (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800">
              {sleepLogs.map((log) => (
                <div key={log.id} className="p-4 flex items-center justify-between gap-3">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span>{formatShortDate(log.date)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{SLEEP_TYPE_LABELS[log.sleepType]}</span>
                      <span aria-hidden="true">·</span>
                      <span>Quality {log.quality}/5</span>
                    </div>
                    <p className="font-mono-tabular text-base font-semibold text-slate-900 dark:text-slate-100">
                      {log.durationHours}h ({log.bedtime} – {log.wakeTime})
                    </p>
                    {log.notes && (
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {log.notes}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => void deleteSleepLog(uid, log.id)}
                    aria-label="Delete sleep log"
                    className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-3">
          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Recent Energy &amp; Fatigue Check-ins ({checkins.length})
          </h3>
          {checkins.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 text-sm text-slate-500 dark:text-slate-400">
              No check-ins recorded yet. Track your energy and fatigue after shifts above.
            </div>
          ) : (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800">
              {checkins.map((c) => (
                <div key={c.id} className="p-4 flex items-center justify-between gap-3">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span>{formatShortDate(c.date)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{MOOD_LABELS[c.mood]}</span>
                      <span aria-hidden="true">·</span>
                      <span>{c.caffeineCutoffOk ? 'Caffeine cutoff met' : 'Late caffeine'}</span>
                    </div>
                    <p className="font-mono-tabular text-base font-semibold text-slate-900 dark:text-slate-100">
                      Energy {c.energyLevel}/5 · Fatigue {c.fatigueLevel}/5
                    </p>
                    {c.notes && (
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {c.notes}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => void deleteWellbeingCheckin(uid, c.id)}
                    aria-label="Delete check-in"
                    className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
