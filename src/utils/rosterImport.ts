import type {
  DayOverride,
  LeaveAllowanceConfig,
  LeaveRequest,
  PartnerShift,
  RosterCode,
  RosterUncertaintyFlag,
  ShiftCategory,
  ShiftColor,
  ShiftKind,
} from '../types';
import {
  makeDeterministicIcsDocId,
  sanitizeSimpleLabel,
  type ParsedIcsEntry,
} from './icsParser';
import {
  addDays,
  DEFAULT_TIME_ZONE,
  diffDays,
  getIsoDateInTimeZone,
  resolveWallClockToUtcMs,
} from './rotaEngine';
import { formatUtcInHomeTimeHHMM, parseUtcOrLocalTimestamp } from './togetherEngine';

export const DEFAULT_LEAVE_CODES = ['AL'];

export interface RawGeminiRosterEntry {
  rawCode: string;
  label: string;
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  detectedTimeZone: string;
  kind: 'shift' | 'trip';
  shiftCategory: ShiftCategory;
  isOff: boolean;
  isAwayFromHome: boolean;
  detectedColor?: ShiftColor | '';
  uncertainties: RosterUncertaintyFlag[];
  uncertaintyNote: string;
}

export type DraftColorSource = 'learned' | 'image' | 'user' | 'default';

export interface RosterDraftItem {
  draftId: string;
  source: 'screenshot' | 'ics';
  rawCode: string;
  label: string;
  startDate: string; // YYYY-MM-DD
  startTime: string; // HH:MM or ''
  endDate: string; // YYYY-MM-DD
  endTime: string; // HH:MM or ''
  timeZone: string; // IANA or 'UTC'
  kind: ShiftKind;
  shiftCategory: ShiftCategory;
  isOff: boolean;
  isAnnualLeave?: boolean;
  isAwayFromHome: boolean;
  color?: ShiftColor;
  suggestedImageColor?: ShiftColor;
  colorSource?: DraftColorSource;
  uncertainties: RosterUncertaintyFlag[];
  uncertaintyNote: string;
  matchStatus: 'new' | 'updated' | 'unchanged';
  matchedShiftId?: string;
  matchedExistingSummary?: string;
  externalUid: string;
  docId: string;
  selected: boolean;
}

export interface RosterColorGroup {
  groupKey: string;
  rawCode: string;
  label: string;
  startTime: string;
  endTime: string;
  shiftCategory: ShiftCategory;
  isAwayFromHome: boolean;
  isAnnualLeave: boolean;
  color: ShiftColor;
  colorSource?: DraftColorSource;
  suggestedImageColor?: ShiftColor;
  draftIds: string[];
  count: number;
  persistCode: string;
}

export interface ContiguousLeaveSpan {
  startDate: string;
  endDate: string;
  dates: string[];
  sourceKey: string;
  docId: string;
}

export function normalizeRosterCode(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_/+\-. ]/g, '')
    .slice(0, 24);
}

export function makeRosterCodeDocId(code: string): string {
  const norm = normalizeRosterCode(code);
  const slug = norm.replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').toLowerCase();
  const hash = makeDeterministicIcsDocId(`code:${norm}`).slice(4, 12);
  return `rc_${slug.slice(0, 24) || 'code'}_${hash}`;
}

export function getEffectiveLeaveCodes(
  allowanceConfig?: LeaveAllowanceConfig | null,
  rosterCodes?: RosterCode[]
): string[] {
  const set = new Set<string>(DEFAULT_LEAVE_CODES);
  for (const raw of allowanceConfig?.leaveCodes ?? []) {
    const clean = normalizeRosterCode(raw);
    if (clean) set.add(clean);
  }
  for (const rc of rosterCodes ?? []) {
    if (rc.isAnnualLeave) {
      const clean = normalizeRosterCode(rc.code);
      if (clean) set.add(clean);
    }
  }
  return Array.from(set);
}

export function isAnnualLeaveMatch(params: {
  rawCode: string;
  label: string;
  leaveCodes: string[];
  learnedCode?: RosterCode;
}): boolean {
  if (params.learnedCode?.isAnnualLeave) return true;
  const codeSet = new Set(params.leaveCodes.map(normalizeRosterCode).filter(Boolean));
  const normCode = normalizeRosterCode(params.rawCode);
  const normLabel = normalizeRosterCode(params.label);
  if (normCode && codeSet.has(normCode)) return true;
  if (normLabel && codeSet.has(normLabel)) return true;
  // Also match common phrases like "Annual Leave" or "AL - Holiday"
  if (/\b(annual\s*leave|paid\s*leave)\b/i.test(params.label)) return true;
  const firstToken = normLabel.split(/\s+/)[0];
  if (firstToken && codeSet.has(firstToken) && params.label.trim().length <= 24) return true;
  return false;
}

