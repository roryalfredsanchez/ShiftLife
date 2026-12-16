import React, { useMemo, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { HomeTileSize, SevenDayViewStyle, ShiftColor } from '../types';
import type { TimelineBlock, TimelineDayRow } from '../utils/timelineMath';
import { formatMinutesAsHours } from '../utils/rotaEngine';
import { getShiftColorStyle } from '../utils/shiftColors';
import { SEVEN_DAY_VIEW_OPTIONS } from '../utils/homeLayout';

interface Props {
  rows: TimelineDayRow[];
  hasPartner: boolean;
  partnerFirstName: string | null;
  viewStyle?: SevenDayViewStyle;
  size?: HomeTileSize;
  onChangeViewStyle?: (style: SevenDayViewStyle) => void;
  onInspectDate: (dateIso: string) => void;
  onOpenCalendar: () => void;
}

const AXIS_HOURS = [
  { label: '00', pct: 0 },
  { label: '06', pct: 25 },
  { label: '12', pct: 50 },
  { label: '18', pct: 75 },
  { label: '24', pct: 100 },
];

function formatRowDate(iso: string): { weekday: string; shortLetter: string; dayNum: string } {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const weekday = new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    timeZone: 'UTC',
  }).format(dt);
  return {
    weekday,
    shortLetter: weekday.slice(0, 1),
    dayNum: String(d),
  };
}

function formatFullDayLabel(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(dt);
}

function getBlockRadiusClass(block: TimelineBlock): string {
  if (block.continuesFromPrev && block.continuesToNext) return 'rounded-none';
  if (block.continuesFromPrev) return 'rounded-l-none rounded-r-md';
  if (block.continuesToNext) return 'rounded-l-md rounded-r-none';
  return 'rounded-md';
}

interface DaySummaryBadge {
  code: string;
  label: string;
  timeRange: string;
  color: ShiftColor;
  isOff: boolean;
  isLeave: boolean;
}

function getPrimaryShiftSummary(row: TimelineDayRow): DaySummaryBadge {
  const primary = row.myBlocks.find((b) => b.blockKind !== 'event') ?? row.myBlocks[0];
  if (primary) {
    const shortCode = (primary.code || primary.label.slice(0, 3)).toUpperCase().slice(0, 4);
    return {
      code: shortCode,
      label: primary.label,
      timeRange: `${primary.startTime}–${primary.endTime}`,
      color: primary.color,
      isOff: false,
      isLeave: false,
    };
  }
  if (row.baseDayOffKind === 'leave' || row.isLeave) {
    return {
      code: 'AL',
      label: row.leaveLabel || 'Annual Leave',
      timeRange: 'Full day',
      color: row.leaveColor ?? 'emerald',
      isOff: true,
      isLeave: true,
    };
  }
  return {
    code: 'OFF',
    label: 'Rest day',
    timeRange: 'Full day',
    color: 'emerald',
    isOff: true,
    isLeave: false,
  };
}

function getPartnerShiftSummary(row: TimelineDayRow): DaySummaryBadge {
  const primary = row.partnerBlocks[0];
  if (primary) {
    const shortCode = (primary.code || primary.label.slice(0, 3)).toUpperCase().slice(0, 4);
    return {
      code: shortCode,
      label: primary.label,
      timeRange: `${primary.startTime}–${primary.endTime}`,
      color: primary.color,
      isOff: false,
      isLeave: false,
    };
  }
  return {
    code: 'OFF',
    label: 'Off',
    timeRange: 'All day',
    color: 'emerald',
    isOff: true,
    isLeave: false,
  };
}

function getTotalMutualMinutes(row: TimelineDayRow): number {
  return row.mutualFreeBands.reduce((sum, b) => sum + b.durationMinutes, 0);
}

function formatCompactHours(mins: number, isFullDay?: boolean): string {
  if (isFullDay) return 'All day';
  if (mins <= 0) return '—';
  const hrs = Math.round((mins / 60) * 10) / 10;
  return Number.isInteger(hrs) ? `${hrs}h` : `${hrs.toFixed(1)}h`;
}

interface DayDetailProps {
  row: TimelineDayRow;
  hasPartner: boolean;
  partnerFirstName: string | null;
  onInspectDate: (dateIso: string) => void;
}

