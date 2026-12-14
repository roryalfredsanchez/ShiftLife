import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Circle,
  Compass,
  Dices,
  Pin,
  Plus,
  Sparkles,
  StickyNote,
  Trash2,
} from 'lucide-react';
import type {
  CoupleIdea,
  CoupleIdeaCategory,
  CoupleIdeaDuration,
  HouseholdNote,
  HouseholdNoteKind,
} from '../types';
import {
  addCoupleIdea,
  addHouseholdNote,
  deleteCoupleIdea,
  deleteHouseholdNote,
  toggleCoupleIdeaDone,
  updateHouseholdNote,
} from '../services/firestoreService';
import { diffDays, getIsoDateInTimeZone } from '../utils/rotaEngine';
import { SharedBadge } from './SharedBadge';

interface Props {
  pairId: string;
  uid: string;
  myDisplayName: string;
  partnerFirstName: string;
  homeTimeZone: string;
  nextTogetherLengthHours: number | null;
  coupleIdeas: CoupleIdea[];
  householdNotes: HouseholdNote[];
}

const IDEA_CATEGORIES: Array<{ value: CoupleIdeaCategory; label: string }> = [
  { value: 'food', label: 'Food & drink' },
  { value: 'outdoors', label: 'Outdoors' },
  { value: 'at_home', label: 'At home' },
  { value: 'day_trip', label: 'Day trip' },
  { value: 'treat', label: 'Treat' },
];

const IDEA_DURATIONS: Array<{ value: CoupleIdeaDuration; label: string }> = [
  { value: 'quick', label: '1–3 hours' },
  { value: 'half_day', label: 'Half day' },
  { value: 'full_day', label: 'Full day' },
];

const NOTE_KINDS: Array<{ value: HouseholdNoteKind; label: string }> = [
  { value: 'note', label: 'Note' },
  { value: 'chore', label: 'Chore' },
  { value: 'countdown', label: 'Countdown' },
];

