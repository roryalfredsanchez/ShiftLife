import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Clock,
  Moon,
  Plus,
  Repeat,
  X,
} from 'lucide-react';
import type {
  DayOverride,
  ManualShift,
  RotaConfig,
  ShiftColor,
  ShiftType,
} from '../types';
import { savePatternWithShiftTypes } from '../services/firestoreService';
import {
  computeWallClockShiftMetrics,
  DEFAULT_TIME_ZONE,
  detectPatternClashesWithManualShifts,
  formatMinutesAsHours,
  generateRotaRange,
  getIsoDateInTimeZone,
} from '../utils/rotaEngine';
import {
  buildDraftFromPreset,
  PATTERN_PRESETS,
  type DraftShiftType,
  type PatternPresetId,
} from '../utils/patternPresets';
import { getShiftColorStyle, SHIFT_COLORS } from '../utils/shiftColors';

interface Props {
  uid: string;
  shiftTypes: ShiftType[];
  rotaConfig: RotaConfig | null;
  dayOverrides: DayOverride[];
  manualShifts: ManualShift[];
  isOnline: boolean;
  onClose: () => void;
  onSaved?: () => void;
  onInspectDate?: (dateIso: string) => void;
}

const TIME_ZONES = [
  { value: 'Europe/London', label: 'UK (Europe/London · GMT/BST)' },
  { value: 'Europe/Dublin', label: 'Ireland (Europe/Dublin)' },
  { value: 'Europe/Paris', label: 'Central Europe (Europe/Paris)' },
  { value: 'America/New_York', label: 'US Eastern (America/New_York)' },
  { value: 'Australia/Sydney', label: 'Australia Eastern (Australia/Sydney)' },
  { value: 'UTC', label: 'UTC (No DST)' },
];

