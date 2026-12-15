import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  FileSpreadsheet,
  Trash2,
  Upload,
} from 'lucide-react';
import type { PartnerShift } from '../types';
import { deleteImportBatchShifts } from '../services/firestoreService';
import { DEFAULT_TIME_ZONE, getIsoDateInTimeZone } from '../utils/rotaEngine';
import { parseUtcOrLocalTimestamp } from '../utils/togetherEngine';

interface Props {
  uid: string;
  myPartnerShifts: PartnerShift[];
  homeTimeZone?: string;
  isOnline: boolean;
  onOpenRosterImport?: (tab?: 'screenshot' | 'ics' | 'codes') => void;
  onToast?: (message: string) => void;
}

interface ImportedFileGroup {
  key: string;
  fileName: string;
  sourceLabel: string;
  shiftIds: string[];
  firstDate: string;
  lastDate: string;
  count: number;
}

function formatShortIso(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

export const ImportedFilesPanel: React.FC<Props> = ({
  uid,
  myPartnerShifts,
  homeTimeZone,
  isOnline,
  onOpenRosterImport,
  onToast,
}) => {
  // Closed by default per minimalist Schedule layout
  const [isOpen, setIsOpen] = useState(false);
  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);
  const [deletingKey, setDeletingKey] = useState<string | null>(null);

  const homeTz = homeTimeZone || DEFAULT_TIME_ZONE;

  const fileGroups = useMemo<ImportedFileGroup[]>(() => {
    const map = new Map<
      string,
      {
        fileName: string;
        sourceLabel: string;
        shiftIds: string[];
        dates: string[];
      }
    >();

    for (const ps of myPartnerShifts) {
      // Group imported roster shifts into logical files/batches
      const src = ps.source || 'manual';
      const batchKey = ps.importBatchId
        ? `batch:${ps.importBatchId}`
        : ps.importFileName
          ? `file:${src}:${ps.importFileName}`
          : `legacy:${src}`;

      const defaultName =
        src === 'screenshot'
          ? 'Imported roster screenshot'
          : src === 'ics'
            ? 'Imported calendar (.ics)'
            : 'Added duties & trips';

      const sourceLabel =
        src === 'screenshot' ? 'Screenshot' : src === 'ics' ? 'Calendar (.ics)' : 'Manual';

      let entry = map.get(batchKey);
      if (!entry) {
        entry = {
          fileName: ps.importFileName || defaultName,
          sourceLabel,
          shiftIds: [],
          dates: [],
        };
        map.set(batchKey, entry);
      }

      entry.shiftIds.push(ps.id);
      const startMs = parseUtcOrLocalTimestamp(ps.startAt, homeTz);
      if (!Number.isNaN(startMs)) {
        entry.dates.push(getIsoDateInTimeZone(startMs, homeTz));
      }
    }

    const result: ImportedFileGroup[] = [];
    for (const [key, val] of map.entries()) {
      const sortedDates = [...val.dates].sort();
      result.push({
        key,
        fileName: val.fileName,
        sourceLabel: val.sourceLabel,
        shiftIds: val.shiftIds,
        firstDate: sortedDates[0] || '',
        lastDate: sortedDates[sortedDates.length - 1] || '',
        count: val.shiftIds.length,
      });
    }

    return result.sort((a, b) => b.lastDate.localeCompare(a.lastDate));
  }, [myPartnerShifts, homeTz]);

  const handleDeleteGroup = async (group: ImportedFileGroup) => {
    if (!isOnline) return;
    setDeletingKey(group.key);
    try {
      const removed = await deleteImportBatchShifts(uid, group.shiftIds);
      setConfirmDeleteKey(null);
      onToast?.(
        `Removed "${group.fileName}" (${removed} ${removed === 1 ? 'shift' : 'shifts'}).`
      );
    } catch {
      onToast?.('Could not remove imported file.');
    } finally {
      setDeletingKey(null);
    }
  };

  return (
    <section className="rounded-3xl border border-slate-200/80 dark:border-white/[0.08] bg-white/95 dark:bg-[#0F1A2E]/95 shadow-sm overflow-hidden">
      <button
        type="button"
        onClick={() => setIsOpen((v) => !v)}
        aria-expanded={isOpen}
        className="w-full min-h-[56px] px-5 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 dark:hover:bg-white/[0.03] transition cursor-pointer"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <FileSpreadsheet className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
          <span className="font-display text-sm sm:text-base font-semibold text-slate-900 dark:text-white truncate">
            Imported files
          </span>
          <span className="rounded-lg bg-slate-100 dark:bg-white/[0.08] px-2 py-0.5 text-xs font-semibold tabular-nums text-slate-700 dark:text-slate-200">
            {fileGroups.length}
          </span>
        </div>
        <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 shrink-0">
          <span>{isOpen ? 'Hide' : 'Show'}</span>
          {isOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </div>
      </button>

      {isOpen && (
        <div className="border-t border-slate-200/70 dark:border-white/[0.07] px-5 py-4 space-y-3">
          {fileGroups.length === 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-3 py-1">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No roster files imported yet.
              </p>
              {onOpenRosterImport && (
                <button
                  type="button"
                  disabled={!isOnline}
                  onClick={() => onOpenRosterImport('screenshot')}
                  className="tap-press min-h-[38px] px-3.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Import roster</span>
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="divide-y divide-slate-200/70 dark:divide-white/[0.06]">
                {fileGroups.map((group) => {
                  const rangeLabel =
                    group.firstDate && group.lastDate
                      ? group.firstDate === group.lastDate
                        ? formatShortIso(group.firstDate)
                        : `${formatShortIso(group.firstDate)} – ${formatShortIso(group.lastDate)}`
                      : '';
                  const isConfirming = confirmDeleteKey === group.key;
                  const isDeleting = deletingKey === group.key;

                  return (
                    <div
                      key={group.key}
                      className="py-3 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                          {group.fileName}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                          {group.sourceLabel} · {group.count}{' '}
                          {group.count === 1 ? 'shift' : 'shifts'}
                          {rangeLabel ? ` · ${rangeLabel}` : ''}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {isConfirming ? (
                          <>
                            <button
                              type="button"
                              disabled={isDeleting || !isOnline}
                              onClick={() => void handleDeleteGroup(group)}
                              className="min-h-[36px] px-3 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                            >
                              {isDeleting ? 'Removing…' : 'Remove shifts'}
                            </button>
                            <button
                              type="button"
                              disabled={isDeleting}
                              onClick={() => setConfirmDeleteKey(null)}
                              className="min-h-[36px] px-2.5 rounded-xl text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white cursor-pointer"
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            disabled={!isOnline}
                            onClick={() => setConfirmDeleteKey(group.key)}
                            aria-label={`Remove ${group.fileName}`}
                            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 cursor-pointer disabled:opacity-40"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {onOpenRosterImport && (
                <div className="pt-2 border-t border-slate-200/70 dark:border-white/[0.06] flex justify-end">
                  <button
                    type="button"
                    disabled={!isOnline}
                    onClick={() => onOpenRosterImport('screenshot')}
                    className="tap-press min-h-[38px] px-3.5 rounded-xl border border-slate-200 dark:border-white/[0.1] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.06] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                  >
                    <Upload className="w-3.5 h-3.5 text-amber-500" />
                    <span>Import another file</span>
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
};