export const TogetherHubPanel: React.FC<Props> = ({
  pairId,
  uid,
  myDisplayName,
  partnerFirstName,
  homeTimeZone,
  nextTogetherLengthHours,
  coupleIdeas,
  householdNotes,
}) => {
  const [activeTab, setActiveTab] = useState<'ideas' | 'board'>('ideas');
  const todayIso = useMemo(() => getIsoDateInTimeZone(Date.now(), homeTimeZone), [homeTimeZone]);

  // Couple ideas state
  const [ideaTitle, setIdeaTitle] = useState('');
  const [ideaCat, setIdeaCat] = useState<CoupleIdeaCategory>('food');
  const [ideaDur, setIdeaDur] = useState<CoupleIdeaDuration>('quick');
  const [ideaNotes, setIdeaNotes] = useState('');
  const [addingIdea, setAddingIdea] = useState(false);
  const [pickedIdeaId, setPickedIdeaId] = useState<string | null>(null);

  // Home board state
  const [noteText, setNoteText] = useState('');
  const [noteKind, setNoteKind] = useState<HouseholdNoteKind>('note');
  const [noteDate, setNoteDate] = useState('');
  const [addingNote, setAddingNote] = useState(false);
  const [hubError, setHubError] = useState<string | null>(null);

  const myFirstName = myDisplayName.trim().split(/\s+/)[0] || 'Me';

  const unfinishedIdeas = useMemo(() => coupleIdeas.filter((i) => !i.done), [coupleIdeas]);
  const finishedIdeas = useMemo(() => coupleIdeas.filter((i) => i.done), [coupleIdeas]);

  const sortedNotes = useMemo(() => {
    return [...householdNotes].sort((a, b) => {
      if (a.done !== b.done) return a.done ? 1 : -1;
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return (a.targetDate || '9999').localeCompare(b.targetDate || '9999');
    });
  }, [householdNotes]);

  const handleAddIdea = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ideaTitle.trim()) return;
    setAddingIdea(true);
    setHubError(null);
    try {
      await addCoupleIdea(pairId, uid, myFirstName, {
        title: ideaTitle.trim(),
        category: ideaCat,
        durationBucket: ideaDur,
        notes: ideaNotes.trim(),
      });
      setIdeaTitle('');
      setIdeaNotes('');
    } catch {
      setHubError('Could not save idea right now.');
    } finally {
      setAddingIdea(false);
    }
  };

  const handlePickIdeaForNextWindow = () => {
    if (unfinishedIdeas.length === 0) return;
    let pool = unfinishedIdeas;
    if (nextTogetherLengthHours !== null) {
      const matching = unfinishedIdeas.filter((idea) => {
        if (nextTogetherLengthHours < 3.5) return idea.durationBucket === 'quick';
        if (nextTogetherLengthHours < 7) return idea.durationBucket !== 'full_day';
        return true;
      });
      if (matching.length > 0) pool = matching;
    }
    const candidates =
      pool.length > 1 && pickedIdeaId ? pool.filter((i) => i.id !== pickedIdeaId) : pool;
    const chosen = candidates[Math.floor(Math.random() * candidates.length)];
    if (chosen) setPickedIdeaId(chosen.id);
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteText.trim()) return;
    setAddingNote(true);
    setHubError(null);
    try {
      await addHouseholdNote(pairId, uid, myFirstName, {
        text: noteText.trim(),
        kind: noteKind,
        targetDate: noteDate,
        pinned: noteKind === 'countdown',
      });
      setNoteText('');
      setNoteDate('');
    } catch {
      setHubError('Could not save note right now.');
    } finally {
      setAddingNote(false);
    }
  };

  const pickedIdea = coupleIdeas.find((i) => i.id === pickedIdeaId) ?? null;

  return (
    <section
      aria-label="Ideas and home board"
      className="rounded-3xl border border-teal-200/70 dark:border-teal-400/20 bg-white/95 dark:bg-[#0F1A2E]/95 p-5 sm:p-6 shadow-sm space-y-4"
    >
      {hubError && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs font-medium text-rose-700 dark:text-rose-300"
        >
          {hubError}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white">
            Ideas &amp; home board
          </h2>
          <SharedBadge label={`Shared with ${partnerFirstName}`} />
        </div>
      </div>

      {/* 2-Tab Switcher: Ideas | Home board */}
      <div className="grid grid-cols-2 gap-1.5 rounded-2xl bg-slate-100 p-1 dark:bg-[#081020]">
        <button
          type="button"
          onClick={() => setActiveTab('ideas')}
          className={`tap-press flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl px-2 text-xs font-semibold transition sm:text-sm cursor-pointer ${
            activeTab === 'ideas'
              ? 'bg-white text-slate-900 shadow-xs dark:bg-[#172642] dark:text-white'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          <Compass className="h-4 w-4 text-amber-500 shrink-0" />
          <span>Ideas ({unfinishedIdeas.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('board')}
          className={`tap-press flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl px-2 text-xs font-semibold transition sm:text-sm cursor-pointer ${
            activeTab === 'board'
              ? 'bg-white text-slate-900 shadow-xs dark:bg-[#172642] dark:text-white'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          <StickyNote className="h-4 w-4 text-indigo-400 shrink-0" />
          <span>Home board ({sortedNotes.filter((n) => !n.done).length})</span>
        </button>
      </div>

      {/* TAB 1: DATE & DAY-OFF IDEAS */}
      {activeTab === 'ideas' && (
        <div className="space-y-4">
          {unfinishedIdeas.length > 0 && (
            <div className="hero-aurora-amber rounded-2xl border border-amber-400/30 bg-amber-500/[0.06] p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                {pickedIdea ? (
                  <p className="font-display text-base font-bold text-slate-900 dark:text-white">
                    Try: {pickedIdea.title}
                    {pickedIdea.notes ? ` — ${pickedIdea.notes}` : ''}
                  </p>
                ) : (
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    Pick an idea for your next free window together.
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={handlePickIdeaForNextWindow}
                className="tap-press flex min-h-[40px] items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 text-xs font-semibold text-slate-950 hover:bg-amber-400 cursor-pointer shrink-0"
              >
                <Dices className="h-4 w-4" />
                <span>{pickedIdea ? 'Pick another' : 'Pick idea'}</span>
              </button>
            </div>
          )}

          <form onSubmit={handleAddIdea} className="space-y-2.5">
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={ideaTitle}
                onChange={(e) => setIdeaTitle(e.target.value)}
                maxLength={120}
                placeholder="Add a date or day-off idea..."
                className="min-h-[44px] flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-[#081020] dark:text-white"
              />
              <select
                value={ideaCat}
                onChange={(e) => setIdeaCat(e.target.value as CoupleIdeaCategory)}
                aria-label="Idea category"
                className="min-h-[44px] sm:w-36 rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-[#081020] dark:text-white"
              >
                {IDEA_CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
              <select
                value={ideaDur}
                onChange={(e) => setIdeaDur(e.target.value as CoupleIdeaDuration)}
                aria-label="Idea duration"
                className="min-h-[44px] sm:w-32 rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-[#081020] dark:text-white"
              >
                {IDEA_DURATIONS.map((d) => (
                  <option key={d.value} value={d.value}>
                    {d.label}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                disabled={addingIdea || !ideaTitle.trim()}
                className="tap-press flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-4 text-sm font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-40 cursor-pointer shrink-0"
              >
                <Plus className="h-4 w-4" />
                <span>Add</span>
              </button>
            </div>
            <input
              type="text"
              value={ideaNotes}
              onChange={(e) => setIdeaNotes(e.target.value)}
              maxLength={200}
              placeholder="Optional note..."
              className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-xs text-slate-900 placeholder:text-slate-400 dark:border-slate-700 dark:bg-[#081020] dark:text-white"
            />
          </form>

          {coupleIdeas.length === 0 ? (
            <p className="rounded-2xl bg-slate-50 px-4 py-6 text-center text-sm text-slate-500 dark:bg-[#081020]/70 dark:text-slate-400">
              Save restaurants, walks, or day trips for when you’re both off.
            </p>
          ) : (
            <div className="space-y-2">
              {[...unfinishedIdeas, ...finishedIdeas].map((idea) => (
                <div
                  key={idea.id}
                  className={`flex items-center justify-between gap-3 rounded-2xl px-3.5 py-3 ${
                    pickedIdeaId === idea.id
                      ? 'bg-amber-500/15 border border-amber-500/40'
                      : 'bg-slate-50 dark:bg-[#081020]/75'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => toggleCoupleIdeaDone(pairId, idea.id, !idea.done)}
                    className="flex min-h-[40px] min-w-0 flex-1 items-center gap-3 text-left cursor-pointer"
                  >
                    {idea.done ? (
                      <CheckCircle2 className="h-5 w-5 shrink-0 text-teal-500" />
                    ) : (
                      <Circle className="h-5 w-5 shrink-0 text-slate-400" />
                    )}
                    <div className="min-w-0">
                      <p
                        className={`truncate text-sm font-semibold ${
                          idea.done
                            ? 'text-slate-400 line-through'
                            : 'text-slate-900 dark:text-white'
                        }`}
                      >
                        {idea.title}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {IDEA_CATEGORIES.find((c) => c.value === idea.category)?.label} ·{' '}
                        {IDEA_DURATIONS.find((d) => d.value === idea.durationBucket)?.label} ·{' '}
                        {idea.addedByName}
                        {idea.notes ? ` · ${idea.notes}` : ''}
                      </p>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteCoupleIdea(pairId, idea.id)}
                    aria-label={`Delete ${idea.title}`}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-500/10 hover:text-rose-500 cursor-pointer"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: HOME BOARD */}
      {activeTab === 'board' && (
        <div className="space-y-4">
          <form onSubmit={handleAddNote} className="space-y-2.5">
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={noteText}
                onChange={(e) => setNoteText(e.target.value)}
                maxLength={240}
                placeholder="Handover note, chore, or reminder..."
                className="min-h-[44px] flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-[#081020] dark:text-white"
              />
              <select
                value={noteKind}
                onChange={(e) => setNoteKind(e.target.value as HouseholdNoteKind)}
                aria-label="Board item type"
                className="min-h-[44px] sm:w-32 rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-[#081020] dark:text-white"
              >
                {NOTE_KINDS.map((k) => (
                  <option key={k.value} value={k.value}>
                    {k.label}
                  </option>
                ))}
              </select>
              <input
                type="date"
                value={noteDate}
                onChange={(e) => setNoteDate(e.target.value)}
                aria-label="Optional target date"
                className="min-h-[44px] sm:w-40 rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm tabular-nums text-slate-900 dark:border-slate-700 dark:bg-[#081020] dark:text-white"
              />
              <button
                type="submit"
                disabled={addingNote || !noteText.trim()}
                className="tap-press flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-4 text-sm font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-40 cursor-pointer shrink-0"
              >
                <Plus className="h-4 w-4" />
                <span>Post</span>
              </button>
            </div>
          </form>

          {sortedNotes.length === 0 ? (
            <p className="rounded-2xl bg-slate-50 px-4 py-6 text-center text-sm text-slate-500 dark:bg-[#081020]/70 dark:text-slate-400">
              Post shift handover notes or household chores here.
            </p>
          ) : (
            <div className="space-y-2">
              {sortedNotes.map((note) => {
                const daysUntil = note.targetDate ? diffDays(todayIso, note.targetDate) : null;
                return (
                  <div
                    key={note.id}
                    className={`flex items-center justify-between gap-3 rounded-2xl px-3.5 py-3 ${
                      note.pinned && !note.done
                        ? 'bg-indigo-500/10 border border-indigo-400/25'
                        : 'bg-slate-50 dark:bg-[#081020]/75'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => updateHouseholdNote(pairId, note.id, { done: !note.done })}
                      className="flex min-h-[40px] min-w-0 flex-1 items-center gap-3 text-left cursor-pointer"
                    >
                      {note.done ? (
                        <CheckCircle2 className="h-5 w-5 shrink-0 text-teal-500" />
                      ) : note.kind === 'countdown' ? (
                        <Sparkles className="h-5 w-5 shrink-0 text-amber-500" />
                      ) : (
                        <Circle className="h-5 w-5 shrink-0 text-slate-400" />
                      )}
                      <div className="min-w-0">
                        <p
                          className={`text-sm font-medium ${
                            note.done
                              ? 'text-slate-400 line-through'
                              : 'text-slate-900 dark:text-white'
                          }`}
                        >
                          {note.text}
                        </p>
                        <p className="mt-0.5 text-xs tabular-nums text-slate-500 dark:text-slate-400">
                          {note.kind === 'chore'
                            ? 'Chore'
                            : note.kind === 'countdown'
                              ? 'Countdown'
                              : 'Note'}{' '}
                          · {note.addedByName}
                          {daysUntil !== null && !note.done
                            ? daysUntil === 0
                              ? ' · Today'
                              : daysUntil > 0
                                ? ` · In ${daysUntil} ${daysUntil === 1 ? 'day' : 'days'}`
                                : ` · ${Math.abs(daysUntil)}d ago`
                            : ''}
                        </p>
                      </div>
                    </button>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          updateHouseholdNote(pairId, note.id, { pinned: !note.pinned })
                        }
                        aria-label={note.pinned ? 'Unpin note' : 'Pin note'}
                        className={`flex h-9 w-9 items-center justify-center rounded-lg cursor-pointer ${
                          note.pinned
                            ? 'text-indigo-500 bg-indigo-500/15'
                            : 'text-slate-400 hover:text-indigo-400'
                        }`}
                      >
                        <Pin className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteHouseholdNote(pairId, note.id)}
                        aria-label="Delete note"
                        className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-500/10 hover:text-rose-500 cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
