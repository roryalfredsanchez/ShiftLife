import React, { useMemo, useState } from 'react';
import { CheckCircle2, CheckSquare, Circle, Lock, Plus, Trash2 } from 'lucide-react';
import type { LifeTask, TaskPriority } from '../types';
import { createLifeTask, deleteLifeTask, toggleLifeTask } from '../services/firestoreService';

interface Props {
  uid: string;
  tasks: LifeTask[];
  isOnline: boolean;
  onToast?: (message: string) => void;
}

function formatDueDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

const PRIORITY_TEXT: Record<TaskPriority, { label: string; className: string }> = {
  high: { label: 'High', className: 'text-rose-600 dark:text-rose-400 font-semibold' },
  medium: { label: 'Normal', className: 'text-slate-500 dark:text-slate-400' },
  low: { label: 'Low', className: 'text-slate-400 dark:text-slate-500' },
};

export const ScheduleTasksPanel: React.FC<Props> = ({ uid, tasks, isOnline, onToast }) => {
  const [showForm, setShowForm] = useState(false);
  const [title, setTitle] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [showCompleted, setShowCompleted] = useState(false);

  const sortedTasks = useMemo(() => {
    const rank: Record<TaskPriority, number> = { high: 0, medium: 1, low: 2 };
    return [...tasks].sort((a, b) => {
      if (a.completed !== b.completed) return a.completed ? 1 : -1;
      if (a.dueDate && b.dueDate && a.dueDate !== b.dueDate) {
        return a.dueDate.localeCompare(b.dueDate);
      }
      if (Boolean(a.dueDate) !== Boolean(b.dueDate)) return a.dueDate ? -1 : 1;
      return rank[a.priority] - rank[b.priority];
    });
  }, [tasks]);

  const openTasks = useMemo(() => sortedTasks.filter((t) => !t.completed), [sortedTasks]);
  const doneTasks = useMemo(() => sortedTasks.filter((t) => t.completed), [sortedTasks]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline || !title.trim()) return;
    setSaving(true);
    try {
      await createLifeTask(uid, {
        title: title.trim(),
        priority,
        dueDate: dueDate.trim(),
        notes: notes.trim(),
      });
      setTitle('');
      setDueDate('');
      setPriority('medium');
      setNotes('');
      setShowForm(false);
      onToast?.('Task added.');
    } catch {
      onToast?.('Could not save task.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (task: LifeTask) => {
    if (!isOnline) return;
    setBusyId(task.id);
    try {
      await toggleLifeTask(uid, task.id, !task.completed);
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (task: LifeTask) => {
    if (!isOnline) return;
    setBusyId(task.id);
    try {
      await deleteLifeTask(uid, task.id);
    } finally {
      setBusyId(null);
    }
  };

  const renderTaskRow = (task: LifeTask) => {
    const busy = busyId === task.id;
    const pr = PRIORITY_TEXT[task.priority] ?? PRIORITY_TEXT.medium;
    return (
      <div key={task.id} className="py-3 first:pt-0 last:pb-0 flex items-start justify-between gap-2.5">
        <div className="flex items-start gap-2.5 min-w-0 flex-1">
          <button
            type="button"
            disabled={busy || !isOnline}
            onClick={() => void handleToggle(task)}
            aria-label={task.completed ? `Mark ${task.title} not done` : `Mark ${task.title} done`}
            className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:text-teal-500 disabled:opacity-40 cursor-pointer"
          >
            {task.completed ? (
              <CheckCircle2 className="w-5 h-5 text-teal-500" />
            ) : (
              <Circle className="w-5 h-5" />
            )}
          </button>

          <div className="min-w-0 flex-1">
            <p
              className={`text-sm font-semibold ${
                task.completed
                  ? 'line-through text-slate-400 dark:text-slate-500'
                  : 'text-slate-900 dark:text-white'
              }`}
            >
              {task.title}
            </p>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs tabular-nums">
              {task.dueDate && (
                <span className="text-slate-500 dark:text-slate-400">
                  Due {formatDueDate(task.dueDate)}
                </span>
              )}
              {task.priority !== 'medium' && (
                <>
                  {task.dueDate && <span className="text-slate-300 dark:text-slate-600">·</span>}
                  <span className={pr.className}>{pr.label}</span>
                </>
              )}
            </div>
            {task.notes && (
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                {task.notes}
              </p>
            )}
          </div>
        </div>

        <button
          type="button"
          disabled={busy || !isOnline}
          onClick={() => void handleDelete(task)}
          aria-label={`Delete ${task.title}`}
          className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 cursor-pointer disabled:opacity-40 shrink-0"
        >
          <Trash2 className="w-4 h-4" />
        </button>
      </div>
    );
  };

  return (
    <section className="rounded-3xl border border-slate-200/80 dark:border-white/[0.08] bg-white/95 dark:bg-[#0F1A2E]/95 p-5 sm:p-6 shadow-sm space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <CheckSquare className="w-4 h-4 text-teal-500 shrink-0" />
            <h2 className="font-display text-base sm:text-lg font-semibold text-slate-900 dark:text-white truncate">
              Private tasks
            </h2>
            {openTasks.length > 0 && (
              <span className="text-xs font-semibold tabular-nums text-slate-500 dark:text-slate-400">
                · {openTasks.length}
              </span>
            )}
          </div>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">
            <Lock className="w-3 h-3 shrink-0" />
            <span>Only visible to you</span>
          </p>
        </div>

        <button
          type="button"
          disabled={!isOnline}
          onClick={() => setShowForm((v) => !v)}
          className="tap-press min-h-[40px] px-3.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>{showForm ? 'Close' : 'Add task'}</span>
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
            maxLength={140}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Task (e.g. Renew car insurance, Wash uniform)"
            className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0F1A2E] px-3.5 text-sm text-slate-900 dark:text-white"
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="min-w-0">
              <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                Due date (optional)
              </label>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full min-w-0 max-w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0F1A2E] px-2.5 text-sm tabular-nums text-slate-900 dark:text-white"
              />
            </div>

            <div className="min-w-0">
              <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                Priority
              </label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as TaskPriority)}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0F1A2E] px-3 text-sm text-slate-900 dark:text-white"
              >
                <option value="low">Low</option>
                <option value="medium">Normal</option>
                <option value="high">High</option>
              </select>
            </div>
          </div>

          <input
            type="text"
            maxLength={300}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Note (optional)"
            className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0F1A2E] px-3.5 text-sm text-slate-900 dark:text-white"
          />

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving || !title.trim() || !isOnline}
              className="tap-press min-h-[44px] px-5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-semibold cursor-pointer disabled:opacity-50"
            >
              {saving ? 'Saving…' : 'Save task'}
            </button>
          </div>
        </form>
      )}

      {openTasks.length === 0 ? (
        <p className="text-sm text-slate-500 dark:text-slate-400 py-1">No open tasks.</p>
      ) : (
        <div className="divide-y divide-slate-200/70 dark:divide-white/[0.06]">
          {openTasks.map(renderTaskRow)}
        </div>
      )}

      {doneTasks.length > 0 && (
        <div className="pt-2 border-t border-slate-200/70 dark:border-white/[0.06]">
          <button
            type="button"
            onClick={() => setShowCompleted((v) => !v)}
            className="text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
          >
            {showCompleted ? 'Hide' : 'Show'} completed ({doneTasks.length})
          </button>
          {showCompleted && (
            <div className="mt-3 divide-y divide-slate-200/70 dark:divide-white/[0.06]">
              {doneTasks.map(renderTaskRow)}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