export function defaultColorForShift(draft: {
  shiftCategory: ShiftCategory;
  isAwayFromHome?: boolean;
  isAnnualLeave?: boolean;
  label?: string;
}): ShiftColor {
  if (draft.isAnnualLeave) return 'emerald';
  if (draft.isAwayFromHome || draft.shiftCategory === 'travel') return 'violet';
  if (draft.shiftCategory === 'night' || /\bnight\b/i.test(draft.label || '')) return 'indigo';
  if (draft.shiftCategory === 'swing' || /\b(late|evening|pm|swing)\b/i.test(draft.label || '')) {
    return 'amber';
  }
  if (draft.shiftCategory === 'on_call') return 'rose';
  if (draft.shiftCategory === 'off') return 'slate';
  return 'sky';
}

export function getDraftColorGroupKey(
  draft: Pick<
    RosterDraftItem,
    'rawCode' | 'label' | 'startTime' | 'endTime' | 'isAnnualLeave' | 'isOff'
  >
): string {
  if (draft.isAnnualLeave) {
    const code = normalizeRosterCode(draft.rawCode) || 'AL';
    return `AL|${code}`;
  }
  const code = normalizeRosterCode(draft.rawCode);
  const labelKey = normalizeRosterCode(draft.label) || 'DUTY';
  const base = code || labelKey;
  return `${base}|${draft.startTime || ''}|${draft.endTime || ''}`;
}

export function makeColorGroupPersistCode(
  group: Pick<RosterColorGroup, 'rawCode' | 'label' | 'startTime' | 'endTime' | 'isAnnualLeave'>,
  hasTimeCollisionForCode: boolean
): string {
  if (group.isAnnualLeave) {
    return normalizeRosterCode(group.rawCode) || 'AL';
  }
  const code = normalizeRosterCode(group.rawCode);
  if (code) {
    if (hasTimeCollisionForCode && group.startTime) {
      return normalizeRosterCode(`${code}_${group.startTime.replace(':', '')}`);
    }
    return code;
  }
  const labelNorm = normalizeRosterCode(group.label) || 'SHIFT';
  if (group.startTime) {
    const suffix = group.startTime.replace(':', '');
    return normalizeRosterCode(`${labelNorm.slice(0, 18)} ${suffix}`);
  }
  return labelNorm.slice(0, 24);
}

export function findRememberedShiftColor(
  draft: Pick<
    RosterDraftItem,
    'rawCode' | 'label' | 'startTime' | 'endTime' | 'shiftCategory' | 'isAwayFromHome' | 'isAnnualLeave'
  >,
  rosterCodes: RosterCode[]
): ShiftColor | null {
  const normCode = normalizeRosterCode(draft.rawCode);
  const normLabel = normalizeRosterCode(draft.label);
  const startSuffix = draft.startTime ? draft.startTime.replace(':', '') : '';

  // 1. Exact code + startTime + endTime match
  if (normCode) {
    const exactCodeTime = rosterCodes.find(
      (rc) =>
        rc.color &&
        (normalizeRosterCode(rc.code) === normCode ||
          (startSuffix &&
            normalizeRosterCode(rc.code) === normalizeRosterCode(`${normCode}_${startSuffix}`))) &&
        (!draft.startTime || rc.startTime === draft.startTime) &&
        (!draft.endTime || rc.endTime === draft.endTime)
    );
    if (exactCodeTime?.color) return exactCodeTime.color;

    const codeOnly = rosterCodes.find((rc) => rc.color && normalizeRosterCode(rc.code) === normCode);
    if (codeOnly?.color) return codeOnly.color;
  }

  // 2. Normalized label + startTime/endTime match (for shifts without short codes)
  if (normLabel) {
    const labelWithTimeCode = startSuffix
      ? normalizeRosterCode(`${normLabel.slice(0, 18)} ${startSuffix}`)
      : '';
    const exactLabelTime = rosterCodes.find(
      (rc) =>
        rc.color &&
        ((labelWithTimeCode && normalizeRosterCode(rc.code) === labelWithTimeCode) ||
          (normalizeRosterCode(rc.label) === normLabel &&
            rc.startTime === draft.startTime &&
            rc.endTime === draft.endTime))
    );
    if (exactLabelTime?.color) return exactLabelTime.color;

    const labelOnly = rosterCodes.find(
      (rc) =>
        rc.color &&
        (normalizeRosterCode(rc.label) === normLabel || normalizeRosterCode(rc.code) === normLabel)
    );
    if (labelOnly?.color) return labelOnly.color;
  }

  return null;
}

export function resolveRememberedShiftColor(
  draft: Pick<
    RosterDraftItem,
    'rawCode' | 'label' | 'startTime' | 'endTime' | 'shiftCategory' | 'isAwayFromHome' | 'isAnnualLeave'
  >,
  rosterCodes: RosterCode[]
): ShiftColor {
  return findRememberedShiftColor(draft, rosterCodes) ?? defaultColorForShift(draft);
}

export function resolveColorForPartnerShift(
  shift: PartnerShift,
  rosterCodes: RosterCode[]
): ShiftColor {
  if (shift.color) return shift.color;
  return resolveRememberedShiftColor(
    {
      rawCode: shift.code || '',
      label: shift.title,
      startTime: '',
      endTime: '',
      shiftCategory: shift.shiftCategory,
      isAwayFromHome: Boolean(shift.isAwayFromHome || shift.kind === 'trip'),
      isAnnualLeave: false,
    },
    rosterCodes
  );
}

