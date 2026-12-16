import type { RosterCode, ShiftColor, ShiftType } from '../types';

export interface ShiftColorStyle {
  id: ShiftColor;
  label: string;
  swatch: string;
  cellBg: string;
  cellBorder: string;
  codeText: string;
  accentText: string;
  dot: string;
  barBg: string;
  barText: string;
  barBorder: string;
  bufferBg: string;
  bufferBorder: string;
}

export const SHIFT_COLORS: ShiftColorStyle[] = [
  {
    id: 'amber',
    label: 'Amber',
    swatch: 'bg-amber-500',
    cellBg: 'bg-amber-500/12 dark:bg-amber-500/15',
    cellBorder: 'border-amber-500/35 dark:border-amber-400/35',
    codeText: 'text-amber-700 dark:text-amber-300',
    accentText: 'text-amber-600 dark:text-amber-400',
    dot: 'bg-amber-500 dark:bg-amber-400',
    barBg: 'bg-amber-500 dark:bg-amber-500/90',
    barText: 'text-slate-950',
    barBorder: 'border-amber-600/40 dark:border-amber-300/50',
    bufferBg: 'bg-amber-500/15 dark:bg-amber-400/15',
    bufferBorder: 'border-amber-500/45 dark:border-amber-400/40',
  },
  {
    id: 'sky',
    label: 'Sky',
    swatch: 'bg-sky-500',
    cellBg: 'bg-sky-500/12 dark:bg-sky-500/15',
    cellBorder: 'border-sky-500/35 dark:border-sky-400/35',
    codeText: 'text-sky-700 dark:text-sky-300',
    accentText: 'text-sky-600 dark:text-sky-400',
    dot: 'bg-sky-500 dark:bg-sky-400',
    barBg: 'bg-sky-600 dark:bg-sky-500/90',
    barText: 'text-white',
    barBorder: 'border-sky-700/40 dark:border-sky-300/40',
    bufferBg: 'bg-sky-500/15 dark:bg-sky-400/15',
    bufferBorder: 'border-sky-500/45 dark:border-sky-400/40',
  },
  {
    id: 'indigo',
    label: 'Indigo',
    swatch: 'bg-indigo-500',
    cellBg: 'bg-indigo-500/12 dark:bg-indigo-500/18',
    cellBorder: 'border-indigo-500/35 dark:border-indigo-400/40',
    codeText: 'text-indigo-700 dark:text-indigo-300',
    accentText: 'text-indigo-600 dark:text-indigo-400',
    dot: 'bg-indigo-500 dark:bg-indigo-400',
    barBg: 'bg-indigo-600 dark:bg-indigo-500/90',
    barText: 'text-white',
    barBorder: 'border-indigo-700/40 dark:border-indigo-300/40',
    bufferBg: 'bg-indigo-500/15 dark:bg-indigo-400/15',
    bufferBorder: 'border-indigo-500/45 dark:border-indigo-400/40',
  },
  {
    id: 'emerald',
    label: 'Emerald',
    swatch: 'bg-emerald-500',
    cellBg: 'bg-emerald-500/12 dark:bg-emerald-500/15',
    cellBorder: 'border-emerald-500/35 dark:border-emerald-400/35',
    codeText: 'text-emerald-700 dark:text-emerald-300',
    accentText: 'text-emerald-600 dark:text-emerald-400',
    dot: 'bg-emerald-500 dark:bg-emerald-400',
    barBg: 'bg-emerald-600 dark:bg-emerald-500/90',
    barText: 'text-white',
    barBorder: 'border-emerald-700/40 dark:border-emerald-300/40',
    bufferBg: 'bg-emerald-500/15 dark:bg-emerald-400/15',
    bufferBorder: 'border-emerald-500/45 dark:border-emerald-400/40',
  },
  {
    id: 'rose',
    label: 'Rose',
    swatch: 'bg-rose-500',
    cellBg: 'bg-rose-500/12 dark:bg-rose-500/15',
    cellBorder: 'border-rose-500/35 dark:border-rose-400/35',
    codeText: 'text-rose-700 dark:text-rose-300',
    accentText: 'text-rose-600 dark:text-rose-400',
    dot: 'bg-rose-500 dark:bg-rose-400',
    barBg: 'bg-rose-600 dark:bg-rose-500/90',
    barText: 'text-white',
    barBorder: 'border-rose-700/40 dark:border-rose-300/40',
    bufferBg: 'bg-rose-500/15 dark:bg-rose-400/15',
    bufferBorder: 'border-rose-500/45 dark:border-rose-400/40',
  },
  {
    id: 'violet',
    label: 'Violet',
    swatch: 'bg-violet-500',
    cellBg: 'bg-violet-500/12 dark:bg-violet-500/15',
    cellBorder: 'border-violet-500/35 dark:border-violet-400/35',
    codeText: 'text-violet-700 dark:text-violet-300',
    accentText: 'text-violet-600 dark:text-violet-400',
    dot: 'bg-violet-500 dark:bg-violet-400',
    barBg: 'bg-violet-600 dark:bg-violet-500/90',
    barText: 'text-white',
    barBorder: 'border-violet-700/40 dark:border-violet-300/40',
    bufferBg: 'bg-violet-500/15 dark:bg-violet-400/15',
    bufferBorder: 'border-violet-500/45 dark:border-violet-400/40',
  },
  {
    id: 'teal',
    label: 'Teal',
    swatch: 'bg-teal-500',
    cellBg: 'bg-teal-500/12 dark:bg-teal-500/15',
    cellBorder: 'border-teal-500/35 dark:border-teal-400/35',
    codeText: 'text-teal-700 dark:text-teal-300',
    accentText: 'text-teal-600 dark:text-teal-400',
    dot: 'bg-teal-500 dark:bg-teal-400',
    barBg: 'bg-teal-600 dark:bg-teal-500/90',
    barText: 'text-white',
    barBorder: 'border-teal-700/40 dark:border-teal-300/40',
    bufferBg: 'bg-teal-500/15 dark:bg-teal-400/15',
    bufferBorder: 'border-teal-500/45 dark:border-teal-400/40',
  },
  {
    id: 'slate',
    label: 'Slate',
    swatch: 'bg-slate-400 dark:bg-slate-500',
    cellBg: 'bg-slate-100/80 dark:bg-slate-800/40',
    cellBorder: 'border-slate-200 dark:border-slate-800',
    codeText: 'text-slate-600 dark:text-slate-400',
    accentText: 'text-slate-500 dark:text-slate-400',
    dot: 'bg-slate-400 dark:bg-slate-500',
    barBg: 'bg-slate-600 dark:bg-slate-500/90',
    barText: 'text-white',
    barBorder: 'border-slate-700/40 dark:border-slate-300/30',
    bufferBg: 'bg-slate-500/15 dark:bg-slate-400/15',
    bufferBorder: 'border-slate-400/50 dark:border-slate-500/50',
  },
];