export const RepeatingPatternModal: React.FC<Props> = ({
  uid,
  shiftTypes,
  rotaConfig,
  dayOverrides,
  manualShifts,
  isOnline,
  onClose,
  onSaved,
  onInspectDate,
}) => {
  // Never pre-select a preset — users pick explicitly from equal choices
  const [selectedPreset, setSelectedPreset] = useState<PatternPresetId | null>(null);
  const [patternName, setPatternName] = useState<string>('');
  const [cycleStartDate, setCycleStartDate] = useState<string>(
    rotaConfig?.cycleStartDate || getIsoDateInTimeZone(Date.now(), DEFAULT_TIME_ZONE)
  );
  const [timeZone, setTimeZone] = useState<string>(rotaConfig?.timeZone || DEFAULT_TIME_ZONE);
  const [draftTypes, setDraftTypes] = useState<DraftShiftType[]>([]);
  const [cycleDays, setCycleDays] = useState<string[]>([]);
  const [expandedTypeId, setExpandedTypeId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSelectPreset = (presetId: PatternPresetId) => {
    const draft = buildDraftFromPreset(presetId, shiftTypes);
    setSelectedPreset(presetId);
    setPatternName(draft.patternName);
    setDraftTypes(draft.draftShiftTypes);
    setCycleDays(draft.cycleDays);
    setExpandedTypeId(null);
    setErrorMsg(null);
  };

  const handleAddDraftType = () => {
    const freshId = `draft_custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const usedColors = new Set(draftTypes.map((d) => d.color));
    const nextColor =
      SHIFT_COLORS.find((c) => c.id !== 'slate' && !usedColors.has(c.id))?.id ?? 'teal';
    const nextItem: DraftShiftType = {
      id: freshId,
      isExisting: false,
      name: 'New Shift',
      code: 'NEW',
      isOff: false,
      startTime: '09:00',
      endTime: '17:00',
      unpaidBreakMinutes: 30,
      color: nextColor,
    };
    setDraftTypes((prev) => [...prev, nextItem]);
    setExpandedTypeId(freshId);
  };

  const handleUpdateDraftType = (id: string, patch: Partial<DraftShiftType>) => {
    setDraftTypes((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        const next = { ...item, ...patch };
        if (patch.isOff === true) {
          next.startTime = '';
          next.endTime = '';
          next.unpaidBreakMinutes = 0;
        } else if (patch.isOff === false && !next.startTime) {
          next.startTime = '08:00';
          next.endTime = '16:00';
          next.unpaidBreakMinutes = 30;
        }
        return next;
      })
    );
  };

  const handleAddCycleDay = () => {
    if (draftTypes.length === 0 || cycleDays.length >= 84) return;
    const lastId = cycleDays[cycleDays.length - 1] ?? draftTypes[0].id;
    setCycleDays((prev) => [...prev, lastId]);
  };

  const handleUpdateCycleDay = (index: number, shiftTypeId: string) => {
    setCycleDays((prev) => prev.map((id, i) => (i === index ? shiftTypeId : id)));
  };

  const handleRemoveCycleDay = (index: number) => {
    setCycleDays((prev) => prev.filter((_, i) => i !== index));
  };

  const draftTypesById = useMemo(() => {
    const map: Record<string, DraftShiftType> = {};
    for (const d of draftTypes) map[d.id] = d;
    return map;
  }, [draftTypes]);

  // Convert local draft shift types to ShiftType[] for live clash detection & 14-day preview
  const previewShiftTypes: ShiftType[] = useMemo(
    () =>
      draftTypes.map((d) => ({
        id: d.id,
        ownerId: uid,
        name: d.name.trim() || (d.isOff ? 'Off' : 'Shift'),
        code: d.code.trim() || d.name.trim().slice(0, 3).toUpperCase() || 'SHF',
        isOff: d.isOff,
        startTime: d.isOff ? '' : d.startTime,
        endTime: d.isOff ? '' : d.endTime,
        unpaidBreakMinutes: d.isOff ? 0 : d.unpaidBreakMinutes,
        color: d.color,
      })),
    [draftTypes, uid]
  );

  const candidateConfig: RotaConfig | null = useMemo(() => {
    if (!selectedPreset || cycleDays.length === 0 || !cycleStartDate) return null;
    const validDays = cycleDays.filter((id) => Boolean(draftTypesById[id]));
    if (validDays.length === 0) return null;
    return {
      ownerId: uid,
      patternName: patternName.trim() || 'My Pattern',
      cycleStartDate,
      cycleDays: validDays,
      timeZone,
    };
  }, [selectedPreset, cycleDays, cycleStartDate, draftTypesById, uid, patternName, timeZone]);

  const clashes = useMemo(
    () =>
      detectPatternClashesWithManualShifts(
        candidateConfig,
        previewShiftTypes,
        dayOverrides,
        manualShifts
      ),
    [candidateConfig, previewShiftTypes, dayOverrides, manualShifts]
  );

  const previewDays = useMemo(() => {
    if (!candidateConfig) return [];
    return generateRotaRange(
      candidateConfig.cycleStartDate,
      14,
      candidateConfig,
      previewShiftTypes,
      dayOverrides,
      manualShifts
    );
  }, [candidateConfig, previewShiftTypes, dayOverrides, manualShifts]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline) {
      setErrorMsg('Reconnect to save your repeating pattern.');
      return;
    }
    if (!candidateConfig || cycleDays.length === 0) {
      setErrorMsg('Add at least one day to your repeating pattern.');
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    try {
      await savePatternWithShiftTypes(uid, {
        patternName: patternName.trim() || 'My Pattern',
        cycleStartDate,
        timeZone,
        shiftTypes: draftTypes,
        cycleDays,
      });
      onSaved?.();
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save repeating pattern.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm p-0 sm:p-4">
      <div className="w-full max-w-2xl max-h-[94vh] flex flex-col rounded-t-3xl sm:rounded-3xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#111726] shadow-2xl overflow-hidden">
        {/* Grab handle on mobile */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0">
          <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700" />
        </div>

        {/* Sticky Modal Header */}
        <div className="flex items-center justify-between gap-3 px-5 sm:px-6 py-4 border-b border-slate-200/80 dark:border-white/[0.08] shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            {selectedPreset && (
              <button
                type="button"
                onClick={() => setSelectedPreset(null)}
                aria-label="Back to presets"
                className="min-h-[44px] min-w-[44px] -ml-2 flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/[0.06] cursor-pointer shrink-0"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
            )}
            <div className="min-w-0">
              <h2 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-slate-50 truncate">
                Set up a repeating pattern
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {selectedPreset
                  ? 'Customise shift types, times, and cycle days before saving.'
                  : 'Choose a starting layout or build a custom cycle of any length.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close pattern builder"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/[0.06] cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-5">
          {!selectedPreset ? (
            /* STEP 1: EQUAL PRESET SELECTION (NOTHING PRE-SELECTED) */
            <div className="space-y-4">
              <p className="text-sm text-slate-600 dark:text-slate-300">
                Every option opens as an editable draft so you can change shift labels, colours,
                times, breaks, and days before saving.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {PATTERN_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleSelectPreset(preset.id)}
                    className={`min-h-[92px] p-4 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-slate-50/70 dark:bg-[#171F33] hover:border-amber-500/70 dark:hover:border-amber-500/60 text-left flex flex-col justify-between gap-2 transition-colors cursor-pointer ${
                      preset.id === 'custom' ? 'sm:col-span-2' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-base font-bold text-slate-900 dark:text-slate-50">
                        {preset.title}
                      </span>
                      <span className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400">
                        {preset.cycleLengthLabel}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400">{preset.summary}</p>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            /* STEP 2: FULL PRE-SAVE CUSTOMISATION (SHIFT TYPES, TIMES & CYCLE) */
            <form id="repeating-pattern-form" onSubmit={(e) => void handleSave(e)} className="space-y-6">
              {/* 1. Shift Types & Times (Editable before saving) */}
              <section className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-slate-50">
                      1. Shift types &amp; times
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Tap any shift type to adjust its label, times, unpaid break, or colour.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleAddDraftType}
                    className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-white/[0.1] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.06] inline-flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add shift type</span>
                  </button>
                </div>

                <div className="space-y-2.5">
                  {draftTypes.map((dt) => {
                    const style = getShiftColorStyle(dt.color);
                    const isOpen = expandedTypeId === dt.id;
                    const metrics = dt.isOff
                      ? null
                      : computeWallClockShiftMetrics(dt.startTime, dt.endTime);
                    const paidMins = metrics
                      ? Math.max(0, metrics.naiveMinutes - dt.unpaidBreakMinutes)
                      : 0;

                    return (
                      <div
                        key={dt.id}
                        className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-slate-50/70 dark:bg-[#171F33] overflow-hidden"
                      >
                        <button
                          type="button"
                          onClick={() => setExpandedTypeId(isOpen ? null : dt.id)}
                          className="w-full min-h-[56px] px-3.5 py-2.5 flex items-center justify-between gap-3 text-left cursor-pointer"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <span
                              className={`px-2.5 py-1 rounded-lg border text-xs font-bold shrink-0 ${style.cellBg} ${style.cellBorder} ${style.codeText}`}
                            >
                              {dt.name || 'Shift'}
                            </span>
                            <div className="min-w-0">
                              {dt.isOff ? (
                                <p className="text-xs text-slate-500 dark:text-slate-400">
                                  Rest / Off day
                                </p>
                              ) : (
                                <p className="text-xs font-mono-tabular text-slate-700 dark:text-slate-200 truncate">
                                  {dt.startTime}–{dt.endTime}
                                  {metrics?.crossesMidnight ? ' (+1d)' : ''} ·{' '}
                                  {formatMinutesAsHours(paidMins)} paid
                                  {dt.unpaidBreakMinutes > 0
                                    ? ` · ${dt.unpaidBreakMinutes}m break`
                                    : ''}
                                </p>
                              )}
                            </div>
                          </div>
                          <span className="text-xs font-semibold text-amber-600 dark:text-amber-400 shrink-0">
                            {isOpen ? 'Done' : 'Edit'}
                          </span>
                        </button>

                        {isOpen && (
                          <div className="px-3.5 pb-4 pt-2 border-t border-slate-200/70 dark:border-white/[0.06] space-y-3">
                            <div className="grid grid-cols-2 gap-2">
                              <button
                                type="button"
                                onClick={() => handleUpdateDraftType(dt.id, { isOff: false })}
                                className={`min-h-[40px] rounded-xl text-xs font-semibold border cursor-pointer ${
                                  !dt.isOff
                                    ? 'bg-amber-500 text-slate-950 border-transparent'
                                    : 'border-slate-200 dark:border-white/[0.1] text-slate-600 dark:text-slate-300'
                                }`}
                              >
                                Working Shift
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  handleUpdateDraftType(dt.id, {
                                    isOff: true,
                                    color: 'slate',
                                  })
                                }
                                className={`min-h-[40px] rounded-xl text-xs font-semibold border cursor-pointer ${
                                  dt.isOff
                                    ? 'bg-amber-500 text-slate-950 border-transparent'
                                    : 'border-slate-200 dark:border-white/[0.1] text-slate-600 dark:text-slate-300'
                                }`}
                              >
                                Off / Rest Day
                              </button>
                            </div>

                            <div className="grid grid-cols-3 gap-2.5">
                              <div className="col-span-2">
                                <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                                  Label
                                </label>
                                <input
                                  maxLength={40}
                                  value={dt.name}
                                  onChange={(e) =>
                                    handleUpdateDraftType(dt.id, {
                                      name: e.target.value,
                                      code:
                                        e.target.value
                                          .replace(/[^a-zA-Z0-9]/g, '')
                                          .slice(0, 3)
                                          .toUpperCase() || dt.code,
                                    })
                                  }
                                  className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0D1321] px-3 text-sm text-slate-900 dark:text-slate-100"
                                />
                              </div>
                              <div>
                                <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                                  Short code
                                </label>
                                <input
                                  maxLength={6}
                                  value={dt.code}
                                  onChange={(e) =>
                                    handleUpdateDraftType(dt.id, {
                                      code: e.target.value.toUpperCase(),
                                    })
                                  }
                                  className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0D1321] px-3 text-sm font-mono-tabular uppercase text-slate-900 dark:text-slate-100"
                                />
                              </div>
                            </div>

                            {!dt.isOff && (
                              <div className="grid grid-cols-3 gap-2.5">
                                <div>
                                  <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                                    Start
                                  </label>
                                  <input
                                    type="time"
                                    value={dt.startTime}
                                    onChange={(e) =>
                                      handleUpdateDraftType(dt.id, { startTime: e.target.value })
                                    }
                                    className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0D1321] px-2.5 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                                  />
                                </div>
                                <div>
                                  <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                                    End
                                  </label>
                                  <input
                                    type="time"
                                    value={dt.endTime}
                                    onChange={(e) =>
                                      handleUpdateDraftType(dt.id, { endTime: e.target.value })
                                    }
                                    className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0D1321] px-2.5 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                                  />
                                </div>
                                <div>
                                  <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                                    Break (m)
                                  </label>
                                  <input
                                    type="number"
                                    min={0}
                                    max={240}
                                    value={dt.unpaidBreakMinutes}
                                    onChange={(e) =>
                                      handleUpdateDraftType(dt.id, {
                                        unpaidBreakMinutes: Math.max(
                                          0,
                                          Math.min(240, Number(e.target.value) || 0)
                                        ),
                                      })
                                    }
                                    className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0D1321] px-2.5 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                                  />
                                </div>
                              </div>
                            )}

                            {metrics?.crossesMidnight && (
                              <p className="text-xs text-indigo-600 dark:text-indigo-300 inline-flex items-center gap-1.5">
                                <Moon className="w-3.5 h-3.5" />
                                <span>Overnight shift — finishes the next morning</span>
                              </p>
                            )}

                            <div>
                              <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1.5">
                                Shift colour
                              </label>
                              <div className="grid grid-cols-8 gap-2">
                                {SHIFT_COLORS.map((c) => {
                                  const selected = dt.color === c.id;
                                  return (
                                    <button
                                      key={c.id}
                                      type="button"
                                      onClick={() => handleUpdateDraftType(dt.id, { color: c.id })}
                                      aria-label={c.label}
                                      title={c.label}
                                      className={`min-h-[36px] rounded-xl flex items-center justify-center cursor-pointer ${c.swatch} ${
                                        selected
                                          ? 'ring-2 ring-offset-2 ring-slate-900 dark:ring-white ring-offset-white dark:ring-offset-[#171F33]'
                                          : 'opacity-80 hover:opacity-100'
                                      }`}
                                    >
                                      {selected && <Check className="w-4 h-4 text-white" />}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* 2. Pattern Details & Cycle Sequence */}
              <section className="space-y-4 pt-2 border-t border-slate-200/80 dark:border-white/[0.08]">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-50 flex items-center gap-2">
                    <Repeat className="w-4 h-4 text-amber-500" />
                    <span>2. Repeating cycle ({cycleDays.length} days)</span>
                  </h3>
                  <button
                    type="button"
                    disabled={cycleDays.length >= 84}
                    onClick={handleAddCycleDay}
                    className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-white/[0.1] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.06] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add day</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                      Pattern name
                    </label>
                    <input
                      maxLength={80}
                      value={patternName}
                      onChange={(e) => setPatternName(e.target.value)}
                      placeholder="e.g. My rota"
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0D1321] px-3 text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                      Day 1 starts on
                    </label>
                    <input
                      type="date"
                      required
                      value={cycleStartDate}
                      onChange={(e) => setCycleStartDate(e.target.value)}
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0D1321] px-3 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                      Time zone
                    </label>
                    <select
                      value={timeZone}
                      onChange={(e) => setTimeZone(e.target.value)}
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0D1321] px-3 text-sm text-slate-900 dark:text-slate-100"
                    >
                      {TIME_ZONES.map((tz) => (
                        <option key={tz.value} value={tz.value}>
                          {tz.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {cycleDays.map((typeId, idx) => {
                    const dt = draftTypesById[typeId];
                    const style = getShiftColorStyle(dt?.color ?? 'slate');
                    return (
                      <div
                        key={idx}
                        className={`rounded-xl border p-2 flex items-center gap-2 ${style.cellBg} ${style.cellBorder}`}
                      >
                        <span className="text-xs font-bold font-mono-tabular text-slate-700 dark:text-slate-200 w-12 shrink-0 pl-1">
                          Day {idx + 1}
                        </span>
                        <select
                          aria-label={`Shift for day ${idx + 1}`}
                          value={typeId}
                          onChange={(e) => handleUpdateCycleDay(idx, e.target.value)}
                          className="flex-1 min-w-0 min-h-[40px] rounded-lg border border-slate-200/80 dark:border-white/[0.1] bg-white dark:bg-[#0D1321] px-2.5 text-xs font-semibold text-slate-900 dark:text-slate-100"
                        >
                          {draftTypes.map((opt) => (
                            <option key={opt.id} value={opt.id}>
                              {opt.name}
                              {opt.isOff ? ' (Off)' : ` (${opt.startTime}–${opt.endTime})`}
                            </option>
                          ))}
                        </select>
                        {cycleDays.length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleRemoveCycleDay(idx)}
                            aria-label={`Remove day ${idx + 1}`}
                            className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-slate-500 hover:text-rose-500 cursor-pointer shrink-0"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* Live Clash Warning against existing manual shifts */}
              {clashes.length > 0 && (
                <div
                  role="alert"
                  className="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-4 space-y-2"
                >
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="w-5 h-5 text-rose-500 shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <p className="text-sm font-bold text-rose-800 dark:text-rose-200">
                        {clashes.length} {clashes.length === 1 ? 'clash' : 'clashes'} with your
                        existing manual shifts
                      </p>
                      <p className="text-xs text-rose-700 dark:text-rose-300">
                        Saving this pattern will never delete your manual entries. Both will remain
                        on your calendar with clash markers.
                      </p>
                    </div>
                  </div>
                  <ul className="space-y-1 pl-7 text-xs font-mono-tabular text-rose-800 dark:text-rose-200">
                    {clashes.slice(0, 4).map((c, idx) => (
                      <li key={idx} className="flex items-center justify-between gap-2">
                        <span className="truncate">
                          {c.date}: {c.shiftA.label} overlaps {c.shiftB.label} by{' '}
                          {formatMinutesAsHours(c.overlapMinutes)}
                        </span>
                        {onInspectDate && (
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onInspectDate(c.date);
                            }}
                            className="font-sans font-semibold underline shrink-0 cursor-pointer"
                          >
                            Inspect
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* 14-Day Colour + Text Label Preview */}
              {previewDays.length > 0 && (
                <section className="space-y-2 pt-2 border-t border-slate-200/80 dark:border-white/[0.08]">
                  <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 inline-flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-amber-500" />
                    <span>First 14 days from {cycleStartDate}</span>
                  </p>
                  <div className="grid grid-cols-7 gap-1.5">
                    {previewDays.map((d) => {
                      const style = getShiftColorStyle(d.color);
                      return (
                        <div
                          key={d.date}
                          className={`rounded-xl border p-1.5 text-center ${style.cellBg} ${style.cellBorder} ${
                            d.hasClashes ? 'ring-2 ring-rose-500' : ''
                          }`}
                        >
                          <p className="text-[10px] font-mono-tabular text-slate-500 dark:text-slate-400">
                            {d.date.slice(5)}
                          </p>
                          <p
                            className={`text-[11px] font-bold truncate mt-0.5 ${style.codeText}`}
                          >
                            {d.shifts.length > 1
                              ? `${d.shifts.length} shifts`
                              : d.shifts[0]?.label ?? d.label}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {errorMsg && (
                <p className="text-xs text-rose-600 dark:text-rose-400" role="alert">
                  {errorMsg}
                </p>
              )}
            </form>
          )}
        </div>

        {/* Sticky Footer Action Bar */}
        {selectedPreset && (
          <div className="px-5 sm:px-6 py-4 border-t border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-[#111726] flex items-center justify-between gap-3 shrink-0 pb-safe">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[46px] px-4 rounded-xl border border-slate-200 dark:border-white/[0.1] text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.06] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="repeating-pattern-form"
              disabled={saving || !isOnline || cycleDays.length === 0}
              className="flex-1 sm:flex-initial min-h-[46px] px-6 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <Check className="w-4 h-4" />
              <span>
                {saving
                  ? 'Saving...'
                  : clashes.length > 0
                    ? 'Save Pattern & Keep Manual Shifts'
                    : 'Save Repeating Pattern'}
              </span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