export function buildRosterColorGroups(drafts: RosterDraftItem[]): RosterColorGroup[] {
  const map = new Map<string, RosterColorGroup>();
  const codeTimeVariants = new Map<string, Set<string>>();

  for (const d of drafts) {
    if (d.isOff && !d.isAnnualLeave) continue;
    const key = getDraftColorGroupKey(d);
    const normCode = normalizeRosterCode(d.rawCode);
    if (normCode) {
      const variants = codeTimeVariants.get(normCode) ?? new Set<string>();
      variants.add(`${d.startTime}|${d.endTime}`);
      codeTimeVariants.set(normCode, variants);
    }

    const existing = map.get(key);
    if (existing) {
      existing.draftIds.push(d.draftId);
      existing.count += 1;
      if (!existing.suggestedImageColor && d.suggestedImageColor) {
        existing.suggestedImageColor = d.suggestedImageColor;
      }
    } else {
      map.set(key, {
        groupKey: key,
        rawCode: normCode,
        label: d.label || normCode || (d.isAnnualLeave ? 'Annual Leave' : 'Shift'),
        startTime: d.isAnnualLeave ? '' : d.startTime,
        endTime: d.isAnnualLeave ? '' : d.endTime,
        shiftCategory: d.shiftCategory,
        isAwayFromHome: d.isAwayFromHome,
        isAnnualLeave: Boolean(d.isAnnualLeave),
        color: d.color || defaultColorForShift(d),
        colorSource: d.colorSource,
        suggestedImageColor: d.suggestedImageColor,
        draftIds: [d.draftId],
        count: 1,
        persistCode: '',
      });
    }
  }

  return Array.from(map.values())
    .map((group) => {
      const hasCollision =
        Boolean(group.rawCode) && (codeTimeVariants.get(group.rawCode)?.size ?? 0) > 1;
      return {
        ...group,
        persistCode: makeColorGroupPersistCode(group, hasCollision),
      };
    })
    .sort((a, b) => {
      if (a.isAnnualLeave !== b.isAnnualLeave) return a.isAnnualLeave ? 1 : -1;
      return b.count - a.count || a.label.localeCompare(b.label);
    });
}

export function groupContiguousLeaveDates(dates: string[]): ContiguousLeaveSpan[] {
  const unique = Array.from(
    new Set(dates.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)))
  ).sort();
  if (unique.length === 0) return [];

  const spans: string[][] = [];
  let current: string[] = [unique[0]];
  for (let i = 1; i < unique.length; i++) {
    const prev = current[current.length - 1];
    if (diffDays(prev, unique[i]) === 1) {
      current.push(unique[i]);
    } else {
      spans.push(current);
      current = [unique[i]];
    }
  }
  spans.push(current);

  return spans.map((block) => {
    const startDate = block[0];
    const endDate = block[block.length - 1];
    const sourceKey = `import_al:${startDate}_${endDate}`;
    const hash = makeDeterministicIcsDocId(sourceKey).slice(4);
    return {
      startDate,
      endDate,
      dates: block,
      sourceKey,
      docId: `lvr_imp_${hash}`,
    };
  });
}