const CompactDayDetail: React.FC<DayDetailProps> = ({
  row,
  hasPartner,
  partnerFirstName,
  onInspectDate,
}) => (
  <div className="mt-2 rounded-xl bg-slate-50/90 dark:bg-[#0B1324] border border-slate-900/[0.06] dark:border-white/[0.06] px-3 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
    <div className="space-y-1 text-xs min-w-0">
      <div className="flex flex-wrap items-center gap-1.5">
        <p className="font-semibold text-slate-900 dark:text-slate-100">
          {formatFullDayLabel(row.date)}
        </p>
        {row.isPartlyUsed && (
          <span className="px-1.5 py-0.5 rounded-md bg-amber-500/15 text-amber-800 dark:text-amber-300 font-semibold text-[10px]">
            {row.baseDayOffKind === 'leave' ? 'Leave · Partly used' : 'Rest · Partly used'}
          </span>
        )}
        {row.hasClashes && (
          <span className="px-1.5 py-0.5 rounded-md bg-rose-500/15 text-rose-700 dark:text-rose-300 font-semibold text-[10px]">
            Clash
          </span>
        )}
      </div>

      {row.myBlocks.length > 0 ? (
        <div className="space-y-0.5">
          {row.myBlocks.map((b) => {
            const bStyle = getShiftColorStyle(b.color);
            return (
              <p
                key={`${b.id}-detail`}
                className="text-slate-600 dark:text-slate-300 tabular-nums flex items-center gap-1.5 flex-wrap"
              >
                <span className={`w-2 h-2 rounded-full shrink-0 ${bStyle.dot}`} aria-hidden="true" />
                <span className={`font-semibold ${bStyle.codeText}`}>{b.label}</span>
                <span>
                  · {b.startTime}–{b.endTime}
                  {b.crossesMidnight ? ' (+1d)' : ''}
                  {b.blockKind === 'event'
                    ? ' · Plan'
                    : b.paidMinutes > 0
                      ? ` · ${formatMinutesAsHours(b.paidMinutes)}`
                      : ''}
                </span>
              </p>
            );
          })}
          {row.isPartlyUsed && (
            <p className="text-teal-700 dark:text-teal-300 font-medium tabular-nums">
              {formatMinutesAsHours(row.freeMinutes)} free remaining
            </p>
          )}
        </div>
      ) : (
        <p className="text-teal-700 dark:text-teal-300 font-medium">
          {row.baseDayOffKind === 'leave'
            ? `${row.leaveLabel || 'Annual leave'} · Full day`
            : 'Rest day · Full day free'}
        </p>
      )}

      {hasPartner && (
        <div className="pt-0.5 space-y-0.5">
          <p className="text-slate-500 dark:text-slate-400 tabular-nums">
            {partnerFirstName || 'Partner'}:{' '}
            {row.partnerBlocks.length > 0
              ? row.partnerBlocks.map((b) => `${b.label} ${b.startTime}–${b.endTime}`).join(', ')
              : 'Off all day'}
          </p>
          {row.mutualFreeBands.length > 0 ? (
            <p className="text-teal-700 dark:text-teal-300 font-medium tabular-nums">
              Together:{' '}
              {row.mutualFreeBands
                .map((band) =>
                  band.isFullDayOff ? 'All day' : `${band.startLabel}–${band.endLabel}`
                )
                .join(', ')}
            </p>
          ) : (
            <p className="text-slate-500 dark:text-slate-400">No shared daytime window</p>
          )}
        </div>
      )}
    </div>

    <button
      type="button"
      onClick={() => onInspectDate(row.date)}
      className="tap-press min-h-[40px] px-3.5 rounded-xl bg-slate-900/[0.06] dark:bg-white/[0.08] hover:bg-slate-900/[0.11] dark:hover:bg-white/[0.13] text-xs font-semibold text-slate-900 dark:text-slate-100 self-start sm:self-center whitespace-nowrap cursor-pointer shrink-0"
    >
      Edit day
    </button>
  </div>
);

interface GroupedRun {
  key: string;
  startDate: string;
  endDate: string;
  rows: TimelineDayRow[];
  summary: DaySummaryBadge;
  bothOffCount: number;
  totalTogetherMins: number;
}

