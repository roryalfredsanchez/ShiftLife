import React, { useMemo } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  ComposedChart,
  Line,
} from 'recharts';
import { Lock } from 'lucide-react';
import type {
  Habit,
  MoneyEntry,
  PartnerShift,
  PrivateShiftDetail,
  SleepLog,
  UserAccount,
  WellbeingCheckin,
} from '../types';
import { computeHoursBetween, formatMoney } from '../utils/format';

interface Props {
  account: UserAccount;
  shifts: PartnerShift[];
  shiftDetails: PrivateShiftDetail[];
  sleepLogs: SleepLog[];
  checkins: WellbeingCheckin[];
  moneyEntries: MoneyEntry[];
  habits: Habit[];
}

export const InsightsView: React.FC<Props> = ({
  account,
  shifts,
  shiftDetails,
  sleepLogs,
  checkins,
  moneyEntries,
  habits,
}) => {
  const shiftHoursByCategory = useMemo(() => {
    const totals: Record<string, number> = {
      Day: 0,
      Night: 0,
      Swing: 0,
      'On-Call': 0,
      Travel: 0,
    };
    const mapKey: Record<string, string> = {
      day: 'Day',
      night: 'Night',
      swing: 'Swing',
      on_call: 'On-Call',
      travel: 'Travel',
    };
    for (const s of shifts) {
      const k = mapKey[s.shiftCategory];
      if (!k) continue;
      totals[k] = Math.round((totals[k] + computeHoursBetween(s.startAt, s.endAt)) * 10) / 10;
    }
    return Object.entries(totals).map(([name, hours]) => ({ name, hours }));
  }, [shifts]);

  const sleepAndFatigueSeries = useMemo(() => {
    const dateSet = new Set<string>();
    sleepLogs.forEach((l) => dateSet.add(l.date));
    checkins.forEach((c) => dateSet.add(c.date));
    const dates = Array.from(dateSet).sort().slice(-10);

    return dates.map((d) => {
      const daySleep = sleepLogs
        .filter((l) => l.date === d)
        .reduce((sum, l) => sum + l.durationHours, 0);
      const dayCheckins = checkins.filter((c) => c.date === d);
      const avgFatigue =
        dayCheckins.length > 0
          ? Math.round(
              (dayCheckins.reduce((sum, c) => sum + c.fatigueLevel, 0) / dayCheckins.length) * 10
            ) / 10
          : null;
      return {
        date: d.slice(5),
        sleepHours: Math.round(daySleep * 10) / 10,
        fatigue: avgFatigue,
      };
    });
  }, [sleepLogs, checkins]);

  const totals = useMemo(() => {
    const totalShiftHours = shifts.reduce(
      (sum, s) => sum + computeHoursBetween(s.startAt, s.endAt),
      0
    );
    const totalOvertimeHours = shiftDetails.reduce((sum, d) => sum + d.overtimeHours, 0);
    const totalEstimatedPay = shiftDetails.reduce((sum, d) => sum + d.estimatedPay, 0);
    const avgSleep =
      sleepLogs.length > 0
        ? Math.round(
            (sleepLogs.reduce((sum, l) => sum + l.durationHours, 0) / sleepLogs.length) * 10
          ) / 10
        : null;
    const totalOutflow = moneyEntries
      .filter((m) => m.type === 'bill' || m.type === 'expense')
      .reduce((sum, m) => sum + m.amount, 0);
    const totalLoggedIncome = moneyEntries
      .filter((m) => m.type === 'pay' || m.type === 'overtime')
      .reduce((sum, m) => sum + m.amount, 0);
    const bestStreak = habits.reduce((max, h) => Math.max(max, h.streakCount), 0);

    return {
      totalShiftHours: Math.round(totalShiftHours * 10) / 10,
      totalOvertimeHours: Math.round(totalOvertimeHours * 10) / 10,
      totalEstimatedPay,
      avgSleep,
      totalOutflow,
      totalLoggedIncome,
      bestStreak,
    };
  }, [shifts, shiftDetails, sleepLogs, moneyEntries, habits]);

  const observations = useMemo(() => {
    const notes: string[] = [];
    const nightSleep = sleepLogs.filter((s) => s.sleepType === 'night');
    const dayRecovery = sleepLogs.filter((s) => s.sleepType === 'day_recovery');

    if (nightSleep.length > 0 && dayRecovery.length > 0) {
      const avgNight =
        Math.round(
          (nightSleep.reduce((s, l) => s + l.durationHours, 0) / nightSleep.length) * 10
        ) / 10;
      const avgDay =
        Math.round(
          (dayRecovery.reduce((s, l) => s + l.durationHours, 0) / dayRecovery.length) * 10
        ) / 10;
      notes.push(
        `Your daytime recovery sleep averages ${avgDay}h compared to ${avgNight}h for standard night sleep.`
      );
    } else if (totals.avgSleep !== null) {
      notes.push(
        totals.avgSleep < 7
          ? `Your logged sleep averages ${totals.avgSleep}h—consider protecting an extra 45–60 minutes after night or swing rotations.`
          : `Your logged sleep averages ${totals.avgSleep}h across ${sleepLogs.length} entries.`
      );
    }

    if (totals.totalOvertimeHours > 0) {
      notes.push(
        `You have ${totals.totalOvertimeHours} overtime hours logged across your shifts (${formatMoney(
          totals.totalEstimatedPay,
          account.currency
        )} estimated total shift earnings).`
      );
    }

    if (totals.bestStreak > 0) {
      notes.push(`Longest active habit streak: ${totals.bestStreak} consecutive days.`);
    }

    if (notes.length === 0) {
      notes.push(
        'Log shifts, sleep, and money entries to see personal patterns across your work and recovery rhythm.'
      );
    }
    return notes;
  }, [sleepLogs, totals, account.currency]);

  const hasChartData = shifts.length > 0 || sleepAndFatigueSeries.length > 0;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
          Insights
        </h2>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400 inline-flex items-center gap-1.5">
          <Lock className="w-3.5 h-3.5 text-amber-500 shrink-0" />
          <span>Computed privately on your device from your own records · Never shared</span>
        </p>
      </div>

      {/* Summary metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Total shift hours
          </p>
          <p className="mt-2 font-mono-tabular text-2xl font-bold text-slate-900 dark:text-slate-50">
            {totals.totalShiftHours}h
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Overtime hours
          </p>
          <p className="mt-2 font-mono-tabular text-2xl font-bold text-amber-700 dark:text-amber-400">
            {totals.totalOvertimeHours}h
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Overall avg sleep
          </p>
          <p className="mt-2 font-mono-tabular text-2xl font-bold text-sky-700 dark:text-sky-400">
            {totals.avgSleep !== null ? `${totals.avgSleep}h` : '—'}
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Net logged balance
          </p>
          <p className="mt-2 font-mono-tabular text-2xl font-bold text-emerald-700 dark:text-emerald-400">
            {formatMoney(totals.totalLoggedIncome - totals.totalOutflow, account.currency)}
          </p>
        </div>
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Shift Hours by Category
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Total scheduled hours across shift types
            </p>
          </div>
          {shifts.length === 0 ? (
            <div className="h-56 flex items-center justify-center text-sm text-slate-500 dark:text-slate-400">
              Add shifts in My Schedule to see your rotation mix.
            </div>
          ) : (
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={shiftHoursByCategory}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" />
                  <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#94A3B8' }} />
                  <YAxis tick={{ fontSize: 12, fill: '#94A3B8' }} unit="h" />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0F172A',
                      border: '1px solid #334155',
                      borderRadius: '12px',
                      color: '#F8FAFC',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="hours" name="Hours" fill="#F59E0B" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Sleep Hours vs Fatigue Trend
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Last 10 logged dates (blue bars: sleep hours · amber line: fatigue 1–5)
            </p>
          </div>
          {sleepAndFatigueSeries.length === 0 ? (
            <div className="h-56 flex items-center justify-center text-sm text-slate-500 dark:text-slate-400">
              Log sleep and fatigue check-ins in My Wellbeing to track recovery.
            </div>
          ) : (
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={sleepAndFatigueSeries}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" />
                  <XAxis dataKey="date" tick={{ fontSize: 12, fill: '#94A3B8' }} />
                  <YAxis yAxisId="left" tick={{ fontSize: 12, fill: '#94A3B8' }} unit="h" />
                  <YAxis
                    yAxisId="right"
                    orientation="right"
                    domain={[0, 5]}
                    tick={{ fontSize: 12, fill: '#94A3B8' }}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0F172A',
                      border: '1px solid #334155',
                      borderRadius: '12px',
                      color: '#F8FAFC',
                      fontSize: '12px',
                    }}
                  />
                  <Bar
                    yAxisId="left"
                    dataKey="sleepHours"
                    name="Sleep (h)"
                    fill="#38BDF8"
                    radius={[6, 6, 0, 0]}
                  />
                  <Line
                    yAxisId="right"
                    type="monotone"
                    dataKey="fatigue"
                    name="Fatigue (1-5)"
                    stroke="#F59E0B"
                    strokeWidth={2.5}
                    dot={{ r: 4 }}
                    connectNulls
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Practical observations */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-3">
        <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
          {hasChartData ? 'Patterns from your data' : 'Ready for your data'}
        </h3>
        <ul className="space-y-2.5 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
          {observations.map((obs, idx) => (
            <li key={idx} className="flex items-start gap-2.5">
              <span className="font-mono-tabular text-xs font-semibold text-amber-600 dark:text-amber-400 mt-0.5">
                0{idx + 1}.
              </span>
              <span>{obs}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
};