function isValidTimeZoneName(tz: string): boolean {
  if (!tz) return false;
  if (tz.toUpperCase() === 'UTC' || tz.toUpperCase() === 'GMT') return true;
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function resolveDraftUtcRange(draft: Pick<
  RosterDraftItem,
  'startDate' | 'startTime' | 'endDate' | 'endTime' | 'timeZone' | 'isOff' | 'isAnnualLeave'
>): { startUtcMs: number; endUtcMs: number; valid: boolean } {
  const dateRe = /^\d{4}-\d{2}-\d{2}$/;
  if (draft.isAnnualLeave) {
    return {
      startUtcMs: Number.NaN,
      endUtcMs: Number.NaN,
      valid: dateRe.test(draft.startDate),
    };
  }
  if (draft.isOff) {
    return { startUtcMs: Number.NaN, endUtcMs: Number.NaN, valid: true };
  }
  const timeRe = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (
    !dateRe.test(draft.startDate) ||
    !dateRe.test(draft.endDate) ||
    !timeRe.test(draft.startTime) ||
    !timeRe.test(draft.endTime)
  ) {
    return { startUtcMs: Number.NaN, endUtcMs: Number.NaN, valid: false };
  }
  const tz = isValidTimeZoneName(draft.timeZone) ? draft.timeZone : DEFAULT_TIME_ZONE;
  const startUtcMs = resolveWallClockToUtcMs(draft.startDate, draft.startTime, tz, true);
  const endUtcMs = resolveWallClockToUtcMs(draft.endDate, draft.endTime, tz, true);
  return {
    startUtcMs,
    endUtcMs,
    valid: !Number.isNaN(startUtcMs) && !Number.isNaN(endUtcMs) && endUtcMs > startUtcMs,
  };
}

function buildCodeLookup(rosterCodes: RosterCode[]): Map<string, RosterCode> {
  const map = new Map<string, RosterCode>();
  for (const rc of rosterCodes) {
    const key = normalizeRosterCode(rc.code);
    if (key) map.set(key, rc);
  }
  return map;
}

function normalizeClientHHMM(
  raw: string,
  allowMidnight24: boolean
): { hhmm: string; rolledNextDay: boolean } {
  const s = (raw || '').trim();
  if (!s) return { hhmm: '', rolledNextDay: false };
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(s);
  if (!m) return { hhmm: '', rolledNextDay: false };
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (allowMidnight24 && h === 24 && min === 0) {
    return { hhmm: '00:00', rolledNextDay: true };
  }
  if (h < 0 || h > 23 || min < 0 || min > 59) return { hhmm: '', rolledNextDay: false };
  return {
    hhmm: `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`,
    rolledNextDay: false,
  };
}

/**
 * Applies a single user-taught RosterCode definition onto a draft entry,
 * updating label, times, category, colour, annual leave, away/off flags,
 * and clearing unknown_code uncertainty.
 */
export function applyRosterCodeToDraft(
  draft: RosterDraftItem,
  rosterCode: RosterCode
): RosterDraftItem {
  if (rosterCode.isAnnualLeave) {
    const nextUncertainties = draft.uncertainties.filter((u) => u === 'date');
    return {
      ...draft,
      label: sanitizeSimpleLabel(rosterCode.label || 'Annual Leave') || 'Annual Leave',
      isOff: false,
      isAnnualLeave: true,
      isAwayFromHome: false,
      kind: 'shift',
      shiftCategory: 'off',
      startTime: '',
      endTime: '',
      endDate: draft.startDate || draft.endDate,
      color: rosterCode.color || 'emerald',
      uncertainties: nextUncertainties,
      uncertaintyNote: nextUncertainties.length === 0 ? '' : draft.uncertaintyNote,
      selected: /^\d{4}-\d{2}-\d{2}$/.test(draft.startDate),
    };
  }

  const nextIsOff = Boolean(rosterCode.isOff);
  const nextStartTime = nextIsOff ? '' : rosterCode.startTime || draft.startTime;
  const nextEndTime = nextIsOff ? '' : rosterCode.endTime || draft.endTime;
  let nextEndDate = draft.endDate || draft.startDate;
  if (!nextIsOff && draft.startDate && nextStartTime && nextEndTime) {
    if (!rosterCode.isAwayFromHome || nextEndDate < draft.startDate) {
      nextEndDate = nextEndTime <= nextStartTime ? addDays(draft.startDate, 1) : draft.startDate;
    }
  }

  const nextUncertainties = draft.uncertainties.filter((u) => {
    if (u === 'unknown_code') return false;
    if (u === 'time' && (nextIsOff || (nextStartTime && nextEndTime))) return false;
    return true;
  });

  const nextDraft: RosterDraftItem = {
    ...draft,
    label: sanitizeSimpleLabel(rosterCode.label),
    isOff: nextIsOff,
    isAnnualLeave: false,
    isAwayFromHome: Boolean(rosterCode.isAwayFromHome),
    kind: rosterCode.isAwayFromHome ? 'trip' : 'shift',
    shiftCategory: nextIsOff ? 'off' : rosterCode.shiftCategory,
    startTime: nextStartTime,
    endTime: nextEndTime,
    endDate: nextEndDate,
    color: rosterCode.color || draft.color || defaultColorForShift({
      shiftCategory: nextIsOff ? 'off' : rosterCode.shiftCategory,
      isAwayFromHome: Boolean(rosterCode.isAwayFromHome),
      label: rosterCode.label,
    }),
    uncertainties: nextUncertainties,
    uncertaintyNote: nextUncertainties.length === 0 ? '' : draft.uncertaintyNote,
    selected: nextIsOff ? false : draft.selected,
  };

  if (!nextIsOff && resolveDraftUtcRange(nextDraft).valid) {
    nextDraft.selected = true;
  }

  return nextDraft;
}

/**
 * Converts raw Gemini screenshot extractions into editable drafts,
 * recognises annual leave codes (AL + custom), applies learned roster codes & colours,
 * and runs deterministic uncertainty checks.
 */
export function buildDraftsFromScreenshot(params: {
  rawEntries: RawGeminiRosterEntry[];
  homeTimeZone: string;
  detectedTimeZoneHint?: string;
  rosterCodes: RosterCode[];
  existingPartnerShifts: PartnerShift[];
  leaveCodes?: string[];
  existingDayOverrides?: DayOverride[];
  existingLeaveRequests?: LeaveRequest[];
}): RosterDraftItem[] {
  const homeTz = params.homeTimeZone || DEFAULT_TIME_ZONE;
  const codeLookup = buildCodeLookup(params.rosterCodes);
  const effectiveLeaveCodes = params.leaveCodes?.length
    ? Array.from(new Set([...DEFAULT_LEAVE_CODES, ...params.leaveCodes.map(normalizeRosterCode).filter(Boolean)]))
    : getEffectiveLeaveCodes(null, params.rosterCodes);

  const hintTz =
    params.detectedTimeZoneHint && isValidTimeZoneName(params.detectedTimeZoneHint)
      ? params.detectedTimeZoneHint.toUpperCase() === 'GMT'
        ? 'UTC'
        : params.detectedTimeZoneHint
      : '';

  const slotCountByDate = new Map<string, number>();
  const initialDrafts: RosterDraftItem[] = [];

  params.rawEntries.forEach((raw, idx) => {
    const rawCode = normalizeRosterCode(raw.rawCode || '');
    const dateKey = /^\d{4}-\d{2}-\d{2}$/.test(raw.startDate) ? raw.startDate : '';
    const candidateCode =
      rawCode || (raw.label && raw.label.trim().length <= 8 ? normalizeRosterCode(raw.label) : '');
    const learned = candidateCode ? codeLookup.get(candidateCode) : undefined;

    const isLeave = isAnnualLeaveMatch({
      rawCode,
      label: raw.label || rawCode,
      leaveCodes: effectiveLeaveCodes,
      learnedCode: learned,
    });

    if (isLeave) {
      const endKey = /^\d{4}-\d{2}-\d{2}$/.test(raw.endDate) && raw.endDate >= dateKey
        ? raw.endDate
        : dateKey;
      const spanDays =
        dateKey && endKey ? Math.min(31, Math.max(1, diffDays(dateKey, endKey) + 1)) : 1;

      for (let dOffset = 0; dOffset < spanDays; dOffset++) {
        const leaveDate = dateKey ? addDays(dateKey, dOffset) : '';
        const uncertainties: RosterUncertaintyFlag[] = leaveDate ? [] : ['date'];
        const externalUid = leaveDate ? `al:${leaveDate}` : `al:unknown:${idx}`;
        const docId = `al_${makeDeterministicIcsDocId(externalUid).slice(4)}`;
        const rememberedLeaveColor = findRememberedShiftColor(
          {
            rawCode: rawCode || 'AL',
            label: learned?.label || 'Annual Leave',
            startTime: '',
            endTime: '',
            shiftCategory: 'off',
            isAwayFromHome: false,
            isAnnualLeave: true,
          },
          params.rosterCodes
        );
        const validImageColor =
          raw.detectedColor &&
          (['sky', 'indigo', 'emerald', 'amber', 'rose', 'violet', 'teal', 'slate'] as const).includes(
            raw.detectedColor
          )
            ? raw.detectedColor
            : undefined;
        const leaveColor = rememberedLeaveColor || validImageColor || 'emerald';
        const leaveColorSource: DraftColorSource = rememberedLeaveColor
          ? 'learned'
          : validImageColor
            ? 'image'
            : 'default';

        initialDrafts.push({
          draftId: `draft_al_${idx}_${dOffset}_${externalUid}`,
          source: 'screenshot',
          rawCode: rawCode || 'AL',
          label: sanitizeSimpleLabel(learned?.label || 'Annual Leave') || 'Annual Leave',
          startDate: leaveDate,
          startTime: '',
          endDate: leaveDate,
          endTime: '',
          timeZone: homeTz,
          kind: 'shift',
          shiftCategory: 'off',
          isOff: false,
          isAnnualLeave: true,
          isAwayFromHome: false,
          color: leaveColor,
          suggestedImageColor: validImageColor,
          colorSource: leaveColorSource,
          uncertainties,
          uncertaintyNote: leaveDate ? '' : raw.uncertaintyNote || 'Check leave date.',
          matchStatus: 'new',
          externalUid,
          docId,
          selected: Boolean(leaveDate),
        });
      }
      return;
    }

    const slot = dateKey ? slotCountByDate.get(dateKey) ?? 0 : idx;
    if (dateKey) slotCountByDate.set(dateKey, slot + 1);

    const entryTzRaw = raw.detectedTimeZone?.trim() || '';
    const resolvedTz = isValidTimeZoneName(entryTzRaw)
      ? entryTzRaw.toUpperCase() === 'GMT'
        ? 'UTC'
        : entryTzRaw
      : hintTz || homeTz;

    const isOff = Boolean(raw.isOff) || raw.shiftCategory === 'off';
    const normStart = isOff ? { hhmm: '', rolledNextDay: false } : normalizeClientHHMM(raw.startTime, false);
    const normEnd = isOff ? { hhmm: '', rolledNextDay: false } : normalizeClientHHMM(raw.endTime, true);
    let endDateKey = /^\d{4}-\d{2}-\d{2}$/.test(raw.endDate) ? raw.endDate : dateKey;

    if (!isOff && dateKey && normStart.hhmm && normEnd.hhmm) {
      if (
        !endDateKey ||
        endDateKey < dateKey ||
        (endDateKey === dateKey && (normEnd.rolledNextDay || normEnd.hhmm <= normStart.hhmm))
      ) {
        endDateKey = addDays(dateKey, 1);
      }
    }

    const uncertainties = new Set<RosterUncertaintyFlag>(raw.uncertainties || []);
    if (!dateKey || !/^\d{4}-\d{2}-\d{2}$/.test(endDateKey || dateKey)) {
      uncertainties.add('date');
    }
    if (!entryTzRaw && !hintTz && !isOff) {
      uncertainties.add('timezone');
    }
    if (!isOff && (!normStart.hhmm || !normEnd.hhmm)) {
      uncertainties.add('time');
    }

    const externalUid = dateKey
      ? `ss:${dateKey}:${slot}`
      : `ss:unknown:${idx}:${rawCode || 'duty'}`;
    const docId = `ss_${makeDeterministicIcsDocId(externalUid).slice(4)}`;

    let draft: RosterDraftItem = {
      draftId: `draft_ss_${idx}_${externalUid}`,
      source: 'screenshot',
      rawCode,
      label: sanitizeSimpleLabel(raw.label || rawCode || 'Duty'),
      startDate: dateKey,
      startTime: normStart.hhmm,
      endDate: endDateKey,
      endTime: normEnd.hhmm,
      timeZone: resolvedTz,
      kind: raw.kind === 'trip' || raw.isAwayFromHome ? 'trip' : 'shift',
      shiftCategory: isOff ? 'off' : raw.shiftCategory,
      isOff,
      isAnnualLeave: false,
      isAwayFromHome: Boolean(raw.isAwayFromHome) || raw.kind === 'trip',
      uncertainties: Array.from(uncertainties),
      uncertaintyNote: raw.uncertaintyNote || '',
      matchStatus: 'new',
      externalUid,
      docId,
      selected: !isOff,
    };

    const validImageColor =
      raw.detectedColor &&
      (['sky', 'indigo', 'emerald', 'amber', 'rose', 'violet', 'teal', 'slate'] as const).includes(
        raw.detectedColor
      )
        ? raw.detectedColor
        : undefined;

    if (learned) {
      draft = applyRosterCodeToDraft(draft, learned);
      if (learned.color) {
        draft.colorSource = 'learned';
      }
    } else if (rawCode && !draft.isOff && (!draft.startTime || !draft.endTime)) {
      if (!draft.uncertainties.includes('unknown_code')) {
        draft.uncertainties.push('unknown_code');
      }
    }

    if (validImageColor) {
      draft.suggestedImageColor = validImageColor;
    }

    if (!draft.color || !draft.colorSource) {
      const remembered = findRememberedShiftColor(draft, params.rosterCodes);
      if (remembered) {
        draft.color = remembered;
        draft.colorSource = 'learned';
      } else if (validImageColor) {
        draft.color = validImageColor;
        draft.colorSource = 'image';
      } else {
        draft.color = draft.color || defaultColorForShift(draft);
        draft.colorSource = 'default';
      }
    }

    // Do not auto-select incomplete rows (missing date/time) so valid shifts can still be saved immediately.
    if (!draft.isOff && !resolveDraftUtcRange(draft).valid) {
      draft = { ...draft, selected: false };
    }

    initialDrafts.push(draft);
  });

  return recomputeDraftMatches(
    initialDrafts,
    params.existingPartnerShifts,
    homeTz,
    true,
    params.existingDayOverrides,
    params.existingLeaveRequests
  );
}

/**
 * Converts parsed `.ics` entries into unified editable drafts with annual leave detection,
 * remembered colours, timezone & unknown-code flagging.
 */
export function buildDraftsFromIcs(params: {
  entries: ParsedIcsEntry[];
  homeTimeZone: string;
  rosterCodes: RosterCode[];
  existingPartnerShifts: PartnerShift[];
  leaveCodes?: string[];
  existingDayOverrides?: DayOverride[];
  existingLeaveRequests?: LeaveRequest[];
}): RosterDraftItem[] {
  const homeTz = params.homeTimeZone || DEFAULT_TIME_ZONE;
  const codeLookup = buildCodeLookup(params.rosterCodes);
  const effectiveLeaveCodes = params.leaveCodes?.length
    ? Array.from(new Set([...DEFAULT_LEAVE_CODES, ...params.leaveCodes.map(normalizeRosterCode).filter(Boolean)]))
    : getEffectiveLeaveCodes(null, params.rosterCodes);

  const initialDrafts: RosterDraftItem[] = [];

  params.entries.forEach((entry, idx) => {
    const startDate = getIsoDateInTimeZone(entry.startUtcMs, homeTz);
    const endDate = getIsoDateInTimeZone(Math.max(entry.startUtcMs, entry.endUtcMs - 60_000), homeTz);
    const startTime = formatUtcInHomeTimeHHMM(entry.startUtcMs, homeTz);
    const endTime = formatUtcInHomeTimeHHMM(entry.endUtcMs, homeTz);
    const normalizedTitle = normalizeRosterCode(entry.title);
    const learned = normalizedTitle ? codeLookup.get(normalizedTitle) : undefined;

    const isLeave = isAnnualLeaveMatch({
      rawCode: normalizedTitle.length <= 8 ? normalizedTitle : '',
      label: entry.title,
      leaveCodes: effectiveLeaveCodes,
      learnedCode: learned,
    });

    if (isLeave) {
      const spanDays = Math.min(31, Math.max(1, diffDays(startDate, endDate) + 1));
      const leaveColor = resolveRememberedShiftColor(
        {
          rawCode: normalizedTitle.length <= 8 ? normalizedTitle : 'AL',
          label: learned?.label || 'Annual Leave',
          startTime: '',
          endTime: '',
          shiftCategory: 'off',
          isAwayFromHome: false,
          isAnnualLeave: true,
        },
        params.rosterCodes
      );
      for (let dOffset = 0; dOffset < spanDays; dOffset++) {
        const leaveDate = addDays(startDate, dOffset);
        const externalUid = `al:${leaveDate}`;
        const docId = `al_${makeDeterministicIcsDocId(externalUid).slice(4)}`;
        initialDrafts.push({
          draftId: `draft_ics_al_${idx}_${dOffset}_${leaveDate}`,
          source: 'ics',
          rawCode: normalizedTitle.length <= 8 ? normalizedTitle : 'AL',
          label: sanitizeSimpleLabel(learned?.label || 'Annual Leave') || 'Annual Leave',
          startDate: leaveDate,
          startTime: '',
          endDate: leaveDate,
          endTime: '',
          timeZone: homeTz,
          kind: 'shift',
          shiftCategory: 'off',
          isOff: false,
          isAnnualLeave: true,
          isAwayFromHome: false,
          color: leaveColor,
          uncertainties: [],
          uncertaintyNote: '',
          matchStatus: 'new',
          externalUid,
          docId,
          selected: true,
        });
      }
      return;
    }

    const isOff = entry.shiftCategory === 'off';
    const uncertainties: RosterUncertaintyFlag[] = [];
    const notes: string[] = [];

    if (entry.isFloatingTime) {
      uncertainties.push('timezone');
      notes.push('No time zone in file; assumed home time.');
    }

    const looksLikeShortCode =
      /^[A-Z0-9]{1,6}$/.test(entry.title.trim()) &&
      !/^(OFF|DAY|REST|WORK|DUTY|TRIP|LATE|EARLY|NIGHT)$/i.test(entry.title.trim());

    let draft: RosterDraftItem = {
      draftId: `draft_ics_${idx}_${entry.docId}`,
      source: 'ics',
      rawCode: looksLikeShortCode ? normalizedTitle : '',
      label: sanitizeSimpleLabel(entry.title),
      startDate,
      startTime: isOff ? '' : startTime,
      endDate: getIsoDateInTimeZone(entry.endUtcMs, homeTz),
      endTime: isOff ? '' : endTime,
      timeZone: homeTz,
      kind: entry.kind,
      shiftCategory: entry.shiftCategory,
      isOff,
      isAnnualLeave: false,
      isAwayFromHome: entry.isAwayFromHome,
      uncertainties,
      uncertaintyNote: notes.join(' '),
      matchStatus: 'new',
      externalUid: entry.externalUid,
      docId: entry.docId,
      selected: !isOff,
    };

    if (learned) {
      draft = {
        ...draft,
        label: sanitizeSimpleLabel(learned.label),
        isOff: learned.isOff,
        isAwayFromHome: learned.isAwayFromHome || draft.isAwayFromHome,
        kind: learned.isAwayFromHome || draft.isAwayFromHome ? 'trip' : 'shift',
        shiftCategory: learned.isOff ? 'off' : learned.shiftCategory,
        color: learned.color,
        colorSource: learned.color ? 'learned' : undefined,
      };
    } else if (looksLikeShortCode && !isOff) {
      draft.uncertainties.push('unknown_code');
      draft.uncertaintyNote =
        (draft.uncertaintyNote ? `${draft.uncertaintyNote} ` : '') +
        `Code "${normalizedTitle}" isn't taught yet.`;
    }

    if (!draft.color) {
      const remembered = findRememberedShiftColor(draft, params.rosterCodes);
      if (remembered) {
        draft.color = remembered;
        draft.colorSource = 'learned';
      } else {
        draft.color = defaultColorForShift(draft);
        draft.colorSource = 'default';
      }
    }
    initialDrafts.push(draft);
  });

  return recomputeDraftMatches(
    initialDrafts,
    params.existingPartnerShifts,
    homeTz,
    true,
    params.existingDayOverrides,
    params.existingLeaveRequests
  );
}

function buildExistingLeaveDateSet(
  existingDayOverrides?: DayOverride[],
  existingLeaveRequests?: LeaveRequest[]
): Map<string, string> {
  const map = new Map<string, string>();
  for (const ov of existingDayOverrides ?? []) {
    if (ov.overrideType === 'annual_leave') {
      const statusLabel = ov.leaveStatus === 'requested' ? 'Requested leave' : 'Annual leave';
      map.set(ov.date, statusLabel);
    }
  }
  for (const req of existingLeaveRequests ?? []) {
    if (req.status === 'declined') continue;
    const statusLabel = req.status === 'approved' ? 'Approved leave' : 'Requested leave';
    if (req.dates && req.dates.length > 0) {
      for (const d of req.dates) {
        if (!map.has(d)) map.set(d, statusLabel);
      }
    } else if (req.startDate && req.endDate) {
      const span = Math.min(60, Math.max(1, diffDays(req.startDate, req.endDate) + 1));
      for (let i = 0; i < span; i++) {
        const d = addDays(req.startDate, i);
        if (!map.has(d)) map.set(d, statusLabel);
      }
    }
  }
  return map;
}

/**
 * Matches draft entries against existing `partnerShifts` (and existing annual leave
 * `dayOverrides` / `leaveRequests`) so re-importing updates existing entries in place
 * and NEVER duplicates or double-counts shifts or annual leave.
 */
export function recomputeDraftMatches(
  drafts: RosterDraftItem[],
  existingPartnerShifts: PartnerShift[],
  homeTimeZone: string,
  resetSelectionForUnchanged = false,
  existingDayOverrides?: DayOverride[],
  existingLeaveRequests?: LeaveRequest[]
): RosterDraftItem[] {
  const homeTz = homeTimeZone || DEFAULT_TIME_ZONE;
  const claimedExistingIds = new Set<string>();
  const claimedLeaveDates = new Set<string>();
  const existingLeaveMap = buildExistingLeaveDateSet(existingDayOverrides, existingLeaveRequests);

  const existingParsed = existingPartnerShifts.map((s) => {
    const startMs = parseUtcOrLocalTimestamp(s.startAt, homeTz);
    const endMs = parseUtcOrLocalTimestamp(s.endAt, homeTz);
    const homeDate = !Number.isNaN(startMs) ? getIsoDateInTimeZone(startMs, homeTz) : '';
    return { shift: s, startMs, endMs, homeDate };
  });

  return drafts.map((draft) => {
    // Annual leave matching: deduplicate by date against existing dayOverrides & leaveRequests AND within the batch
    if (draft.isAnnualLeave) {
      if (!draft.startDate) {
        return {
          ...draft,
          matchStatus: 'new',
          matchedShiftId: undefined,
          matchedExistingSummary: undefined,
        };
      }
      if (claimedLeaveDates.has(draft.startDate)) {
        return {
          ...draft,
          matchStatus: 'unchanged',
          matchedShiftId: draft.startDate,
          matchedExistingSummary: 'Duplicate in upload',
          selected: false,
        };
      }
      claimedLeaveDates.add(draft.startDate);
      const existingLeaveLabel = existingLeaveMap.get(draft.startDate);
      if (existingLeaveLabel) {
        return {
          ...draft,
          matchStatus: 'unchanged',
          matchedShiftId: draft.startDate,
          matchedExistingSummary: existingLeaveLabel,
          selected: resetSelectionForUnchanged ? false : draft.selected,
        };
      }
      return {
        ...draft,
        matchStatus: 'new',
        matchedShiftId: undefined,
        matchedExistingSummary: undefined,
      };
    }

    const range = resolveDraftUtcRange(draft);

    // 1. Exact docId or externalUid match
    let matched = existingParsed.find(
      (ex) =>
        !claimedExistingIds.has(ex.shift.id) &&
        (ex.shift.id === draft.docId ||
          (draft.externalUid && ex.shift.externalUid === draft.externalUid))
    );

    // 2. Fallback match for screenshot / roster re-imports on the same home date
    if (!matched && draft.startDate && !draft.isOff) {
      matched = existingParsed.find((ex) => {
        if (claimedExistingIds.has(ex.shift.id)) return false;
        if (ex.homeDate !== draft.startDate) return false;
        if (ex.shift.source === draft.source) return true;
        if (range.valid && !Number.isNaN(ex.startMs) && !Number.isNaN(ex.endMs)) {
          const overlapMs = Math.min(range.endUtcMs, ex.endMs) - Math.max(range.startUtcMs, ex.startMs);
          if (overlapMs >= 30 * 60_000) return true;
        }
        return false;
      });
    }

    if (!matched) {
      return {
        ...draft,
        matchStatus: 'new',
        matchedShiftId: undefined,
        matchedExistingSummary: undefined,
      };
    }

    claimedExistingIds.add(matched.shift.id);
    const ex = matched.shift;
    const cleanTitle = sanitizeSimpleLabel(draft.label);

    const colorChanged = Boolean(ex.color && draft.color && ex.color !== draft.color);
    const isIdentical =
      !draft.isOff &&
      range.valid &&
      ex.title === cleanTitle &&
      matched.startMs === range.startUtcMs &&
      matched.endMs === range.endUtcMs &&
      ex.kind === draft.kind &&
      ex.shiftCategory === draft.shiftCategory &&
      Boolean(ex.isAwayFromHome) === draft.isAwayFromHome &&
      !colorChanged;

    const existingSummary =
      !Number.isNaN(matched.startMs) && !Number.isNaN(matched.endMs)
        ? `${ex.title} (${formatUtcInHomeTimeHHMM(matched.startMs, homeTz)}–${formatUtcInHomeTimeHHMM(
            matched.endMs,
            homeTz
          )})`
        : ex.title;

    return {
      ...draft,
      docId: ex.id,
      matchStatus: isIdentical ? 'unchanged' : 'updated',
      matchedShiftId: ex.id,
      matchedExistingSummary: existingSummary,
      selected: resetSelectionForUnchanged
        ? isIdentical || draft.isOff
          ? false
          : draft.selected
        : draft.selected,
    };
  });
}