export const SevenDayTimeline: React.FC<Props> = ({
  rows,
  hasPartner,
  partnerFirstName,
  viewStyle = 'week_strip',
  size = 'm',
  onChangeViewStyle,
  onInspectDate,
  onOpenCalendar,
}) => {
  const defaultSelected =
    viewStyle === 'week_strip' && size !== 's' ? (rows[0]?.date ?? null) : null;
  const [selectedDate, setSelectedDate] = useState<string | null>(defaultSelected);
  const [expandedRunKey, setExpandedRunKey] = useState<string | null>(null);

  const effectiveSelectedDate = useMemo(() => {
    if (selectedDate && rows.some((r) => r.date === selectedDate)) return selectedDate;
    if (viewStyle === 'week_strip' && size !== 's') return rows[0]?.date ?? null;
    return null;
  }, [selectedDate, rows, viewStyle, size]);

  const selectedRow = useMemo(
    () => rows.find((r) => r.date === effectiveSelectedDate) ?? null,
    [rows, effectiveSelectedDate]
  );

  const toggleDate = (dateIso: string) => {
    setSelectedDate((prev) => (prev === dateIso ? null : dateIso));
  };

  const groupedRuns = useMemo<GroupedRun[]>(() => {
    const runs: GroupedRun[] = [];
    for (const row of rows) {
      const summary = getPrimaryShiftSummary(row);
      const signature = `${summary.code}|${summary.label}|${summary.timeRange}|${row.isPartlyUsed ? 'P' : ''}`;
      const mutualMins = getTotalMutualMinutes(row);
      const isBothOff =
        hasPartner && row.myBlocks.length === 0 && row.partnerBlocks.length === 0;
      const last = runs[runs.length - 1];
      if (last && last.key.startsWith(`${signature}::`) && !row.hasClashes) {
        last.endDate = row.date;
        last.rows.push(row);
        if (isBothOff) last.bothOffCount += 1;
        last.totalTogetherMins += mutualMins;
      } else {
        runs.push({
          key: `${signature}::${row.date}`,
          startDate: row.date,
          endDate: row.date,
          rows: [row],
          summary,
          bothOffCount: isBothOff ? 1 : 0,
          totalTogetherMins: mutualMins,
        });
      }
    }
    return runs;
  }, [rows, hasPartner]);

  const isCompactSize = size === 's';

  return (
    <section aria-label="Next 7 days" className="space-y-3">
      {/* Compact Header */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="min-w-0">
          <h2 className="text-sm sm:text-base font-semibold tracking-tight text-[#0F172A] dark:text-[#F1F4F8]">
            Next 7 days
          </h2>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onChangeViewStyle && (
            <select
              aria-label="7-day view template"
              value={viewStyle}
              onChange={(e) => onChangeViewStyle(e.target.value as SevenDayViewStyle)}
              className="min-h-[34px] max-w-[142px] rounded-xl border border-slate-200/90 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B1324] px-2.5 text-[11px] font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              {SEVEN_DAY_VIEW_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.num}. {opt.label}
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={onOpenCalendar}
            className="tap-press min-h-[36px] px-2 -mr-1 rounded-xl text-xs sm:text-sm font-medium text-slate-600 dark:text-slate-300 hover:text-[#0F172A] dark:hover:text-[#F1F4F8] inline-flex items-center gap-0.5 cursor-pointer whitespace-nowrap"
          >
            <span>Calendar</span>
            <ChevronRight className="w-4 h-4" strokeWidth={1.75} />
          </button>
        </div>
      </div>

      {/* ================================================================= */}
      {/* OPTION 1: COMPACT LIST                                            */}
      {/* ================================================================= */}
      {viewStyle === 'compact_list' && (
        <div className="divide-y divide-slate-900/[0.05] dark:divide-white/[0.06] rounded-2xl border border-slate-900/[0.06] dark:border-white/[0.07] bg-white/80 dark:bg-[#0B1324]/70 px-2.5">
          {rows.map((row) => {
            const { weekday, dayNum } = formatRowDate(row.date);
            const info = getPrimaryShiftSummary(row);
            const style = getShiftColorStyle(info.color);
            const mutualMins = getTotalMutualMinutes(row);
            const isFullTogether = row.mutualFreeBands.some((b) => b.isFullDayOff);
            const isSelected = effectiveSelectedDate === row.date;

            return (
              <div key={row.date}>
                <button
                  type="button"
                  onClick={() => toggleDate(row.date)}
                  aria-expanded={isSelected}
                  className={`tap-press w-full flex items-center gap-2.5 ${
                    isCompactSize ? 'py-1.5' : 'py-2'
                  } text-left cursor-pointer rounded-lg px-1 transition-colors hover:bg-slate-900/[0.025] dark:hover:bg-white/[0.03]`}
                >
                  <span className={`w-2 h-2 rounded-full shrink-0 ${style.dot}`} aria-hidden="true" />
                  <span
                    className={`w-[56px] shrink-0 text-xs tabular-nums ${
                      row.isToday
                        ? 'font-bold text-amber-600 dark:text-amber-400'
                        : 'font-medium text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {row.isToday ? 'Today' : `${weekday} ${dayNum}`}
                  </span>
                  <span className={`text-xs font-semibold truncate ${style.codeText}`}>
                    {info.label}
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                    {info.isOff ? (row.isPartlyUsed ? 'Partly' : '') : info.timeRange}
                  </span>
                  <span className="ml-auto text-[11px] font-semibold tabular-nums shrink-0 text-right">
                    {hasPartner ? (
                      mutualMins > 0 ? (
                        <span className="text-teal-700 dark:text-teal-300">
                          {formatCompactHours(mutualMins, isFullTogether)}
                        </span>
                      ) : (
                        <span className="text-slate-400 dark:text-slate-600">—</span>
                      )
                    ) : row.isPartlyUsed ? (
                      <span className="text-amber-700 dark:text-amber-300">
                        {formatCompactHours(row.freeMinutes)} free
                      </span>
                    ) : info.isOff ? (
                      <span className="text-teal-700 dark:text-teal-300">Free</span>
                    ) : null}
                  </span>
                </button>
                {isSelected && (
                  <div className="pb-2.5">
                    <CompactDayDetail
                      row={row}
                      hasPartner={hasPartner}
                      partnerFirstName={partnerFirstName}
                      onInspectDate={onInspectDate}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* ================================================================= */}
      {/* OPTION 2: WEEK STRIP (DEFAULT)                                    */}
      {/* ================================================================= */}
      {viewStyle === 'week_strip' && (
        <div>
          <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
            {rows.map((row) => {
              const { shortLetter, dayNum } = formatRowDate(row.date);
              const info = getPrimaryShiftSummary(row);
              const style = getShiftColorStyle(info.color);
              const isSelected = effectiveSelectedDate === row.date;
              const mutualMins = getTotalMutualMinutes(row);

              return (
                <button
                  key={row.date}
                  type="button"
                  onClick={() => toggleDate(row.date)}
                  aria-pressed={isSelected}
                  className={`tap-press flex flex-col items-center justify-between gap-1 rounded-2xl border px-1 ${
                    isCompactSize ? 'py-1.5' : 'py-2'
                  } cursor-pointer transition-all ${
                    isSelected
                      ? 'border-amber-500/70 bg-amber-500/10 dark:bg-amber-400/12 shadow-xs'
                      : row.isToday
                        ? 'border-slate-300 dark:border-white/20 bg-slate-50/90 dark:bg-[#0B1324]'
                        : 'border-slate-900/[0.06] dark:border-white/[0.06] bg-white/70 dark:bg-[#0B1324]/60 hover:border-slate-300 dark:hover:border-white/15'
                  }`}
                >
                  <span className="text-[10px] font-medium text-slate-400 dark:text-slate-500 leading-none">
                    {shortLetter}
                  </span>
                  <span
                    className={`text-xs font-bold tabular-nums leading-none ${
                      row.isToday
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    {dayNum}
                  </span>
                  <span
                    className={`w-full py-1 rounded-lg text-[10px] font-bold tracking-tight text-center leading-none truncate ${style.barBg} ${style.barText}`}
                  >
                    {info.code}
                  </span>
                  <span className="h-1.5 flex items-center justify-center gap-0.5">
                    {hasPartner && mutualMins > 0 && (
                      <span
                        className="w-1.5 h-1.5 rounded-full bg-teal-500 dark:bg-teal-400"
                        title="Time together"
                      />
                    )}
                    {row.isPartlyUsed && (
                      <span
                        className="w-1.5 h-1.5 rounded-full bg-amber-500"
                        title="Partly used"
                      />
                    )}
                  </span>
                </button>
              );
            })}
          </div>

          {selectedRow && (
            <CompactDayDetail
              row={selectedRow}
              hasPartner={hasPartner}
              partnerFirstName={partnerFirstName}
              onInspectDate={onInspectDate}
            />
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* OPTION 3: SLIM TIMELINE                                           */}
      {/* ================================================================= */}
      {viewStyle === 'slim_timeline' && (
        <div className="rounded-2xl bg-white/80 dark:bg-[#0B1324]/70 border border-slate-900/[0.06] dark:border-white/[0.07] px-3 pt-2.5 pb-1.5">
          {/* Axis */}
          <div className="flex items-center gap-2.5 pb-1.5">
            <div className="w-[54px] shrink-0 text-[10px] text-slate-400 dark:text-slate-500">
              24h
            </div>
            <div className="flex-1 relative h-3.5 select-none">
              {AXIS_HOURS.map((tick) => (
                <span
                  key={tick.label}
                  style={{ left: `${tick.pct}%` }}
                  className={`absolute top-0 text-[10px] tabular-nums text-slate-400 dark:text-slate-500 leading-none ${
                    tick.pct === 0
                      ? 'translate-x-0'
                      : tick.pct === 100
                        ? '-translate-x-full'
                        : '-translate-x-1/2'
                  }`}
                >
                  {tick.label}
                </span>
              ))}
            </div>
          </div>

          <div className="divide-y divide-slate-900/[0.05] dark:divide-white/[0.05]">
            {rows.map((row) => {
              const { weekday, dayNum } = formatRowDate(row.date);
              const isSelected = effectiveSelectedDate === row.date;
              return (
                <div key={row.date}>
                  <button
                    type="button"
                    onClick={() => toggleDate(row.date)}
                    aria-expanded={isSelected}
                    className={`tap-press w-full text-left flex items-center gap-2.5 ${
                      isCompactSize ? 'py-1' : 'py-1.5'
                    } cursor-pointer rounded-lg hover:bg-slate-900/[0.02] dark:hover:bg-white/[0.02]`}
                  >
                    <div className="w-[54px] shrink-0">
                      <p
                        className={`text-xs tabular-nums leading-tight ${
                          row.isToday
                            ? 'font-bold text-amber-600 dark:text-amber-400'
                            : 'font-medium text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {row.isToday ? 'Today' : `${weekday} ${dayNum}`}
                      </p>
                    </div>

                    <div className="flex-1 relative py-0.5">
                      <div aria-hidden="true" className="pointer-events-none absolute inset-0">
                        <span className="absolute top-0 bottom-0 left-1/4 w-px bg-slate-900/[0.05] dark:bg-white/[0.05]" />
                        <span className="absolute top-0 bottom-0 left-1/2 w-px bg-slate-900/[0.07] dark:bg-white/[0.07]" />
                        <span className="absolute top-0 bottom-0 left-3/4 w-px bg-slate-900/[0.05] dark:bg-white/[0.05]" />
                      </div>

                      {hasPartner &&
                        row.mutualFreeBands.map((band, idx) => (
                          <div
                            key={`${row.date}-free-${idx}`}
                            aria-hidden="true"
                            style={{ left: `${band.leftPct}%`, width: `${band.widthPct}%` }}
                            className="pointer-events-none absolute inset-y-0 rounded-sm bg-teal-500/20 dark:bg-teal-400/20 border-y border-teal-500/35"
                          />
                        ))}

                      {/* Your slim lane */}
                      <div
                        className={`relative w-full rounded-md overflow-hidden ${
                          row.baseDayOffKind === 'leave'
                            ? getShiftColorStyle(row.leaveColor ?? 'emerald').cellBg
                            : 'bg-slate-900/[0.04] dark:bg-white/[0.04]'
                        } ${hasPartner ? 'h-3.5' : 'h-4.5'}`}
                      >
                        {row.myBlocks.length === 0 && !hasPartner && (
                          <span className="absolute inset-0 flex items-center px-1.5 text-[10px] font-medium text-teal-700 dark:text-teal-300">
                            {row.baseDayOffKind === 'leave'
                              ? row.leaveLabel || 'AL'
                              : 'Rest'}
                          </span>
                        )}
                        {row.myBlocks.map((block) => {
                          const s = getShiftColorStyle(block.color);
                          return (
                            <div
                              key={block.id}
                              style={{
                                left: `${block.leftPct}%`,
                                width: `${Math.max(block.widthPct, 2.5)}%`,
                              }}
                              className={`absolute inset-y-0 flex items-center px-1 overflow-hidden ${getBlockRadiusClass(
                                block
                              )} ${s.barBg} ${s.barText}`}
                            >
                              {block.widthPct >= 16 && (
                                <span className="text-[9px] font-semibold leading-none truncate">
                                  {block.label}
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      {/* Partner slim lane */}
                      {hasPartner && (
                        <div className="relative w-full h-2.5 mt-0.5 rounded-sm bg-slate-900/[0.03] dark:bg-white/[0.03] overflow-hidden">
                          {row.partnerBlocks.map((block) => {
                            const s = getShiftColorStyle(block.color);
                            return (
                              <div
                                key={block.id}
                                style={{
                                  left: `${block.leftPct}%`,
                                  width: `${Math.max(block.widthPct, 2.5)}%`,
                                }}
                                className={`absolute inset-y-0 opacity-85 ${getBlockRadiusClass(
                                  block
                                )} ${s.barBg}`}
                              />
                            );
                          })}
                        </div>
                      )}

                      {row.nowPct !== null && (
                        <span
                          aria-hidden="true"
                          style={{ left: `${row.nowPct}%` }}
                          className="pointer-events-none absolute -top-0.5 -bottom-0.5 w-[1.5px] bg-slate-900/75 dark:bg-white/85 rounded-full"
                        />
                      )}
                    </div>
                  </button>

                  {isSelected && (
                    <div className="pb-2">
                      <CompactDayDetail
                        row={row}
                        hasPartner={hasPartner}
                        partnerFirstName={partnerFirstName}
                        onInspectDate={onInspectDate}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* OPTION 4: 2-COL MINI CARDS                                        */}
      {/* ================================================================= */}
      {viewStyle === 'mini_cards' && (
        <div>
          <div className="grid grid-cols-2 gap-1.5">
            {rows.map((row) => {
              const { weekday, dayNum } = formatRowDate(row.date);
              const info = getPrimaryShiftSummary(row);
              const style = getShiftColorStyle(info.color);
              const mutualMins = getTotalMutualMinutes(row);
              const isFullTogether = row.mutualFreeBands.some((b) => b.isFullDayOff);
              const isSelected = effectiveSelectedDate === row.date;

              return (
                <button
                  key={row.date}
                  type="button"
                  onClick={() => toggleDate(row.date)}
                  aria-pressed={isSelected}
                  className={`tap-press rounded-2xl border p-2.5 text-left cursor-pointer transition-all ${
                    isSelected
                      ? 'border-amber-500/70 bg-amber-500/10'
                      : 'border-slate-900/[0.06] dark:border-white/[0.07] bg-white/80 dark:bg-[#0B1324]/70 hover:border-slate-300 dark:hover:border-white/15'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span
                      className={`text-xs font-semibold tabular-nums ${
                        row.isToday
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-slate-800 dark:text-slate-200'
                      }`}
                    >
                      {row.isToday ? 'Today' : `${weekday} ${dayNum}`}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold leading-none ${style.barBg} ${style.barText}`}
                    >
                      {info.code}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-300 tabular-nums truncate">
                    {info.isOff
                      ? row.isPartlyUsed
                        ? `${info.label} · Partly`
                        : info.label
                      : `${info.label} · ${info.timeRange}`}
                  </p>
                  {hasPartner && (
                    <p className="mt-1 text-[10px] font-semibold tabular-nums text-teal-700 dark:text-teal-300">
                      {mutualMins > 0
                        ? `Together ${formatCompactHours(mutualMins, isFullTogether)}`
                        : 'No overlap'}
                    </p>
                  )}
                </button>
              );
            })}
          </div>

          {selectedRow && (
            <CompactDayDetail
              row={selectedRow}
              hasPartner={hasPartner}
              partnerFirstName={partnerFirstName}
              onInspectDate={onInspectDate}
            />
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* OPTION 5: 7-DAY MATRIX                                            */}
      {/* ================================================================= */}
      {viewStyle === 'matrix' && (
        <div>
          <div className="rounded-2xl border border-slate-900/[0.06] dark:border-white/[0.07] bg-white/80 dark:bg-[#0B1324]/70 p-2.5 overflow-x-auto">
            <div className="grid grid-cols-[46px_repeat(7,minmax(0,1fr))] gap-1 items-center text-center">
              <div />
              {rows.map((row) => {
                const { shortLetter, dayNum } = formatRowDate(row.date);
                const isSelected = effectiveSelectedDate === row.date;
                return (
                  <button
                    key={`${row.date}-hdr`}
                    type="button"
                    onClick={() => toggleDate(row.date)}
                    className={`rounded-lg py-0.5 cursor-pointer ${
                      isSelected ? 'bg-amber-500/15' : ''
                    }`}
                  >
                    <p className="text-[10px] text-slate-400 dark:text-slate-500 leading-none">
                      {shortLetter}
                    </p>
                    <p
                      className={`text-[11px] font-bold tabular-nums leading-tight ${
                        row.isToday
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {dayNum}
                    </p>
                  </button>
                );
              })}

              {/* Row 1: You */}
              <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 text-left truncate">
                You
              </span>
              {rows.map((row) => {
                const info = getPrimaryShiftSummary(row);
                const style = getShiftColorStyle(info.color);
                const isSelected = effectiveSelectedDate === row.date;
                return (
                  <button
                    key={`${row.date}-you`}
                    type="button"
                    onClick={() => toggleDate(row.date)}
                    className={`py-1.5 rounded-lg text-[10px] font-bold leading-none cursor-pointer truncate ${style.barBg} ${style.barText} ${
                      isSelected ? 'ring-2 ring-amber-400' : ''
                    }`}
                  >
                    {info.code}
                  </button>
                );
              })}

              {/* Row 2: Partner (if linked) */}
              {hasPartner && (
                <>
                  <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 text-left truncate">
                    {partnerFirstName || 'Partner'}
                  </span>
                  {rows.map((row) => {
                    const pInfo = getPartnerShiftSummary(row);
                    const pStyle = getShiftColorStyle(pInfo.color);
                    const isSelected = effectiveSelectedDate === row.date;
                    return (
                      <button
                        key={`${row.date}-partner`}
                        type="button"
                        onClick={() => toggleDate(row.date)}
                        className={`py-1.5 rounded-lg text-[10px] font-bold leading-none opacity-90 cursor-pointer truncate ${pStyle.barBg} ${pStyle.barText} ${
                          isSelected ? 'ring-2 ring-amber-400' : ''
                        }`}
                      >
                        {pInfo.code}
                      </button>
                    );
                  })}

                  {/* Row 3: Together hrs */}
                  <span className="text-[10px] font-semibold text-teal-700 dark:text-teal-300 text-left">
                    Free
                  </span>
                  {rows.map((row) => {
                    const mutualMins = getTotalMutualMinutes(row);
                    const isFull = row.mutualFreeBands.some((b) => b.isFullDayOff);
                    return (
                      <button
                        key={`${row.date}-tog`}
                        type="button"
                        onClick={() => toggleDate(row.date)}
                        className={`py-1 rounded-lg text-[10px] font-bold tabular-nums leading-none cursor-pointer ${
                          mutualMins > 0
                            ? 'bg-teal-500/18 text-teal-800 dark:text-teal-200'
                            : 'bg-slate-900/[0.04] dark:bg-white/[0.04] text-slate-400 dark:text-slate-600'
                        }`}
                      >
                        {isFull ? 'All' : mutualMins > 0 ? formatCompactHours(mutualMins) : '—'}
                      </button>
                    );
                  })}
                </>
              )}
            </div>
          </div>

          {selectedRow && (
            <CompactDayDetail
              row={selectedRow}
              hasPartner={hasPartner}
              partnerFirstName={partnerFirstName}
              onInspectDate={onInspectDate}
            />
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* OPTION 6: GROUPED RUNS                                            */}
      {/* ================================================================= */}
      {viewStyle === 'grouped_runs' && (
        <div className="space-y-1.5">
          {groupedRuns.map((run) => {
            const style = getShiftColorStyle(run.summary.color);
            const startD = formatRowDate(run.startDate);
            const endD = formatRowDate(run.endDate);
            const rangeText =
              run.rows.length === 1
                ? run.rows[0].isToday
                  ? 'Today'
                  : `${startD.weekday} ${startD.dayNum}`
                : `${startD.weekday} ${startD.dayNum}–${endD.weekday} ${endD.dayNum}`;
            const isExpanded = expandedRunKey === run.key;

            return (
              <div
                key={run.key}
                className="rounded-2xl border border-slate-900/[0.06] dark:border-white/[0.07] bg-white/80 dark:bg-[#0B1324]/70 overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => setExpandedRunKey(isExpanded ? null : run.key)}
                  aria-expanded={isExpanded}
                  className="tap-press w-full px-3 py-2.5 flex items-center justify-between gap-2 text-left cursor-pointer hover:bg-slate-900/[0.02] dark:hover:bg-white/[0.02]"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`w-1.5 h-7 rounded-full shrink-0 ${style.dot}`}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                        {rangeText}
                        <span className="ml-1.5 text-[11px] font-normal text-slate-400 dark:text-slate-500">
                          ({run.rows.length}d)
                        </span>
                      </p>
                      <p className={`text-xs font-semibold truncate ${style.codeText}`}>
                        {run.summary.label}
                        {!run.summary.isOff && (
                          <span className="ml-1.5 font-normal text-slate-500 dark:text-slate-400 tabular-nums">
                            {run.summary.timeRange}
                          </span>
                        )}
                      </p>
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    {hasPartner && run.bothOffCount > 0 ? (
                      <span className="text-[11px] font-semibold text-teal-700 dark:text-teal-300">
                        {run.bothOffCount === run.rows.length
                          ? 'Both off'
                          : `${run.bothOffCount}d both off`}
                      </span>
                    ) : hasPartner && run.totalTogetherMins > 0 ? (
                      <span className="text-[11px] font-semibold tabular-nums text-teal-700 dark:text-teal-300">
                        {formatCompactHours(run.totalTogetherMins)} together
                      </span>
                    ) : null}
                  </div>
                </button>

                {isExpanded && (
                  <div className="border-t border-slate-900/[0.06] dark:border-white/[0.06] divide-y divide-slate-900/[0.05] dark:divide-white/[0.05] px-3 py-1">
                    {run.rows.map((r) => {
                      const d = formatRowDate(r.date);
                      return (
                        <div
                          key={r.date}
                          className="py-1.5 flex items-center justify-between gap-2 text-xs"
                        >
                          <span className="font-medium text-slate-700 dark:text-slate-300 tabular-nums">
                            {r.isToday ? 'Today' : `${d.weekday} ${d.dayNum}`}
                            {r.isPartlyUsed ? ' · Partly used' : ''}
                          </span>
                          <button
                            type="button"
                            onClick={() => onInspectDate(r.date)}
                            className="text-xs font-semibold text-amber-600 dark:text-amber-400 hover:underline cursor-pointer"
                          >
                            Edit
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* ================================================================= */}
      {/* OPTION 7: VERTICAL COLUMNS                                        */}
      {/* ================================================================= */}
      {viewStyle === 'vertical_columns' && (
        <div>
          <div className="rounded-2xl border border-slate-900/[0.06] dark:border-white/[0.07] bg-white/80 dark:bg-[#0B1324]/70 p-2.5">
            <div className="grid grid-cols-[26px_repeat(7,minmax(0,1fr))] gap-1">
              {/* Header row */}
              <div />
              {rows.map((row) => {
                const { shortLetter, dayNum } = formatRowDate(row.date);
                const isSelected = effectiveSelectedDate === row.date;
                return (
                  <button
                    key={`${row.date}-vhdr`}
                    type="button"
                    onClick={() => toggleDate(row.date)}
                    className={`text-center rounded-lg py-0.5 cursor-pointer ${
                      isSelected ? 'bg-amber-500/15' : ''
                    }`}
                  >
                    <p className="text-[10px] text-slate-400 dark:text-slate-500 leading-none">
                      {shortLetter}
                    </p>
                    <p
                      className={`text-[11px] font-bold tabular-nums ${
                        row.isToday
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {dayNum}
                    </p>
                  </button>
                );
              })}

              {/* Time labels */}
              <div
                className={`relative ${
                  isCompactSize ? 'h-24' : 'h-32'
                } text-[9px] tabular-nums text-slate-400 dark:text-slate-500 select-none`}
              >
                <span className="absolute top-0 left-0">00</span>
                <span className="absolute top-1/4 left-0 -translate-y-1/2">06</span>
                <span className="absolute top-1/2 left-0 -translate-y-1/2">12</span>
                <span className="absolute top-3/4 left-0 -translate-y-1/2">18</span>
                <span className="absolute bottom-0 left-0">24</span>
              </div>

              {/* 7 vertical columns */}
              {rows.map((row) => {
                const isSelected = effectiveSelectedDate === row.date;
                return (
                  <button
                    key={`${row.date}-vcol`}
                    type="button"
                    onClick={() => toggleDate(row.date)}
                    aria-label={`${row.date} vertical column`}
                    className={`relative ${
                      isCompactSize ? 'h-24' : 'h-32'
                    } rounded-lg overflow-hidden cursor-pointer ${
                      row.baseDayOffKind === 'leave'
                        ? 'bg-rose-500/10'
                        : 'bg-slate-900/[0.04] dark:bg-white/[0.04]'
                    } ${isSelected ? 'ring-2 ring-amber-400' : ''}`}
                  >
                    {/* 06 / 12 / 18 guides */}
                    <span className="pointer-events-none absolute left-0 right-0 top-1/4 h-px bg-slate-900/[0.06] dark:bg-white/[0.06]" />
                    <span className="pointer-events-none absolute left-0 right-0 top-1/2 h-px bg-slate-900/[0.08] dark:bg-white/[0.08]" />
                    <span className="pointer-events-none absolute left-0 right-0 top-3/4 h-px bg-slate-900/[0.06] dark:bg-white/[0.06]" />

                    {/* Teal Together horizontal bands */}
                    {hasPartner &&
                      row.mutualFreeBands.map((band, idx) => (
                        <div
                          key={`${row.date}-vf-${idx}`}
                          style={{ top: `${band.leftPct}%`, height: `${band.widthPct}%` }}
                          className="pointer-events-none absolute inset-x-0 bg-teal-500/22 dark:bg-teal-400/22"
                        />
                      ))}

                    {/* Vertical shift blocks */}
                    {row.myBlocks.map((b) => {
                      const s = getShiftColorStyle(b.color);
                      return (
                        <div
                          key={b.id}
                          style={{
                            top: `${b.leftPct}%`,
                            height: `${Math.max(b.widthPct, 6)}%`,
                          }}
                          title={`${b.label} ${b.startTime}–${b.endTime}`}
                          className={`absolute inset-x-0.5 rounded-sm ${s.barBg}`}
                        />
                      );
                    })}

                    {/* Now hairline */}
                    {row.nowPct !== null && (
                      <span
                        style={{ top: `${row.nowPct}%` }}
                        className="pointer-events-none absolute inset-x-0 h-[1.5px] bg-slate-900 dark:bg-white"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {selectedRow && (
            <CompactDayDetail
              row={selectedRow}
              hasPartner={hasPartner}
              partnerFirstName={partnerFirstName}
              onInspectDate={onInspectDate}
            />
          )}
        </div>
      )}
    </section>
  );
};
