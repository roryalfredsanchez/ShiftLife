import React, { useMemo, useState } from 'react';
import { CalendarHeart, ChevronLeft, ChevronRight, Plane } from 'lucide-react';
import type { CombinedCalendarViewStyle, ShiftColor } from '../types';
import type { CombinedCalendarDay, CombinedLaneBlock } from '../utils/togetherEngine';
import { formatMinutesAsHours } from '../utils/rotaEngine';
import { getShiftColorStyle } from '../utils/shiftColors';
import { COMBINED_CALENDAR_VIEW_OPTIONS } from '../utils/homeLayout';

interface Props {
  days: CombinedCalendarDay[];
  partnerFirstName: string;
  homeTimeZone: string;
  rangeLabel: string;
  viewStyle?: CombinedCalendarViewStyle;
  onChangeViewStyle?: (style: CombinedCalendarViewStyle) => void;
  onPrevRange: () => void;
  onTodayRange: () => void;
  onNextRange: () => void;
  myLeaveColor?: ShiftColor;
}

function formatDayHeader(iso: string): {
  weekday: string;
  shortLetter: string;
  dayNum: string;
  dayMonth: string;
} {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const weekday = new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone: 'UTC' }).format(dt);
  const dayMonth = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(dt);
  return {
    weekday,
    shortLetter: weekday.slice(0, 1),
    dayNum: String(d),
    dayMonth,
  };
}

function renderBlockRadius(b: CombinedLaneBlock): string {
  if (b.continuesFromPrev && b.continuesToNext) return 'rounded-none';
  if (b.continuesFromPrev) return 'rounded-r-sm rounded-l-none';
  if (b.continuesToNext) return 'rounded-l-sm rounded-r-none';
  return 'rounded-sm';
}

interface PersonDaySummary {
  code: string;
  label: string;
  timeRange: string;
  color: ShiftColor;
  isOff: boolean;
}

function summarizePerson(
  blocks: CombinedLaneBlock[],
  offKind: 'none' | 'rest' | 'leave' = 'none',
  leaveColor: ShiftColor = 'emerald'
): PersonDaySummary {
  const primary = blocks[0];
  if (primary) {
    const shortCode = primary.label
      .replace(/[^A-Za-z0-9]/g, '')
      .slice(0, 3)
      .toUpperCase();
    return {
      code: shortCode || 'SHF',
      label: primary.label,
      timeRange: `${primary.startTimeLabel}–${primary.endTimeLabel}`,
      color: primary.color,
      isOff: false,
    };
  }
  if (offKind === 'leave') {
    return { code: 'AL', label: 'AL', timeRange: 'Full day', color: leaveColor, isOff: true };
  }
  return { code: 'OFF', label: 'Off', timeRange: 'Full day', color: 'emerald', isOff: true };
}

function getTogetherMinutes(day: CombinedCalendarDay): number {
  return day.togetherBands.reduce((sum, b) => sum + b.durationMinutes, 0);
}

function formatTogetherBadge(day: CombinedCalendarDay): string {
  if (day.bothOff && !day.myPartlyUsed) return 'All day';
  const mins = getTogetherMinutes(day);
  if (mins <= 0) return '—';
  const hrs = Math.round((mins / 60) * 10) / 10;
  return Number.isInteger(hrs) ? `${hrs}h` : `${hrs.toFixed(1)}h`;
}

