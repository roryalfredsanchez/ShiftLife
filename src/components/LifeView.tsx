import React, { useState } from 'react';
import {
  Lock,
  Plus,
  Trash2,
  CheckCircle2,
  Circle,
  Pin,
  Flame,
} from 'lucide-react';
import type { Goal, Habit, LifeTask, PrivateNote, TaskPriority } from '../types';
import {
  createGoal,
  createHabit,
  createLifeTask,
  createPrivateNote,
  deleteGoal,
  deleteHabit,
  deleteLifeTask,
  deletePrivateNote,
  toggleHabitForDate,
  toggleLifeTask,
  togglePinNote,
  updateGoalProgress,
} from '../services/firestoreService';
import { formatShortDate, todayIsoDate } from '../utils/format';

interface Props {
  uid: string;
  tasks: LifeTask[];
  habits: Habit[];
  goals: Goal[];
  notes: PrivateNote[];
}

type LifeTab = 'tasks' | 'habits' | 'goals' | 'notes';

export const LifeView: React.FC<Props> = ({ uid, tasks, habits, goals, notes }) => {
  const [tab, setTab] = useState<LifeTab>('tasks');

  // Task form
  const [taskTitle, setTaskTitle] = useState('');
  const [taskPriority, setTaskPriority] = useState<TaskPriority>('medium');
  const [taskDue, setTaskDue] = useState('');

  // Habit form
  const [habitTitle, setHabitTitle] = useState('');
  const [habitTarget, setHabitTarget] = useState('5');

  // Goal form
  const [goalTitle, setGoalTitle] = useState('');
  const [goalCategory, setGoalCategory] = useState('Personal');
  const [goalTarget, setGoalTarget] = useState('100');
  const [goalCurrent, setGoalCurrent] = useState('0');
  const [goalUnit, setGoalUnit] = useState('hrs');
  const [goalDate, setGoalDate] = useState('');

  // Note form
  const [noteTitle, setNoteTitle] = useState('');
  const [noteBody, setNoteBody] = useState('');

  const [busy, setBusy] = useState(false);
  const today = todayIsoDate();

  const handleAddTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!taskTitle.trim()) return;
    setBusy(true);
    try {
      await createLifeTask(uid, {
        title: taskTitle,
        priority: taskPriority,
        dueDate: taskDue,
        notes: '',
      });
      setTaskTitle('');
      setTaskDue('');
    } finally {
      setBusy(false);
    }
  };

  const handleAddHabit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!habitTitle.trim()) return;
    setBusy(true);
    try {
      await createHabit(uid, habitTitle, parseInt(habitTarget, 10) || 4);
      setHabitTitle('');
    } finally {
      setBusy(false);
    }
  };

  const handleAddGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!goalTitle.trim()) return;
    setBusy(true);
    try {
      await createGoal(uid, {
        title: goalTitle,
        category: goalCategory,
        targetValue: parseFloat(goalTarget) || 100,
        currentValue: parseFloat(goalCurrent) || 0,
        unit: goalUnit || 'units',
        targetDate: goalDate,
        notes: '',
      });
      setGoalTitle('');
      setGoalCurrent('0');
      setGoalDate('');
    } finally {
      setBusy(false);
    }
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteTitle.trim()) return;
    setBusy(true);
    try {
      await createPrivateNote(uid, noteTitle, noteBody);
      setNoteTitle('');
      setNoteBody('');
    } finally {
      setBusy(false);
    }
  };

  const sortedNotes = [...notes].sort((a, b) => Number(b.pinned) - Number(a.pinned));

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
          My Life
        </h2>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400 inline-flex items-center gap-1.5">
          <Lock className="w-3.5 h-3.5 text-amber-500 shrink-0" />
          <span>Strictly private · Tasks, habits, goals, and notes are never shared with anyone</span>
        </p>
      </div>

      {/* Sub-navigation tabs */}
      <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 max-w-full overflow-x-auto">
        {(
          [
            { id: 'tasks', label: `Tasks (${tasks.filter((t) => !t.completed).length})` },
            { id: 'habits', label: `Habits (${habits.length})` },
            { id: 'goals', label: `Goals (${goals.length})` },
            { id: 'notes', label: `Notes (${notes.length})` },
          ] as Array<{ id: LifeTab; label: string }>
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`min-h-[40px] px-4 py-1.5 rounded-lg text-xs sm:text-sm font-medium whitespace-nowrap cursor-pointer transition-colors ${
              tab === item.id
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-50 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* TASKS */}
      {tab === 'tasks' && (
        <div className="space-y-5">
          <form
            onSubmit={(e) => void handleAddTask(e)}
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col sm:flex-row gap-3"
          >
            <input
              required
              maxLength={140}
              value={taskTitle}
              onChange={(e) => setTaskTitle(e.target.value)}
              placeholder="Add a private task..."
              className="flex-1 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 text-sm text-slate-900 dark:text-slate-100"
            />
            <select
              value={taskPriority}
              onChange={(e) => setTaskPriority(e.target.value as TaskPriority)}
              className="min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100"
            >
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
            </select>
            <input
              type="date"
              value={taskDue}
              onChange={(e) => setTaskDue(e.target.value)}
              className="min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
            />
            <button
              type="submit"
              disabled={busy}
              className="min-h-[44px] px-5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Add Task</span>
            </button>
          </form>

          {tasks.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 text-sm text-slate-500 dark:text-slate-400">
              No private tasks yet.
            </div>
          ) : (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800">
              {tasks.map((task) => (
                <div key={task.id} className="p-4 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <button
                      type="button"
                      onClick={() => void toggleLifeTask(uid, task.id, !task.completed)}
                      aria-label={task.completed ? 'Mark task incomplete' : 'Mark task complete'}
                      className="min-h-[44px] min-w-[44px] -ml-2 flex items-center justify-center text-slate-400 hover:text-emerald-500 cursor-pointer shrink-0"
                    >
                      {task.completed ? (
                        <CheckCircle2 className="w-5 h-5 text-emerald-500" />
                      ) : (
                        <Circle className="w-5 h-5" />
                      )}
                    </button>
                    <div className="min-w-0">
                      <p
                        className={`text-sm sm:text-base font-semibold truncate ${
                          task.completed
                            ? 'line-through text-slate-400 dark:text-slate-500'
                            : 'text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        {task.title}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 capitalize">
                        {task.priority} priority
                        {task.dueDate ? ` · Due ${formatShortDate(task.dueDate)}` : ''}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void deleteLifeTask(uid, task.id)}
                    aria-label={`Delete ${task.title}`}
                    className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* HABITS */}
      {tab === 'habits' && (
        <div className="space-y-5">
          <form
            onSubmit={(e) => void handleAddHabit(e)}
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col sm:flex-row gap-3"
          >
            <input
              required
              maxLength={100}
              value={habitTitle}
              onChange={(e) => setHabitTitle(e.target.value)}
              placeholder="Habit (e.g. Daylight walk, Meal prep before nights)"
              className="flex-1 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 text-sm text-slate-900 dark:text-slate-100"
            />
            <select
              value={habitTarget}
              onChange={(e) => setHabitTarget(e.target.value)}
              className="min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100"
            >
              {[1, 2, 3, 4, 5, 6, 7].map((n) => (
                <option key={n} value={n}>
                  {n}x / week
                </option>
              ))}
            </select>
            <button
              type="submit"
              disabled={busy}
              className="min-h-[44px] px-5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Add Habit</span>
            </button>
          </form>

          {habits.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 text-sm text-slate-500 dark:text-slate-400">
              No habits tracked yet. Build shift-friendly routines above.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {habits.map((habit) => {
                const doneToday = habit.completedDates.includes(today);
                return (
                  <div
                    key={habit.id}
                    className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex items-center justify-between gap-4"
                  >
                    <div className="min-w-0 space-y-1">
                      <p className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {habit.title}
                      </p>
                      <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span>Target {habit.targetPerWeek}x/wk</span>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1 font-mono-tabular text-amber-700 dark:text-amber-400 font-medium">
                          <Flame className="w-3.5 h-3.5" />
                          {habit.streakCount}d streak
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void toggleHabitForDate(uid, habit, today)}
                        className={`min-h-[44px] px-4 rounded-xl text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                          doneToday
                            ? 'bg-emerald-500 text-slate-950'
                            : 'border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        {doneToday ? 'Done Today' : 'Check In'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void deleteHabit(uid, habit.id)}
                        aria-label={`Delete ${habit.title}`}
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
      )}

      {/* GOALS */}
      {tab === 'goals' && (
        <div className="space-y-5">
          <form
            onSubmit={(e) => void handleAddGoal(e)}
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                required
                maxLength={120}
                value={goalTitle}
                onChange={(e) => setGoalTitle(e.target.value)}
                placeholder="Goal title (e.g. Emergency Fund, Flight Hours)"
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 text-sm text-slate-900 dark:text-slate-100"
              />
              <input
                maxLength={50}
                value={goalCategory}
                onChange={(e) => setGoalCategory(e.target.value)}
                placeholder="Category (Savings, Career, Fitness)"
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <input
                type="number"
                min="0"
                step="any"
                value={goalCurrent}
                onChange={(e) => setGoalCurrent(e.target.value)}
                placeholder="Current"
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
              />
              <input
                type="number"
                min="1"
                step="any"
                required
                value={goalTarget}
                onChange={(e) => setGoalTarget(e.target.value)}
                placeholder="Target"
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
              />
              <input
                maxLength={30}
                value={goalUnit}
                onChange={(e) => setGoalUnit(e.target.value)}
                placeholder="Unit (USD, km, hrs)"
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100"
              />
              <input
                type="date"
                value={goalDate}
                onChange={(e) => setGoalDate(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="min-h-[44px] px-5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Add Goal</span>
            </button>
          </form>

          {goals.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 text-sm text-slate-500 dark:text-slate-400">
              No personal goals added yet.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {goals.map((g) => {
                const pct = Math.min(100, Math.round((g.currentValue / g.targetValue) * 100));
                const step = g.targetValue >= 1000 ? 100 : g.targetValue >= 100 ? 10 : 1;
                return (
                  <div
                    key={g.id}
                    className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {g.category}
                          {g.targetDate ? ` · Target ${formatShortDate(g.targetDate)}` : ''}
                        </p>
                        <h4 className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {g.title}
                        </h4>
                      </div>
                      <button
                        type="button"
                        onClick={() => void deleteGoal(uid, g.id)}
                        aria-label={`Delete ${g.title}`}
                        className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs font-mono-tabular">
                        <span className="text-slate-700 dark:text-slate-200 font-semibold">
                          {g.currentValue.toLocaleString()} / {g.targetValue.toLocaleString()}{' '}
                          {g.unit}
                        </span>
                        <span className="text-amber-700 dark:text-amber-400 font-semibold">
                          {pct}%
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-amber-500 transition-all"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>

                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() =>
                          void updateGoalProgress(uid, g.id, Math.max(0, g.currentValue - step))
                        }
                        className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-mono-tabular font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                      >
                        -{step}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void updateGoalProgress(uid, g.id, g.currentValue + step)
                        }
                        className="min-h-[40px] px-3 rounded-xl bg-slate-900 dark:bg-slate-800 text-white text-xs font-mono-tabular font-semibold cursor-pointer"
                      >
                        +{step} {g.unit}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* NOTES */}
      {tab === 'notes' && (
        <div className="space-y-5">
          <form
            onSubmit={(e) => void handleAddNote(e)}
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3"
          >
            <input
              required
              maxLength={120}
              value={noteTitle}
              onChange={(e) => setNoteTitle(e.target.value)}
              placeholder="Private note title..."
              className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 text-sm font-medium text-slate-900 dark:text-slate-100"
            />
            <textarea
              rows={3}
              maxLength={4000}
              value={noteBody}
              onChange={(e) => setNoteBody(e.target.value)}
              placeholder="Write thoughts, handover notes, or personal reminders..."
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3.5 text-sm text-slate-900 dark:text-slate-100"
            />
            <button
              type="submit"
              disabled={busy}
              className="min-h-[44px] px-5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Save Private Note</span>
            </button>
          </form>

          {sortedNotes.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 text-sm text-slate-500 dark:text-slate-400">
              No private notes yet.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {sortedNotes.map((n) => (
                <div
                  key={n.id}
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <h4 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                      {n.title}
                    </h4>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => void togglePinNote(uid, n.id, !n.pinned)}
                        aria-label={n.pinned ? 'Unpin note' : 'Pin note'}
                        className={`min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl cursor-pointer ${
                          n.pinned
                            ? 'text-amber-500'
                            : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                        }`}
                      >
                        <Pin className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void deletePrivateNote(uid, n.id)}
                        aria-label={`Delete ${n.title}`}
                        className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                  {n.body && (
                    <p className="text-sm text-slate-600 dark:text-slate-300 whitespace-pre-wrap leading-relaxed">
                      {n.body}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
