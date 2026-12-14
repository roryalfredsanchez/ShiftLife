import React, { useMemo, useState } from 'react';
import { Lock, Plus, Trash2, CheckCircle2, Circle } from 'lucide-react';
import type {
  Budget,
  MoneyEntry,
  MoneyEntryType,
  PrivateShiftDetail,
  Recurrence,
  UserAccount,
} from '../types';
import {
  createBudget,
  createMoneyEntry,
  deleteBudget,
  deleteMoneyEntry,
  toggleMoneyEntryPaid,
} from '../services/firestoreService';
import { formatMoney, formatShortDate, todayIsoDate } from '../utils/format';

interface Props {
  uid: string;
  account: UserAccount;
  moneyEntries: MoneyEntry[];
  budgets: Budget[];
  shiftDetails: PrivateShiftDetail[];
}

const TYPE_LABELS: Record<MoneyEntryType, string> = {
  pay: 'Paycheck',
  overtime: 'Overtime',
  bill: 'Bill',
  expense: 'Expense',
};

export const MoneyView: React.FC<Props> = ({
  uid,
  account,
  moneyEntries,
  budgets,
  shiftDetails,
}) => {
  const [filterType, setFilterType] = useState<'all' | MoneyEntryType>('all');
  const [type, setType] = useState<MoneyEntryType>('bill');
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('Housing');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(todayIsoDate());
  const [dueDate, setDueDate] = useState('');
  const [recurring, setRecurring] = useState<Recurrence>('monthly');
  const [notes, setNotes] = useState('');
  const [savingEntry, setSavingEntry] = useState(false);

  const [budgetCat, setBudgetCat] = useState('');
  const [budgetLimit, setBudgetLimit] = useState('');
  const [savingBudget, setSavingBudget] = useState(false);

  const currentMonth = todayIsoDate().slice(0, 7);

  const summary = useMemo(() => {
    const estimatedShiftPay = shiftDetails.reduce((sum, d) => sum + d.estimatedPay, 0);
    const loggedPay = moneyEntries
      .filter((e) => e.type === 'pay')
      .reduce((sum, e) => sum + e.amount, 0);
    const overtimeMoney = moneyEntries
      .filter((e) => e.type === 'overtime')
      .reduce((sum, e) => sum + e.amount, 0);
    const unpaidBills = moneyEntries
      .filter((e) => e.type === 'bill' && !e.isPaid)
      .reduce((sum, e) => sum + e.amount, 0);
    const monthSpending = moneyEntries
      .filter(
        (e) =>
          (e.type === 'expense' || e.type === 'bill') &&
          e.date.startsWith(currentMonth)
      )
      .reduce((sum, e) => sum + e.amount, 0);
    return { estimatedShiftPay, loggedPay, overtimeMoney, unpaidBills, monthSpending };
  }, [moneyEntries, shiftDetails, currentMonth]);

  const categorySpendMap = useMemo(() => {
    const map: Record<string, number> = {};
    for (const e of moneyEntries) {
      if ((e.type === 'expense' || e.type === 'bill') && e.date.startsWith(currentMonth)) {
        const key = e.category.trim().toLowerCase();
        map[key] = (map[key] || 0) + e.amount;
      }
    }
    return map;
  }, [moneyEntries, currentMonth]);

  const filteredEntries = useMemo(
    () =>
      moneyEntries
        .filter((e) => filterType === 'all' || e.type === filterType)
        .sort((a, b) => b.date.localeCompare(a.date)),
    [moneyEntries, filterType]
  );

  const handleAddEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    const numAmount = parseFloat(amount);
    if (!title.trim() || !Number.isFinite(numAmount) || numAmount < 0) return;
    setSavingEntry(true);
    try {
      await createMoneyEntry(uid, {
        type,
        title,
        category,
        amount: numAmount,
        date,
        dueDate: type === 'bill' ? dueDate : '',
        isPaid: type !== 'bill',
        recurring,
        notes,
      });
      setTitle('');
      setAmount('');
      setDueDate('');
      setNotes('');
    } finally {
      setSavingEntry(false);
    }
  };

  const handleAddBudget = async (e: React.FormEvent) => {
    e.preventDefault();
    const lim = parseFloat(budgetLimit);
    if (!budgetCat.trim() || !Number.isFinite(lim) || lim <= 0) return;
    setSavingBudget(true);
    try {
      await createBudget(uid, budgetCat, lim);
      setBudgetCat('');
      setBudgetLimit('');
    } finally {
      setSavingBudget(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
          My Money
        </h2>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400 inline-flex items-center gap-1.5">
          <Lock className="w-3.5 h-3.5 text-amber-500 shrink-0" />
          <span>Strictly private · Pay, overtime money, bills, and budgets are locked to your account</span>
        </p>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Estimated shift pay (scheduled)
          </p>
          <p className="mt-2 font-mono-tabular text-2xl font-bold text-emerald-700 dark:text-emerald-400">
            {formatMoney(summary.estimatedShiftPay, account.currency)}
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Logged pay + overtime
          </p>
          <p className="mt-2 font-mono-tabular text-2xl font-bold text-slate-900 dark:text-slate-50">
            {formatMoney(summary.loggedPay + summary.overtimeMoney, account.currency)}
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Unpaid bills due
          </p>
          <p className="mt-2 font-mono-tabular text-2xl font-bold text-amber-700 dark:text-amber-400">
            {formatMoney(summary.unpaidBills, account.currency)}
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            This month&apos;s outflows
          </p>
          <p className="mt-2 font-mono-tabular text-2xl font-bold text-slate-900 dark:text-slate-50">
            {formatMoney(summary.monthSpending, account.currency)}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Log money entry + list */}
        <div className="lg:col-span-7 space-y-6">
          <form
            onSubmit={(e) => void handleAddEntry(e)}
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4"
          >
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Add Pay, Overtime, Bill, or Expense
            </h3>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {(['pay', 'overtime', 'bill', 'expense'] as MoneyEntryType[]).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setType(t)}
                  className={`min-h-[44px] rounded-xl text-xs sm:text-sm font-semibold cursor-pointer transition-colors ${
                    type === t
                      ? 'bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {TYPE_LABELS[t]}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                required
                maxLength={120}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Description (e.g. Rent, Weekend OT, Groceries)"
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 text-sm text-slate-900 dark:text-slate-100"
              />
              <input
                required
                type="number"
                min="0"
                max="10000000"
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder={`Amount (${account.currency})`}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                required
                maxLength={50}
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder="Category"
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 text-sm text-slate-900 dark:text-slate-100"
              />
              <input
                type="date"
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
              />
              <select
                value={recurring}
                onChange={(e) => setRecurring(e.target.value as Recurrence)}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100"
              >
                <option value="none">One-off</option>
                <option value="weekly">Weekly</option>
                <option value="fortnightly">Fortnightly</option>
                <option value="monthly">Monthly</option>
              </select>
            </div>

            {type === 'bill' && (
              <div>
                <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                  Bill due date (optional)
                </label>
                <input
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={savingEntry}
              className="w-full min-h-[44px] rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
            >
              <Plus className="w-4 h-4" />
              <span>{savingEntry ? 'Saving...' : `Add ${TYPE_LABELS[type]}`}</span>
            </button>
          </form>

          {/* Ledger */}
          <div className="space-y-3">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Ledger ({filteredEntries.length})
              </h3>
              <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                {(['all', 'pay', 'overtime', 'bill', 'expense'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setFilterType(t)}
                    className={`min-h-[34px] px-2.5 rounded-lg text-xs font-medium capitalize cursor-pointer ${
                      filterType === t
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-50'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>

            {filteredEntries.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 text-sm text-slate-500 dark:text-slate-400">
                No money entries in this view yet.
              </div>
            ) : (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800">
                {filteredEntries.map((entry) => {
                  const isIncome = entry.type === 'pay' || entry.type === 'overtime';
                  return (
                    <div
                      key={entry.id}
                      className="p-4 flex items-center justify-between gap-3"
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        {entry.type === 'bill' && (
                          <button
                            type="button"
                            onClick={() => void toggleMoneyEntryPaid(uid, entry.id, !entry.isPaid)}
                            aria-label={entry.isPaid ? 'Mark bill unpaid' : 'Mark bill paid'}
                            className="min-h-[44px] min-w-[44px] -ml-2 flex items-center justify-center text-slate-400 hover:text-emerald-500 cursor-pointer shrink-0"
                          >
                            {entry.isPaid ? (
                              <CheckCircle2 className="w-5 h-5 text-emerald-500" />
                            ) : (
                              <Circle className="w-5 h-5" />
                            )}
                          </button>
                        )}
                        <div className="min-w-0 space-y-0.5 pt-0.5">
                          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 flex-wrap">
                            <span>{TYPE_LABELS[entry.type]}</span>
                            <span aria-hidden="true">·</span>
                            <span>{entry.category}</span>
                            <span aria-hidden="true">·</span>
                            <span>{formatShortDate(entry.date)}</span>
                            {entry.type === 'bill' && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span
                                  className={
                                    entry.isPaid
                                      ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                                      : 'text-amber-600 dark:text-amber-400 font-medium'
                                  }
                                >
                                  {entry.isPaid ? 'Paid' : 'Unpaid'}
                                </span>
                              </>
                            )}
                          </div>
                          <p className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {entry.title}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className={`font-mono-tabular text-sm sm:text-base font-bold ${
                            isIncome
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-slate-900 dark:text-slate-100'
                          }`}
                        >
                          {isIncome ? '+' : '-'}
                          {formatMoney(entry.amount, account.currency)}
                        </span>
                        <button
                          type="button"
                          onClick={() => void deleteMoneyEntry(uid, entry.id)}
                          aria-label={`Delete ${entry.title}`}
                          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Right: Monthly Budgets */}
        <div className="lg:col-span-5 space-y-6">
          <form
            onSubmit={(e) => void handleAddBudget(e)}
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4"
          >
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Monthly Category Budgets
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                required
                maxLength={50}
                value={budgetCat}
                onChange={(e) => setBudgetCat(e.target.value)}
                placeholder="Category (e.g. Groceries)"
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 text-sm text-slate-900 dark:text-slate-100"
              />
              <input
                required
                type="number"
                min="1"
                max="10000000"
                step="10"
                value={budgetLimit}
                onChange={(e) => setBudgetLimit(e.target.value)}
                placeholder={`Monthly cap (${account.currency})`}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
              />
            </div>
            <button
              type="submit"
              disabled={savingBudget}
              className="w-full min-h-[44px] rounded-xl bg-slate-900 dark:bg-slate-800 text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
            >
              {savingBudget ? 'Adding...' : 'Set Budget Cap'}
            </button>
          </form>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Budget Progress ({currentMonth})
              </h3>
            </div>

            {budgets.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Set a category budget above to track your monthly spending automatically.
              </p>
            ) : (
              <div className="space-y-4">
                {budgets.map((b) => {
                  const spent = categorySpendMap[b.category.trim().toLowerCase()] || 0;
                  const pct = Math.min(100, Math.round((spent / b.monthlyLimit) * 100));
                  const over = spent > b.monthlyLimit;
                  return (
                    <div key={b.id} className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-sm">
                        <span className="font-semibold text-slate-900 dark:text-slate-100">
                          {b.category}
                        </span>
                        <div className="flex items-center gap-2">
                          <span
                            className={`font-mono-tabular text-xs font-medium ${
                              over
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {formatMoney(spent, account.currency)} /{' '}
                            {formatMoney(b.monthlyLimit, account.currency)}
                          </span>
                          <button
                            type="button"
                            onClick={() => void deleteBudget(uid, b.id)}
                            aria-label={`Delete ${b.category} budget`}
                            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-500 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                      <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${
                            over ? 'bg-rose-500' : pct > 80 ? 'bg-amber-500' : 'bg-emerald-500'
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