const ExpandedDayCard: React.FC<{
  day: CombinedCalendarDay;
  partnerFirstName: string;
}> = ({ day, partnerFirstName }) => {
  const { weekday, dayMonth } = formatDayHeader(day.date);
  return (
    <div className="mt-2 p-3 rounded-xl bg-white dark:bg-[#0B1324] border border-slate-900/[0.07] dark:border-white/[0.08] space-y-2 text-xs">
      <div className="flex items-center justify-between gap-2">
        <p className="font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
          {weekday} {dayMonth}
          {day.isToday ? ' · Today' : ''}
        </p>
        {day.bothOff && !day.myPartlyUsed && (
          <span className="px-2 py-0.5 rounded-md bg-teal-500/15 text-teal-700 dark:text-teal-300 font-semibold text-[10px]">
            Both off
          </span>
        )}
      </div>

      {day.myPartlyUsed && (
        <p className="text-amber-800 dark:text-amber-300 font-medium bg-amber-500/10 border border-amber-500/25 rounded-lg px-2.5 py-1.5 tabular-nums">
          {day.myBaseDayOffKind === 'leave' ? 'Annual leave' : 'Rest day'} · Partly used ·{' '}
          {formatMinutesAsHours(day.myFreeMinutes)} free remaining
        </p>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <div>
          <p className="font-semibold text-slate-900 dark:text-slate-100 mb-0.5">You</p>
          {day.myPrimaryBlocks.length === 0 ? (
            <p className="text-slate-500 dark:text-slate-400">
              {day.myBaseDayOffKind === 'leave' ? 'Annual leave · Full day' : 'Rest day · Full day'}
            </p>
          ) : (
            <ul className="space-y-0.5 text-slate-700 dark:text-slate-300 tabular-nums">
              {day.myPrimaryBlocks.map((b) => {
                const s = getShiftColorStyle(b.color);
                return (
                  <li key={b.id} className="flex items-center gap-1.5">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${s.dot}`} aria-hidden="true" />
                    <span>
                      <span className={`font-semibold ${s.codeText}`}>{b.label}</span> ·{' '}
                      {b.startTimeLabel}–{b.endTimeLabel}
                      {b.isAwayFromHome ? ' (away)' : ''}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div>
          <p className="font-semibold text-slate-900 dark:text-slate-100 mb-0.5">
            {partnerFirstName}
          </p>
          {day.partnerPrimaryBlocks.length === 0 ? (
            <p className="text-slate-500 dark:text-slate-400">Off duty · Full day</p>
          ) : (
            <ul className="space-y-0.5 text-slate-700 dark:text-slate-300 tabular-nums">
              {day.partnerPrimaryBlocks.map((b) => {
                const s = getShiftColorStyle(b.color);
                return (
                  <li key={b.id} className="flex items-center gap-1.5">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${s.dot}`} aria-hidden="true" />
                    <span>
                      <span className={`font-semibold ${s.codeText}`}>{b.label}</span> ·{' '}
                      {b.startTimeLabel}–{b.endTimeLabel}
                      {b.isAwayFromHome ? ' (away)' : ''}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>

      {day.togetherBands.length > 0 && (
        <div className="pt-1.5 border-t border-slate-900/[0.06] dark:border-white/[0.06] text-teal-700 dark:text-teal-300 tabular-nums">
          <span className="font-medium">Together: </span>
          {day.togetherBands
            .map(
              (b) =>
                `${b.startTimeLabel}–${b.endTimeLabel} (${formatMinutesAsHours(b.durationMinutes)})`
            )
            .join(', ')}
        </div>
      )}

      {day.sharedEvents.length > 0 && (
        <div className="pt-1.5 border-t border-slate-900/[0.06] dark:border-white/[0.06] space-y-0.5">
          <p className="font-medium text-slate-900 dark:text-slate-100">Shared plans</p>
          {day.sharedEvents.map((ev) => (
            <p key={ev.id} className="text-slate-600 dark:text-slate-300">
              {ev.title} · {ev.ownerLabel}
              {ev.location ? ` · ${ev.location}` : ''}
            </p>
          ))}
        </div>
      )}
    </div>
  );
};

export const CombinedTogetherCalendar: React.FC<Props> = ({
  days,
  partnerFirstName,
  homeTimeZone,
  rangeLabel,
  viewStyle = 'compact_list',
  onChangeViewStyle,
  onPrevRange,
  onTodayRange,
  onNextRange,
  myLeaveColor,
}) => {
  const [expandedDate, setExpandedDate] = useState<string | null>(null);
  const [stripWeekIdx, setStripWeekIdx] = useState<0 | 1>(0);

  const selectedDay = useMemo(() => {
    if (expandedDate) {
      const found = days.find((d) => d.date === expandedDate);
      if (found) return found;
    }
    if (viewStyle === 'week_strip' || viewStyle === 'split_month') {
      const today = days.find((d) => d.isToday);
      return today ?? days[0] ?? null;
    }
    return null;
  }, [days, expandedDate, viewStyle]);

  const toggleDate = (iso: string) => {
    setExpandedDate((prev) => (prev === iso ? null : iso));
  };

  // For week_strip, show 7 days at a time with Week 1 / Week 2 quick toggle
  const weekStripDays = useMemo(() => {
    const start = stripWeekIdx === 1 && days.length > 7 ? 7 : 0;
    return days.slice(start, start + 7);
  }, [days, stripWeekIdx]);

  // For split_month, pad leading days so columns align Mon..Sun
  const splitMonthCells = useMemo(() => {
    if (days.length === 0) return [];
    const [y, m, d] = days[0].date.split('-').map(Number);
    const jsDow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Sun..6=Sat
    const mondayOffset = (jsDow + 6) % 7; // 0=Mon..6=Sun
    const padded: Array<CombinedCalendarDay | null> = Array.from(
      { length: mondayOffset },
      () => null
    );
    return [...padded, ...days];
  }, [days]);

  return (
    <section aria-label="Combined calendar" className="space-y-3">
      {/* Compact Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-base sm:text-lg font-semibold tracking-tight text-[#0F172A] dark:text-[#F1F4F8]">
            Combined calendar
          </h2>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5 truncate">
            {rangeLabel} · {homeTimeZone}
          </p>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {onChangeViewStyle && (
            <select
              aria-label="Combined calendar template"
              value={viewStyle}
              onChange={(e) => onChangeViewStyle(e.target.value as CombinedCalendarViewStyle)}
              className="min-h-[36px] max-w-[162px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#111B2E] px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              {COMBINED_CALENDAR_VIEW_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.num}. {opt.label}
                </option>
              ))}
            </select>
          )}

          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={onPrevRange}
              aria-label="Previous range"
              className="tap-press min-h-[36px] min-w-[36px] rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-900/[0.06] dark:hover:bg-white/[0.06] cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onTodayRange}
              className="tap-press min-h-[36px] px-2.5 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-900/[0.06] dark:hover:bg-white/[0.06] cursor-pointer"
            >
              Today
            </button>
            <button
              type="button"
              onClick={onNextRange}
              aria-label="Next range"
              className="tap-press min-h-[36px] min-w-[36px] rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-900/[0.06] dark:hover:bg-white/[0.06] cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* ================================================================= */}
      {/* OPTION 1: COMPACT LIST (DEFAULT)                                  */}
      {/* ================================================================= */}
      {viewStyle === 'compact_list' && (
        <div className="rounded-2xl border border-slate-900/[0.07] dark:border-white/[0.08] bg-white/90 dark:bg-[#0F1A2E]/90 overflow-hidden">
          <div className="grid grid-cols-[66px_1fr_1fr_54px] gap-1.5 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wide text-slate-400 dark:text-slate-500 border-b border-slate-900/[0.06] dark:border-white/[0.06]">
            <span>Date</span>
            <span>You</span>
            <span className="truncate">{partnerFirstName}</span>
            <span className="text-right text-teal-600 dark:text-teal-400">Free</span>
          </div>
          <div className="divide-y divide-slate-900/[0.05] dark:divide-white/[0.06]">
            {days.slice(0, 14).map((day) => {
              const { weekday, dayNum } = formatDayHeader(day.date);
              const me = summarizePerson(day.myPrimaryBlocks, day.myBaseDayOffKind, myLeaveColor);
              const partner = summarizePerson(day.partnerPrimaryBlocks);
              const myStyle = getShiftColorStyle(me.color);
              const pStyle = getShiftColorStyle(partner.color);
              const isExpanded = expandedDate === day.date;
              const badge = formatTogetherBadge(day);

              return (
                <div
                  key={day.date}
                  className={
                    day.bothOff && !day.myPartlyUsed
                      ? 'bg-teal-500/[0.07] dark:bg-teal-400/[0.07]'
                      : ''
                  }
                >
                  <button
                    type="button"
                    onClick={() => toggleDate(day.date)}
                    aria-expanded={isExpanded}
                    className="tap-press w-full grid grid-cols-[66px_1fr_1fr_54px] items-center gap-1.5 px-3 py-2 text-left cursor-pointer hover:bg-slate-900/[0.025] dark:hover:bg-white/[0.03]"
                  >
                    <span className="flex items-center gap-1 text-xs tabular-nums min-w-0">
                      <span
                        className={
                          day.isToday
                            ? 'font-bold text-amber-600 dark:text-amber-400'
                            : 'font-medium text-slate-700 dark:text-slate-300'
                        }
                      >
                        {weekday} {dayNum}
                      </span>
                      {day.sharedEvents.length > 0 && (
                        <CalendarHeart className="w-3 h-3 text-teal-500 shrink-0" />
                      )}
                    </span>

                    <span className="flex items-center gap-1.5 min-w-0 text-xs">
                      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${myStyle.dot}`} />
                      <span className={`font-semibold truncate ${myStyle.codeText}`}>
                        {me.label}
                      </span>
                    </span>

                    <span className="flex items-center gap-1.5 min-w-0 text-xs">
                      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${pStyle.dot}`} />
                      <span className={`font-semibold truncate ${pStyle.codeText}`}>
                        {partner.label}
                      </span>
                    </span>

                    <span
                      className={`text-right text-[11px] font-bold tabular-nums ${
                        badge !== '—'
                          ? 'text-teal-700 dark:text-teal-300'
                          : 'text-slate-400 dark:text-slate-600'
                      }`}
                    >
                      {badge}
                    </span>
                  </button>

                  {isExpanded && (
                    <div className="px-3 pb-2.5">
                      <ExpandedDayCard day={day} partnerFirstName={partnerFirstName} />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* OPTION 2: WEEK STRIP                                              */}
      {/* ================================================================= */}
      {viewStyle === 'week_strip' && (
        <div className="space-y-2.5">
          {days.length > 7 && (
            <div className="inline-flex p-0.5 rounded-xl bg-slate-200/70 dark:bg-[#111B2E] border border-slate-900/[0.06] dark:border-white/[0.06]">
              {([0, 1] as const).map((idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setStripWeekIdx(idx)}
                  className={`min-h-[30px] px-3 rounded-lg text-[11px] font-semibold cursor-pointer ${
                    stripWeekIdx === idx
                      ? 'bg-white dark:bg-[#1B2942] text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {idx === 0 ? 'Week 1' : 'Week 2'}
                </button>
              ))}
            </div>
          )}

          <div className="rounded-2xl border border-slate-900/[0.07] dark:border-white/[0.08] bg-white/90 dark:bg-[#0F1A2E]/90 p-2.5">
            <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400 mb-2 px-0.5">
              <span>Top: You · Bottom: {partnerFirstName}</span>
              <span className="text-teal-700 dark:text-teal-300 font-medium">Teal = Together</span>
            </div>
            <div className="grid grid-cols-7 gap-1">
              {weekStripDays.map((day) => {
                const { shortLetter, dayNum } = formatDayHeader(day.date);
                const me = summarizePerson(day.myPrimaryBlocks, day.myBaseDayOffKind, myLeaveColor);
                const partner = summarizePerson(day.partnerPrimaryBlocks);
                const myStyle = getShiftColorStyle(me.color);
                const pStyle = getShiftColorStyle(partner.color);
                const isSelected = selectedDay?.date === day.date;
                const mins = getTogetherMinutes(day);

                return (
                  <button
                    key={day.date}
                    type="button"
                    onClick={() => setExpandedDate(day.date)}
                    aria-pressed={isSelected}
                    className={`tap-press flex flex-col items-center gap-1 rounded-xl border p-1 cursor-pointer transition-all ${
                      isSelected
                        ? 'border-amber-500 bg-amber-500/10'
                        : 'border-slate-900/[0.06] dark:border-white/[0.06] bg-slate-50/70 dark:bg-[#0B1324]'
                    }`}
                  >
                    <span className="text-[10px] text-slate-400 dark:text-slate-500 leading-none">
                      {shortLetter}
                    </span>
                    <span
                      className={`text-xs font-bold tabular-nums leading-none ${
                        day.isToday
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-slate-800 dark:text-slate-200'
                      }`}
                    >
                      {dayNum}
                    </span>
                    <span
                      className={`w-full py-1 rounded-md text-[9px] font-bold text-center leading-none truncate ${myStyle.barBg} ${myStyle.barText}`}
                    >
                      {me.code}
                    </span>
                    <span
                      className={`w-full py-1 rounded-md text-[9px] font-bold text-center leading-none opacity-90 truncate ${pStyle.barBg} ${pStyle.barText}`}
                    >
                      {partner.code}
                    </span>
                    <span
                      className={`w-full h-1 rounded-full ${
                        day.bothOff && !day.myPartlyUsed
                          ? 'bg-teal-400'
                          : mins > 0
                            ? 'bg-teal-500/55'
                            : 'bg-transparent'
                      }`}
                    />
                  </button>
                );
              })}
            </div>
          </div>

          {selectedDay && (
            <ExpandedDayCard day={selectedDay} partnerFirstName={partnerFirstName} />
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* OPTION 3: SLIM DUAL TIMELINE                                      */}
      {/* ================================================================= */}
      {viewStyle === 'slim_timeline' && (
        <div className="rounded-2xl border border-slate-900/[0.07] dark:border-white/[0.08] bg-white/90 dark:bg-[#0F1A2E]/90 px-3 pt-2.5 pb-1.5 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-500 dark:text-slate-400">
            <span>
              Top: You · Bottom: {partnerFirstName} · Dashed: travel/sleep
            </span>
            <span className="text-teal-700 dark:text-teal-300 font-semibold">Teal: Together</span>
          </div>

          <div className="flex items-center gap-2 pl-[62px] text-[10px] tabular-nums text-slate-400 dark:text-slate-500 select-none">
            <div className="flex-1 grid grid-cols-4">
              <span>00</span>
              <span>06</span>
              <span>12</span>
              <div className="flex items-center justify-between">
                <span>18</span>
                <span>24</span>
              </div>
            </div>
          </div>

          <div className="divide-y divide-slate-900/[0.05] dark:divide-white/[0.05]">
            {days.slice(0, 14).map((day) => {
              const { weekday, dayNum } = formatDayHeader(day.date);
              const isExpanded = expandedDate === day.date;
              const badge = formatTogetherBadge(day);

              return (
                <div key={day.date} className="py-1">
                  <button
                    type="button"
                    onClick={() => toggleDate(day.date)}
                    aria-expanded={isExpanded}
                    className="tap-press w-full flex items-center gap-2 py-0.5 rounded-lg text-left hover:bg-slate-900/[0.025] dark:hover:bg-white/[0.025] cursor-pointer"
                  >
                    <div className="w-[60px] shrink-0 leading-tight">
                      <p
                        className={`text-[11px] font-semibold tabular-nums ${
                          day.isToday
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        {weekday} {dayNum}
                      </p>
                      <p className="text-[10px] tabular-nums text-teal-700 dark:text-teal-300">
                        {badge !== '—' ? badge : ''}
                      </p>
                    </div>

                    <div className="flex-1 relative h-[26px] rounded-md bg-slate-900/[0.035] dark:bg-white/[0.035] overflow-hidden">
                      <div
                        aria-hidden="true"
                        className="absolute inset-0 pointer-events-none grid grid-cols-4 divide-x divide-slate-900/[0.05] dark:divide-white/[0.05]"
                      >
                        <div />
                        <div />
                        <div />
                        <div />
                      </div>

                      {day.togetherBands.map((band, idx) => (
                        <div
                          key={idx}
                          style={{
                            left: `${band.leftPct}%`,
                            width: `${Math.max(band.widthPct, 1)}%`,
                          }}
                          className="absolute inset-y-0 bg-teal-400/22 border-x border-teal-500/30 pointer-events-none"
                        />
                      ))}

                      {/* Top lane: You */}
                      <div className="absolute top-[2px] left-0 right-0 h-[10px]">
                        {day.myBufferBlocks.map((b) => {
                          const s = getShiftColorStyle(b.color);
                          return (
                            <div
                              key={b.id}
                              style={{ left: `${b.leftPct}%`, width: `${Math.max(b.widthPct, 1)}%` }}
                              className={`absolute inset-y-0 border border-dashed ${s.bufferBg} ${s.bufferBorder} ${renderBlockRadius(b)}`}
                            />
                          );
                        })}
                        {day.myPrimaryBlocks.map((b) => {
                          const s = getShiftColorStyle(b.color);
                          return (
                            <div
                              key={b.id}
                              style={{ left: `${b.leftPct}%`, width: `${Math.max(b.widthPct, 2)}%` }}
                              className={`absolute inset-y-0 ${s.barBg} ${renderBlockRadius(b)}`}
                            />
                          );
                        })}
                      </div>

                      {/* Bottom lane: Partner */}
                      <div className="absolute bottom-[2px] left-0 right-0 h-[10px]">
                        {day.partnerBufferBlocks.map((b) => {
                          const s = getShiftColorStyle(b.color);
                          return (
                            <div
                              key={b.id}
                              style={{ left: `${b.leftPct}%`, width: `${Math.max(b.widthPct, 1)}%` }}
                              className={`absolute inset-y-0 border border-dashed ${s.bufferBg} ${s.bufferBorder} ${renderBlockRadius(b)}`}
                            />
                          );
                        })}
                        {day.partnerPrimaryBlocks.map((b) => {
                          const s = getShiftColorStyle(b.color);
                          return (
                            <div
                              key={b.id}
                              style={{ left: `${b.leftPct}%`, width: `${Math.max(b.widthPct, 2)}%` }}
                              className={`absolute inset-y-0 opacity-90 ${s.barBg} flex items-center justify-center ${renderBlockRadius(b)}`}
                            >
                              {b.isAwayFromHome && b.widthPct >= 14 && (
                                <Plane className="w-2 h-2 text-white" />
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </button>

                  {isExpanded && (
                    <div className="pt-1 pb-1.5">
                      <ExpandedDayCard day={day} partnerFirstName={partnerFirstName} />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* OPTION 4: SPLIT-CELL MONTH GRID                                   */}
      {/* ================================================================= */}
      {viewStyle === 'split_month' && (
        <div className="space-y-2.5">
          <div className="rounded-2xl border border-slate-900/[0.07] dark:border-white/[0.08] bg-white/90 dark:bg-[#0F1A2E]/90 p-2.5">
            <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400 mb-2 px-0.5">
              <span>Top half: You · Bottom half: {partnerFirstName}</span>
              <span className="text-teal-700 dark:text-teal-300 font-semibold">
                Teal ring = Both off
              </span>
            </div>

            <div className="grid grid-cols-7 gap-1 text-center mb-1">
              {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, idx) => (
                <span key={idx} className="text-[10px] font-semibold text-slate-400 dark:text-slate-500">
                  {d}
                </span>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-1">
              {splitMonthCells.map((day, idx) => {
                if (!day) {
                  return <div key={`pad-${idx}`} className="h-[52px]" />;
                }
                const { dayNum } = formatDayHeader(day.date);
                const me = summarizePerson(day.myPrimaryBlocks, day.myBaseDayOffKind, myLeaveColor);
                const partner = summarizePerson(day.partnerPrimaryBlocks);
                const myStyle = getShiftColorStyle(me.color);
                const pStyle = getShiftColorStyle(partner.color);
                const isSelected = selectedDay?.date === day.date;

                return (
                  <button
                    key={day.date}
                    type="button"
                    onClick={() => setExpandedDate(day.date)}
                    aria-pressed={isSelected}
                    className={`tap-press h-[54px] rounded-xl overflow-hidden flex flex-col border cursor-pointer transition-all ${
                      isSelected
                        ? 'ring-2 ring-amber-400 border-amber-500'
                        : day.bothOff && !day.myPartlyUsed
                          ? 'ring-1 ring-teal-400 border-teal-500/80'
                          : 'border-slate-900/[0.08] dark:border-white/[0.08]'
                    }`}
                  >
                    <div className="flex items-center justify-between px-1 py-0.5 bg-slate-100/90 dark:bg-[#0B1324] text-[10px] leading-none">
                      <span
                        className={`font-bold tabular-nums ${
                          day.isToday
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {dayNum}
                      </span>
                      {day.sharedEvents.length > 0 && (
                        <span className="w-1.5 h-1.5 rounded-full bg-teal-400" />
                      )}
                    </div>
                    <div
                      className={`flex-1 w-full flex items-center justify-center text-[9px] font-bold leading-none ${myStyle.barBg} ${myStyle.barText}`}
                    >
                      {me.code}
                    </div>
                    <div
                      className={`flex-1 w-full flex items-center justify-center text-[9px] font-bold leading-none opacity-90 border-t border-black/15 ${pStyle.barBg} ${pStyle.barText}`}
                    >
                      {partner.code}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {selectedDay && (
            <ExpandedDayCard day={selectedDay} partnerFirstName={partnerFirstName} />
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* OPTION 5: TOGETHER-FIRST                                          */}
      {/* ================================================================= */}
      {viewStyle === 'together_first' && (
        <div className="space-y-1.5">
          {days.slice(0, 14).map((day) => {
            const { weekday, dayNum } = formatDayHeader(day.date);
            const me = summarizePerson(day.myPrimaryBlocks, day.myBaseDayOffKind, myLeaveColor);
            const partner = summarizePerson(day.partnerPrimaryBlocks);
            const myStyle = getShiftColorStyle(me.color);
            const pStyle = getShiftColorStyle(partner.color);
            const badge = formatTogetherBadge(day);
            const isExpanded = expandedDate === day.date;
            const hasOverlap = badge !== '—';

            return (
              <div
                key={day.date}
                className="rounded-2xl border border-slate-900/[0.07] dark:border-white/[0.08] bg-white/90 dark:bg-[#0F1A2E]/90 overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => toggleDate(day.date)}
                  aria-expanded={isExpanded}
                  className="tap-press w-full flex items-center gap-2.5 p-2 text-left cursor-pointer hover:bg-slate-900/[0.02] dark:hover:bg-white/[0.02]"
                >
                  <div
                    className={`w-[64px] shrink-0 py-1.5 rounded-xl text-center font-display text-xs font-bold tabular-nums ${
                      day.bothOff && !day.myPartlyUsed
                        ? 'bg-teal-500 text-slate-950'
                        : hasOverlap
                          ? 'bg-teal-500/18 text-teal-800 dark:text-teal-200 border border-teal-500/30'
                          : 'bg-slate-900/[0.05] dark:bg-white/[0.05] text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    {badge}
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`text-xs font-semibold tabular-nums ${
                          day.isToday
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        {weekday} {dayNum}
                      </span>
                      {day.togetherBands.length > 0 && !day.bothOff && (
                        <span className="text-[10px] tabular-nums text-teal-700 dark:text-teal-300 truncate">
                          {day.togetherBands[0].startTimeLabel}–{day.togetherBands[0].endTimeLabel}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 text-[11px] truncate">
                      <span className={`font-semibold ${myStyle.codeText}`}>You: {me.label}</span>
                      <span className="opacity-35">·</span>
                      <span className={`font-semibold truncate ${pStyle.codeText}`}>
                        {partnerFirstName}: {partner.label}
                      </span>
                    </div>
                  </div>
                </button>

                {isExpanded && (
                  <div className="px-2.5 pb-2.5">
                    <ExpandedDayCard day={day} partnerFirstName={partnerFirstName} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* ================================================================= */}
      {/* OPTION 6: SIDE-BY-SIDE TABLE                                      */}
      {/* ================================================================= */}
      {viewStyle === 'side_table' && (
        <div className="rounded-2xl border border-slate-900/[0.07] dark:border-white/[0.08] bg-white/90 dark:bg-[#0F1A2E]/90 overflow-hidden">
          <div className="grid grid-cols-[64px_1fr_1fr] gap-2 px-3 py-2 bg-slate-50/90 dark:bg-[#0B1324] border-b border-slate-900/[0.06] dark:border-white/[0.06] text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            <span>Date</span>
            <span>You</span>
            <span className="truncate">{partnerFirstName}</span>
          </div>
          <div className="divide-y divide-slate-900/[0.05] dark:divide-white/[0.06]">
            {days.slice(0, 14).map((day) => {
              const { weekday, dayNum } = formatDayHeader(day.date);
              const me = summarizePerson(day.myPrimaryBlocks, day.myBaseDayOffKind, myLeaveColor);
              const partner = summarizePerson(day.partnerPrimaryBlocks);
              const myStyle = getShiftColorStyle(me.color);
              const pStyle = getShiftColorStyle(partner.color);
              const isExpanded = expandedDate === day.date;
              const badge = formatTogetherBadge(day);

              return (
                <div
                  key={day.date}
                  className={
                    day.bothOff && !day.myPartlyUsed
                      ? 'bg-teal-500/[0.09] dark:bg-teal-400/[0.09]'
                      : ''
                  }
                >
                  <button
                    type="button"
                    onClick={() => toggleDate(day.date)}
                    aria-expanded={isExpanded}
                    className="tap-press w-full grid grid-cols-[64px_1fr_1fr] items-center gap-2 px-3 py-2 text-left cursor-pointer hover:bg-slate-900/[0.025] dark:hover:bg-white/[0.025]"
                  >
                    <div className="leading-tight">
                      <p
                        className={`text-xs font-semibold tabular-nums ${
                          day.isToday
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        {weekday} {dayNum}
                      </p>
                      {badge !== '—' && (
                        <p className="text-[10px] font-semibold text-teal-700 dark:text-teal-300 tabular-nums">
                          {badge}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className={`w-1 h-5 rounded-full shrink-0 ${myStyle.dot}`} />
                      <div className="min-w-0 leading-tight">
                        <p className={`text-xs font-semibold truncate ${myStyle.codeText}`}>
                          {me.label}
                        </p>
                        {!me.isOff && (
                          <p className="text-[10px] text-slate-400 dark:text-slate-500 tabular-nums">
                            {me.timeRange}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className={`w-1 h-5 rounded-full shrink-0 ${pStyle.dot}`} />
                      <div className="min-w-0 leading-tight">
                        <p className={`text-xs font-semibold truncate ${pStyle.codeText}`}>
                          {partner.label}
                        </p>
                        {!partner.isOff && (
                          <p className="text-[10px] text-slate-400 dark:text-slate-500 tabular-nums">
                            {partner.timeRange}
                          </p>
                        )}
                      </div>
                    </div>
                  </button>

                  {isExpanded && (
                    <div className="px-3 pb-2.5">
                      <ExpandedDayCard day={day} partnerFirstName={partnerFirstName} />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* OPTION 7: OVERLAP RIBBON (HEATBAR)                                */}
      {/* ================================================================= */}
      {viewStyle === 'overlap_ribbon' && (
        <div className="rounded-2xl border border-slate-900/[0.07] dark:border-white/[0.08] bg-white/90 dark:bg-[#0F1A2E]/90 px-3 py-2.5 space-y-1.5">
          <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400">
            <span>Tap any ribbon for exact times</span>
            <span className="text-teal-700 dark:text-teal-300 font-semibold">
              Bright teal = Together
            </span>
          </div>

          <div className="flex items-center gap-2 pl-[58px] pr-[44px] text-[10px] tabular-nums text-slate-400 dark:text-slate-500 select-none">
            <div className="flex-1 flex justify-between">
              <span>00</span>
              <span>06</span>
              <span>12</span>
              <span>18</span>
              <span>24</span>
            </div>
          </div>

          <div className="space-y-1">
            {days.slice(0, 14).map((day) => {
              const { weekday, dayNum } = formatDayHeader(day.date);
              const isExpanded = expandedDate === day.date;
              const badge = formatTogetherBadge(day);

              return (
                <div key={day.date}>
                  <button
                    type="button"
                    onClick={() => toggleDate(day.date)}
                    aria-expanded={isExpanded}
                    className="tap-press w-full flex items-center gap-2 py-0.5 rounded-lg hover:bg-slate-900/[0.025] dark:hover:bg-white/[0.03] cursor-pointer"
                  >
                    <span
                      className={`w-[54px] shrink-0 text-left text-[11px] tabular-nums ${
                        day.isToday
                          ? 'font-bold text-amber-600 dark:text-amber-400'
                          : 'font-medium text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {weekday} {dayNum}
                    </span>

                    <div className="flex-1 relative h-3.5 rounded-full bg-slate-900/[0.07] dark:bg-white/[0.07] overflow-hidden">
                      {[...day.myPrimaryBlocks, ...day.partnerPrimaryBlocks].map((b) => (
                        <div
                          key={b.id}
                          style={{
                            left: `${b.leftPct}%`,
                            width: `${Math.max(b.widthPct, 2)}%`,
                          }}
                          className="absolute inset-y-0 bg-slate-400/45 dark:bg-slate-500/45"
                        />
                      ))}
                      {day.togetherBands.map((band, idx) => (
                        <div
                          key={idx}
                          style={{
                            left: `${band.leftPct}%`,
                            width: `${Math.max(band.widthPct, 2)}%`,
                          }}
                          className="absolute inset-y-0 rounded-full bg-teal-500 dark:bg-teal-400 shadow-xs"
                        />
                      ))}
                    </div>

                    <span
                      className={`w-[40px] shrink-0 text-right text-[10px] font-bold tabular-nums ${
                        badge !== '—'
                          ? 'text-teal-700 dark:text-teal-300'
                          : 'text-slate-400 dark:text-slate-600'
                      }`}
                    >
                      {badge}
                    </span>
                  </button>

                  {isExpanded && (
                    <div className="pb-1.5">
                      <ExpandedDayCard day={day} partnerFirstName={partnerFirstName} />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
};