const COLOR_MAP: Record<ShiftColor, ShiftColorStyle> = SHIFT_COLORS.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<ShiftColor, ShiftColorStyle>
);

export function getShiftColorStyle(color: ShiftColor | undefined | null): ShiftColorStyle {
  if (!color) return COLOR_MAP.slate;
  return COLOR_MAP[color] ?? COLOR_MAP.slate;
}

function normKey(v: string | undefined | null): string {
  return String(v || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ');
}

/**
 * Matches a shift (manual, imported, or roster code) to one of the user's configured ShiftTypes
 * by short code first, then by exact label/name.
 */
export function findMatchingShiftType(
  item: { code?: string; label?: string; title?: string },
  shiftTypes: ShiftType[]
): ShiftType | null {
  if (!shiftTypes || shiftTypes.length === 0) return null;
  const codeKey = normKey(item.code);
  const labelKey = normKey(item.label || item.title);

  if (codeKey) {
    const byCode = shiftTypes.find((st) => normKey(st.code) === codeKey);
    if (byCode) return byCode;
  }
  if (labelKey) {
    const byName = shiftTypes.find((st) => normKey(st.name) === labelKey);
    if (byName) return byName;
  }
  return null;
}

export interface UnifiedColorResolution {
  color: ShiftColor;
  matchedShiftType: ShiftType | null;
  isCustomColor: boolean;
  source: 'shift_type' | 'custom_override' | 'imported' | 'default';
}

/**
 * Single authoritative shift colour resolver used across Setup, Calendar, Home, 7-day Timeline,
 * and Combined Together views.
 * - If a shift matches a configured ShiftType and has a different stored colour, flags `isCustomColor: true`
 *   so the UI can show it clearly and offer "Reset to [ShiftType] colour".
 * - Otherwise uses the ShiftType colour, falling back to learned RosterCode colour or category default.
 */
export function resolveUnifiedShiftColor(params: {
  storedColor?: ShiftColor;
  code?: string;
  label?: string;
  title?: string;
  shiftCategory?: string;
  isAwayFromHome?: boolean;
  shiftTypes: ShiftType[];
  rosterCodes?: RosterCode[];
}): UnifiedColorResolution {
  const matchedShiftType = findMatchingShiftType(params, params.shiftTypes);
  const codeKey = normKey(params.code);
  const matchedRosterCode =
    codeKey && params.rosterCodes
      ? params.rosterCodes.find((rc) => normKey(rc.code) === codeKey) ?? null
      : null;

  if (params.storedColor && COLOR_MAP[params.storedColor]) {
    if (matchedShiftType) {
      if (params.storedColor !== matchedShiftType.color) {
        return {
          color: params.storedColor,
          matchedShiftType,
          isCustomColor: true,
          source: 'custom_override',
        };
      }
      return {
        color: matchedShiftType.color,
        matchedShiftType,
        isCustomColor: false,
        source: 'shift_type',
      };
    }
    return {
      color: params.storedColor,
      matchedShiftType: null,
      isCustomColor: false,
      source: 'imported',
    };
  }

  if (matchedShiftType) {
    return {
      color: matchedShiftType.color,
      matchedShiftType,
      isCustomColor: false,
      source: 'shift_type',
    };
  }

  if (matchedRosterCode?.color && COLOR_MAP[matchedRosterCode.color]) {
    return {
      color: matchedRosterCode.color,
      matchedShiftType: null,
      isCustomColor: false,
      source: 'imported',
    };
  }

  const fallback: ShiftColor =
    params.isAwayFromHome || params.shiftCategory === 'travel'
      ? 'violet'
      : params.shiftCategory === 'night'
        ? 'indigo'
        : params.shiftCategory === 'off'
          ? 'slate'
          : 'sky';

  return {
    color: fallback,
    matchedShiftType: null,
    isCustomColor: false,
    source: 'default',
  };
}

/**
 * Resolves the user's saved colour for Annual Leave days (which are stored as dayOverrides
 * with overrideType='annual_leave' rather than partnerShifts). Checks saved RosterCodes
 * marked isAnnualLeave (preferring an exact label/code match when provided), then ShiftTypes,
 * falling back to 'emerald' when the user has not chosen a colour.
 */
export function resolveAnnualLeaveColor(
  rosterCodes?: RosterCode[],
  shiftTypes?: ShiftType[],
  customLabel?: string
): ShiftColor {
  const labelKey = normKey(customLabel);
  const codes = rosterCodes ?? [];

  if (labelKey) {
    const exactCodeMatch = codes.find(
      (rc) =>
        rc.color &&
        COLOR_MAP[rc.color] &&
        (normKey(rc.label) === labelKey || normKey(rc.code) === labelKey)
    );
    if (exactCodeMatch?.color) return exactCodeMatch.color;
  }

  const flaggedLeaveCode = codes.find(
    (rc) => rc.isAnnualLeave && rc.color && COLOR_MAP[rc.color]
  );
  if (flaggedLeaveCode?.color) return flaggedLeaveCode.color;

  const namedLeaveCode = codes.find(
    (rc) =>
      rc.color &&
      COLOR_MAP[rc.color] &&
      (normKey(rc.code) === 'AL' || /\bANNUAL\s*LEAVE\b|\bHOLIDAY\b/.test(normKey(rc.label)))
  );
  if (namedLeaveCode?.color) return namedLeaveCode.color;

  const leaveShiftType = (shiftTypes ?? []).find(
    (st) =>
      COLOR_MAP[st.color] &&
      (normKey(st.code) === 'AL' ||
        (labelKey && normKey(st.name) === labelKey) ||
        /\bANNUAL\s*LEAVE\b/.test(normKey(st.name)))
  );
  if (leaveShiftType) return leaveShiftType.color;

  return 'emerald';
}
