import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Bell,
  CalendarPlus,
  Check,
  ChevronRight,
  Circle,
  CheckCircle2,
  Eye,
  EyeOff,
  GripVertical,
  Heart,
  Plane,
  Plus,
  Repeat,
  RotateCcw,
  ShoppingCart,
  SlidersHorizontal,
  Sun,
  Upload,
  WifiOff,
} from 'lucide-react';
import type {
  DayOverride,
  HomeTileConfig,
  HomeTileId,
  HomeTileSize,
  LeaveAllowanceConfig,
  LeaveRequest,
  LifeTask,
  ManualShift,
  NavSection,
  OvertimeLog,
  PartnerAvailability,
  PartnerShift,
  Partnership,
  PrivateEvent,
  PrivateShoppingItem,
  RosterCode,
  RotaConfig,
  RotaPattern,
  SevenDayViewStyle,
  SharedEvent,
  SharedTrip,
  ShiftType,
  ShoppingItem,
  Trip,
} from '../types';
import {
  computeDashboardSummary,
  formatCountdownParts,
  formatMinutesAsHours,
} from '../utils/rotaEngine';
import { buildSevenDayTimeline } from '../utils/timelineMath';
import {
  buildCombinedCalendarDays,
  computeTogetherInsights,
  extractAvailabilityBuffers,
  formatUtcInHomeDateTime,
  parseUtcOrLocalTimestamp,
} from '../utils/togetherEngine';
import {
  computeHoursSummaryForRange,
  computeLeaveBalanceSummary,
  getMonthRange,
} from '../utils/workAnalytics';
import {
  computeTripCountdown,
  formatTripCountdownLabel,
  parseChecklistItem,
} from '../utils/timeOffEngine';
import { getShiftColorStyle, resolveUnifiedShiftColor } from '../utils/shiftColors';
import {
  getDefaultHomeLayout,
  HOME_TILE_META_MAP,
  nudgeVisibleTile,
  reorderHomeTiles,
  setHomeTileSize,
  setHomeTileVisible,
} from '../utils/homeLayout';
import {
  toggleEventCompleted,
  togglePrivateShoppingItem,
  toggleShoppingItemChecked,
} from '../services/firestoreService';
import { SevenDayTimeline } from './SevenDayTimeline';
import { SharedBadge } from './SharedBadge';

interface Props {
  uid: string;
  displayName: string;
  myAvailability: PartnerAvailability | null;
  shiftTypes: ShiftType[];
  rotaConfig: RotaConfig | null;
  rotaPatterns: RotaPattern[];
  dayOverrides: DayOverride[];
  manualShifts: ManualShift[];
  myPartnerShifts: PartnerShift[];
  rosterCodes?: RosterCode[];
  overtimeLogs?: OvertimeLog[];
  privateEvents?: PrivateEvent[];
  sharedEvents?: SharedEvent[];
  partnerSharedEvents?: SharedEvent[];
  leaveAllowance: LeaveAllowanceConfig | null;
  leaveRequests: LeaveRequest[];
  trips: Trip[];
  sharedTrips: SharedTrip[];
  shoppingItems?: ShoppingItem[];
  privateShoppingItems?: PrivateShoppingItem[];
  partnership: Partnership | null;
  partnerDisplayName: string | null;
  partnerAvailability: PartnerAvailability | null;
  partnerShiftTypes: ShiftType[];
  partnerRotaConfig: RotaConfig | null;
  partnerRotaPatterns: RotaPattern[];
  partnerManualShifts: ManualShift[];
  partnerShifts: PartnerShift[];
  sevenDayViewStyle: SevenDayViewStyle;
  homeLayout: HomeTileConfig[];
  onChangeSevenDayViewStyle: (style: SevenDayViewStyle) => void;
  onSaveHomeLayout: (tiles: HomeTileConfig[]) => Promise<void> | void;
  isOnline: boolean;
  offlineSavedAt: string | null;
  onNavigate: (section: NavSection, subTab?: string) => void;
  onInspectDate: (dateIso: string) => void;
  onOpenQuickAdd: (initialDate?: string) => void;
  onOpenPatternBuilder: () => void;
  onOpenRosterImport: (tab?: 'screenshot' | 'ics' | 'codes') => void;
}

function formatShortDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(dt);
}

interface ActiveDragState {
  tileId: HomeTileId;
  fromHidden: boolean;
  pointerX: number;
  pointerY: number;
  overTileId: HomeTileId | null;
  overHideZone: boolean;
  overShowZone: boolean;
}

export const DashboardView: React.FC<Props> = ({
  uid,
  displayName,
  myAvailability,
  shiftTypes,
  rotaConfig,
  rotaPatterns,
  dayOverrides,
  manualShifts,
  myPartnerShifts,
  rosterCodes = [],
  overtimeLogs = [],
  privateEvents = [],
  sharedEvents = [],
  partnerSharedEvents = [],
  leaveAllowance,
  leaveRequests,
  trips,
  sharedTrips,
  shoppingItems = [],
  privateShoppingItems = [],
  partnership,
  partnerDisplayName,
  partnerAvailability,
  partnerShiftTypes,
  partnerRotaConfig,
  partnerRotaPatterns,
  partnerManualShifts,
  partnerShifts,
  sevenDayViewStyle,
  homeLayout,
  onChangeSevenDayViewStyle,
  onSaveHomeLayout,
  isOnline,
  offlineSavedAt,
  onNavigate,
  onInspectDate,
  onOpenQuickAdd,
  onOpenPatternBuilder,
  onOpenRosterImport,
}) => {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [onboardingChoice, setOnboardingChoice] = useState<'pattern' | 'vary' | null>(null);

  // Customise Home screen state (draft kept in React state — never writes to Firestore during drag)
  const [editingLayout, setEditingLayout] = useState(false);
  const [draftLayout, setDraftLayout] = useState<HomeTileConfig[]>(homeLayout);
  const [savingLayout, setSavingLayout] = useState(false);
  const [dragState, setDragState] = useState<ActiveDragState | null>(null);
  const dragStateRef = useRef<ActiveDragState | null>(null);

  useEffect(() => {
    if (!editingLayout) {
      setDraftLayout(homeLayout);
    }
  }, [homeLayout, editingLayout]);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const activeLayout = editingLayout ? draftLayout : homeLayout;

  const myEvents = useMemo(
    () => [...privateEvents, ...sharedEvents],
    [privateEvents, sharedEvents]
  );

  const summary = useMemo(
    () =>
      computeDashboardSummary(
        nowMs,
        rotaConfig,
        shiftTypes,
        dayOverrides,
        manualShifts,
        rotaPatterns,
        myAvailability?.homeTimeZone
      ),
    [nowMs, rotaConfig, shiftTypes, dayOverrides, manualShifts, rotaPatterns, myAvailability?.homeTimeZone]
  );

  const partnerFirstName = useMemo(
    () => (partnerDisplayName ? partnerDisplayName.trim().split(/\s+/)[0] : null),
    [partnerDisplayName]
  );

  const partnerHasSchedule = Boolean(
    (((partnerRotaConfig && partnerRotaConfig.cycleDays.length > 0) ||
      partnerRotaPatterns.length > 0) &&
      partnerShiftTypes.length > 0) ||
      partnerManualShifts.length > 0 ||
      partnerShifts.length > 0
  );

  const myBuffers = useMemo(() => extractAvailabilityBuffers(myAvailability), [myAvailability]);
  const partnerBuffers = useMemo(
    () => extractAvailabilityBuffers(partnerAvailability),
    [partnerAvailability]
  );
  const homeTz = myAvailability?.homeTimeZone || summary.timeZone;

  const nextTogether = useMemo(() => {
    if (!partnership || !partnerHasSchedule) return null;
    const insights = computeTogetherInsights({
      nowMs,
      homeTimeZone: homeTz,
      mySchedule: {
        rotaConfig,
        rotaPatterns,
        shiftTypes,
        rosterCodes,
        dayOverrides,
        manualShifts,
        partnerShifts: myPartnerShifts,
        overtimeLogs,
        events: myEvents,
        buffers: myBuffers,
        homeTimeZone: homeTz,
      },
      partnerSchedule: {
        rotaConfig: partnerRotaConfig,
        rotaPatterns: partnerRotaPatterns,
        shiftTypes: partnerShiftTypes,
        manualShifts: partnerManualShifts,
        partnerShifts,
        events: partnerSharedEvents,
        buffers: partnerBuffers,
        homeTimeZone: partnerAvailability?.homeTimeZone || partnerRotaConfig?.timeZone || homeTz,
      },
    });
    return insights.nextTogetherWindow;
  }, [
    partnership,
    partnerHasSchedule,
    nowMs,
    homeTz,
    rotaConfig,
    rotaPatterns,
    shiftTypes,
    rosterCodes,
    dayOverrides,
    manualShifts,
    myPartnerShifts,
    overtimeLogs,
    myEvents,
    myBuffers,
    partnerRotaConfig,
    partnerRotaPatterns,
    partnerShiftTypes,
    partnerManualShifts,
    partnerShifts,
    partnerSharedEvents,
    partnerBuffers,
    partnerAvailability?.homeTimeZone,
  ]);

  const highlightShift = summary.activeShift ?? summary.nextShift;

  const timelineRows = useMemo(
    () =>
      buildSevenDayTimeline({
        nowMs,
        timeZone: homeTz,
        myRotaConfig: rotaConfig,
        myRotaPatterns: rotaPatterns,
        myShiftTypes: shiftTypes,
        myRosterCodes: rosterCodes,
        myDayOverrides: dayOverrides,
        myManualShifts: manualShifts,
        myPartnerShifts,
        myOvertimeLogs: overtimeLogs,
        myEvents,
        myBuffers,
        highlightShift: highlightShift
          ? {
              date: highlightShift.date,
              startUtcMs: highlightShift.startUtcMs,
              endUtcMs: highlightShift.endUtcMs,
            }
          : null,
        hasPartner: Boolean(partnership),
        partnerTimeZone: partnerAvailability?.homeTimeZone,
        partnerRotaConfig,
        partnerRotaPatterns,
        partnerShiftTypes,
        partnerManualShifts,
        partnerShifts,
        partnerEvents: partnerSharedEvents,
        partnerBuffers,
      }),
    [
      nowMs,
      homeTz,
      rotaConfig,
      rotaPatterns,
      shiftTypes,
      rosterCodes,
      dayOverrides,
      manualShifts,
      myPartnerShifts,
      overtimeLogs,
      myEvents,
      myBuffers,
      highlightShift,
      partnership,
      partnerAvailability?.homeTimeZone,
      partnerRotaConfig,
      partnerRotaPatterns,
      partnerShiftTypes,
      partnerManualShifts,
      partnerShifts,
      partnerSharedEvents,
      partnerBuffers,
    ]
  );

  const leaveSummary = useMemo(
    () =>
      computeLeaveBalanceSummary({
        todayIso: summary.todayDate,
        allowanceConfig: leaveAllowance,
        dayOverrides,
        leaveRequests,
        rotaConfig,
        rotaPatterns,
        shiftTypes,
      }),
    [summary.todayDate, leaveAllowance, leaveRequests, dayOverrides, rotaConfig, rotaPatterns, shiftTypes]
  );

  const nextTrip = useMemo(() => {
    const combined: Array<{
      id: string;
      title: string;
      destination: string;
      startDate: string;
      endDate: string;
      checklist: string[];
      isShared: boolean;
      doneCount: number;
      totalCount: number;
    }> = [];

    for (const t of trips) {
      if (t.endDate < summary.todayDate) continue;
      combined.push({
        id: t.id,
        title: t.title,
        destination: t.destination,
        startDate: t.startDate,
        endDate: t.endDate,
        checklist: t.checklist,
        isShared: false,
        doneCount: t.checklist.filter((c) => parseChecklistItem(c).done).length,
        totalCount: t.checklist.length,
      });
    }
    for (const st of sharedTrips) {
      if (st.endDate < summary.todayDate) continue;
      combined.push({
        id: st.id,
        title: st.title,
        destination: st.destination,
        startDate: st.startDate,
        endDate: st.endDate,
        checklist: st.checklist,
        isShared: true,
        doneCount: st.checklist.filter((c) => parseChecklistItem(c).done).length,
        totalCount: st.checklist.length,
      });
    }
    combined.sort((a, b) => a.startDate.localeCompare(b.startDate));
    return combined[0] ?? null;
  }, [trips, sharedTrips, summary.todayDate]);

  // Upcoming reminders (private + shared, sorted by startAt)
  const upcomingReminders = useMemo(() => {
    const list: Array<{
      id: string;
      title: string;
      startAt: string;
      completed: boolean;
      isShared: boolean;
      linkedShiftLabel?: string;
    }> = [];
    for (const ev of privateEvents) {
      if (ev.kind === 'reminder' && !ev.completed) {
        list.push({
          id: ev.id,
          title: ev.title,
          startAt: ev.startAt,
          completed: ev.completed,
          isShared: false,
          linkedShiftLabel: ev.linkedShiftLabel,
        });
      }
    }
    for (const ev of sharedEvents) {
      if (ev.kind === 'reminder' && !ev.completed) {
        list.push({
          id: ev.id,
          title: ev.title,
          startAt: ev.startAt,
          completed: ev.completed,
          isShared: true,
          linkedShiftLabel: ev.linkedShiftLabel,
        });
      }
    }
    list.sort((a, b) => a.startAt.localeCompare(b.startAt));
    return list;
  }, [privateEvents, sharedEvents]);

  // Active grocery items (shared when linked, private otherwise)
  const activeGroceries = useMemo(() => {
    if (partnership) {
      return {
        isShared: true,
        items: shoppingItems
          .filter((i) => !i.checked)
          .map((i) => ({
            id: i.id,
            name: i.name,
            quantity: i.quantity,
            checked: i.checked,
          })),
      };
    }
    return {
      isShared: false,
      items: privateShoppingItems
        .filter((i) => !i.checked)
        .map((i) => ({
          id: i.id,
          name: i.name,
          quantity: i.quantity,
          checked: i.checked,
        })),
    };
  }, [partnership, shoppingItems, privateShoppingItems]);

  // Monthly summary replacing the old Insights page: hours worked, overtime, days off, and time together
  const monthSummary = useMemo(() => {
    const [y, m] = summary.todayDate.split('-').map(Number);
    const bounds = getMonthRange(y, m);
    const hours = computeHoursSummaryForRange({
      startDate: bounds.startDate,
      endDate: bounds.endDate,
      periodMode: 'month',
      rotaConfig,
      rotaPatterns,
      shiftTypes,
      dayOverrides,
      manualShifts,
      partnerShifts: myPartnerShifts,
      overtimeLogs,
      timeZone: homeTz,
    });

    let togetherMinutes: number | null = null;
    if (partnership) {
      const combinedDays = buildCombinedCalendarDays({
        startDateIso: bounds.startDate,
        dayCount: bounds.dayCount,
        todayIso: summary.todayDate,
        homeTimeZone: homeTz,
        mySchedule: {
          rotaConfig,
          rotaPatterns,
          shiftTypes,
          rosterCodes,
          dayOverrides,
          manualShifts,
          partnerShifts: myPartnerShifts,
          overtimeLogs,
          events: myEvents,
          buffers: myBuffers,
          homeTimeZone: homeTz,
        },
        partnerSchedule: {
          rotaConfig: partnerRotaConfig,
          rotaPatterns: partnerRotaPatterns,
          shiftTypes: partnerShiftTypes,
          manualShifts: partnerManualShifts,
          partnerShifts,
          events: partnerSharedEvents,
          buffers: partnerBuffers,
          homeTimeZone: partnerAvailability?.homeTimeZone || partnerRotaConfig?.timeZone || homeTz,
        },
        mergedSharedEvents: [
          ...sharedEvents.map((e) => ({ ...e, ownerLabel: 'You' })),
          ...partnerSharedEvents.map((e) => ({
            ...e,
            ownerLabel: partnerFirstName || 'Partner',
          })),
        ],
      });
      togetherMinutes = combinedDays.reduce(
        (sum, day) => sum + day.togetherBands.reduce((s, b) => s + b.durationMinutes, 0),
        0
      );
    }

    const fmtCompactH = (mins: number) => {
      if (mins <= 0) return '0h';
      const hrs = Math.round((mins / 60) * 10) / 10;
      return Number.isInteger(hrs) ? `${hrs}h` : `${hrs.toFixed(1)}h`;
    };

    return {
      monthLabel: bounds.label.split(' ')[0] || 'This month',
      hoursWorkedLabel: fmtCompactH(hours.totalWorkedMinutes),
      overtimeLabel: fmtCompactH(hours.totalOvertimeMinutes),
      daysOffCount: hours.offDays + hours.annualLeaveDays,
      togetherLabel: togetherMinutes !== null ? fmtCompactH(togetherMinutes) : '—',
    };
  }, [
    summary.todayDate,
    rotaConfig,
    rotaPatterns,
    shiftTypes,
    dayOverrides,
    manualShifts,
    myPartnerShifts,
    overtimeLogs,
    homeTz,
    partnership,
    myAvailability,
    partnerAvailability,
    privateEvents,
    partnerRotaConfig,
    partnerRotaPatterns,
    partnerShiftTypes,
    partnerManualShifts,
    partnerShifts,
    sharedEvents,
    partnerSharedEvents,
    partnerFirstName,
  ]);

  const hasAnySchedule =
    summary.hasAnySchedule || rotaPatterns.length > 0 || myPartnerShifts.length > 0;

  const nextCrewDuty = useMemo(() => {
    const upcoming = myPartnerShifts
      .filter((s) => s.shiftCategory !== 'off')
      .map((s) => ({
        shift: s,
        startMs: parseUtcOrLocalTimestamp(s.startAt, homeTz),
        endMs: parseUtcOrLocalTimestamp(s.endAt, homeTz),
      }))
      .filter((x) => !Number.isNaN(x.startMs) && !Number.isNaN(x.endMs) && x.endMs > nowMs)
      .sort((a, b) => a.startMs - b.startMs);

    const active = upcoming.find((x) => x.startMs <= nowMs && x.endMs > nowMs) ?? null;
    const next = upcoming.find((x) => x.startMs > nowMs) ?? null;
    return { active, next };
  }, [myPartnerShifts, homeTz, nowMs]);

  const activeRemaining =
    summary.activeShiftRemainingMs !== null
      ? formatCountdownParts(summary.activeShiftRemainingMs)
      : nextCrewDuty.active
        ? formatCountdownParts(nextCrewDuty.active.endMs - nowMs)
        : null;
  const nextShiftCountdown =
    summary.nextShiftStartsInMs !== null
      ? formatCountdownParts(summary.nextShiftStartsInMs)
      : nextCrewDuty.next
        ? formatCountdownParts(nextCrewDuty.next.startMs - nowMs)
        : null;

  const todayTimelineRow = timelineRows[0] ?? null;

  const activeShiftStyle = useMemo(() => {
    if (!summary.activeShift) return null;
    const res = resolveUnifiedShiftColor({
      storedColor: summary.activeShift.color,
      code: summary.activeShift.code,
      label: summary.activeShift.label,
      shiftTypes,
      rosterCodes,
    });
    return getShiftColorStyle(res.color);
  }, [summary.activeShift, shiftTypes, rosterCodes]);

  const nextShiftStyle = useMemo(() => {
    if (summary.nextShift) {
      const res = resolveUnifiedShiftColor({
        storedColor: summary.nextShift.color,
        code: summary.nextShift.code,
        label: summary.nextShift.label,
        shiftTypes,
        rosterCodes,
      });
      return getShiftColorStyle(res.color);
    }
    if (nextCrewDuty.next) {
      const res = resolveUnifiedShiftColor({
        storedColor: nextCrewDuty.next.shift.color,
        code: nextCrewDuty.next.shift.code,
        title: nextCrewDuty.next.shift.title,
        shiftCategory: nextCrewDuty.next.shift.shiftCategory,
        isAwayFromHome: nextCrewDuty.next.shift.isAwayFromHome,
        shiftTypes,
        rosterCodes,
      });
      return getShiftColorStyle(res.color);
    }
    return getShiftColorStyle('amber');
  }, [summary.nextShift, nextCrewDuty.next, shiftTypes, rosterCodes]);

  const statusLabel =
    summary.currentStatus === 'on_shift' || nextCrewDuty.active
      ? nextCrewDuty.active?.shift.isAwayFromHome || nextCrewDuty.active?.shift.kind === 'trip'
        ? 'Away'
        : 'On shift'
      : summary.currentStatus === 'on_leave'
        ? summary.todayDay?.isSickness
          ? 'Sickness'
          : todayTimelineRow?.isPartlyUsed
            ? 'On leave · Partly used'
            : 'On leave'
        : todayTimelineRow?.isPartlyUsed
          ? 'Rest day · Partly used'
          : 'Off duty';

  const heroAuraClass = useMemo(() => {
    if (summary.currentStatus === 'on_shift' || nextCrewDuty.active) return 'hero-aurora-amber';
    if (
      summary.nextShift &&
      (summary.nextShift.crossesMidnight || /\bnight\b/i.test(summary.nextShift.label))
    ) {
      return 'hero-aurora-indigo';
    }
    if (summary.currentStatus === 'off' && nextTogether?.isNow) return 'hero-aurora-teal';
    return 'hero-aurora-amber';
  }, [summary.currentStatus, summary.nextShift, nextCrewDuty.active, nextTogether?.isNow]);

  // =========================================================================
  // POINTER-EVENT DRAG ENGINE (iPhone Safari touch-safe + desktop mouse)
  // =========================================================================
  const startTileDrag = (
    e: React.PointerEvent<HTMLButtonElement>,
    tileId: HomeTileId,
    fromHidden: boolean
  ) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture is unavailable
    }
    const initial: ActiveDragState = {
      tileId,
      fromHidden,
      pointerX: e.clientX,
      pointerY: e.clientY,
      overTileId: null,
      overHideZone: false,
      overShowZone: false,
    };
    dragStateRef.current = initial;
    setDragState(initial);
  };

  const moveTileDrag = (e: React.PointerEvent<HTMLButtonElement>) => {
    const current = dragStateRef.current;
    if (!current) return;
    e.preventDefault();

    const hits = document.elementsFromPoint(e.clientX, e.clientY);
    let overTileId: HomeTileId | null = null;
    let overHideZone = false;
    let overShowZone = false;

    for (const el of hits) {
      const htmlEl = el as HTMLElement;
      const dropZone = htmlEl.dataset?.dropZone;
      if (dropZone === 'hide') {
        overHideZone = true;
      } else if (dropZone === 'show') {
        overShowZone = true;
      }
      const tileAttr = htmlEl.dataset?.tileId as HomeTileId | undefined;
      if (tileAttr && tileAttr !== current.tileId && !overTileId) {
        overTileId = tileAttr;
      }
    }

    const updated: ActiveDragState = {
      ...current,
      pointerX: e.clientX,
      pointerY: e.clientY,
      overTileId,
      overHideZone,
      overShowZone,
    };
    dragStateRef.current = updated;
    setDragState(updated);
  };

  const endTileDrag = (e: React.PointerEvent<HTMLButtonElement>) => {
    const current = dragStateRef.current;
    if (!current) return;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }

    setDraftLayout((prev) => {
      if (!current.fromHidden && current.overHideZone) {
        // Prevent hiding the very last visible tile
        const visCount = prev.filter((t) => t.visible).length;
        if (visCount <= 1) return prev;
        return setHomeTileVisible(prev, current.tileId, false);
      }
      if (current.fromHidden && (current.overShowZone || current.overTileId)) {
        let next = setHomeTileVisible(prev, current.tileId, true);
        if (current.overTileId) {
          next = reorderHomeTiles(next, current.tileId, current.overTileId);
        }
        return next;
      }
      if (!current.fromHidden && current.overTileId) {
        return reorderHomeTiles(prev, current.tileId, current.overTileId);
      }
      return prev;
    });

    dragStateRef.current = null;
    setDragState(null);
  };

  const handleDoneEditing = async () => {
    setSavingLayout(true);
    try {
      await onSaveHomeLayout(draftLayout);
      setEditingLayout(false);
    } finally {
      setSavingLayout(false);
    }
  };

  const handleResetLayout = () => {
    setDraftLayout(getDefaultHomeLayout());
  };

  const visibleTiles = useMemo(
    () =>
      activeLayout.filter((t) => {
        if (!t.visible) return false;
        // Keep Home uncluttered if partner isn't linked yet (still visible in Customise mode!)
        if (!editingLayout && t.id === 'next_together' && !partnership) return false;
        return true;
      }),
    [activeLayout, editingLayout, partnership]
  );

  const hiddenTiles = useMemo(
    () => activeLayout.filter((t) => !t.visible),
    [activeLayout]
  );

  // =========================================================================
  // TILE RENDERERS (S / M / L)
  // =========================================================================
  const renderTileContent = (tile: HomeTileConfig) => {
    const { id, size } = tile;

    if (id === 'next_shift') {
      if (size === 's') {
        return (
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 flex items-center gap-2.5">
              <span
                className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                  summary.activeShift ? activeShiftStyle?.dot ?? 'bg-amber-500' : nextShiftStyle.dot
                }`}
              />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                  {summary.activeShift
                    ? `Now · ${summary.activeShift.label}`
                    : summary.nextShift
                      ? `${summary.nextShift.label} · ${formatShortDate(summary.nextShift.date)}`
                      : nextCrewDuty.next
                        ? nextCrewDuty.next.shift.title
                        : 'No upcoming shifts'}
                </p>
                {summary.nextShift && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {summary.nextShift.startTime}–{summary.nextShift.endTime}
                    {summary.nextShift.crossesMidnight ? ' (+1d)' : ''}
                  </p>
                )}
              </div>
            </div>
            {(activeRemaining || nextShiftCountdown) && (
              <div className="text-right shrink-0">
                <p className="font-display text-sm font-bold tabular-nums text-amber-600 dark:text-amber-400">
                  {summary.activeShift && activeRemaining
                    ? activeRemaining.compact
                    : nextShiftCountdown
                      ? nextShiftCountdown.compact
                      : ''}
                </p>
                <p className="text-[10px] text-slate-400 dark:text-slate-500">
                  {summary.activeShift ? 'left' : 'until shift'}
                </p>
              </div>
            )}
          </div>
        );
      }

      const isLarge = size === 'l';
      const countdownParts = nextShiftCountdown
        ? isLarge
          ? [
              { val: nextShiftCountdown.days, unit: 'd' },
              { val: nextShiftCountdown.hours, unit: 'h' },
              { val: nextShiftCountdown.minutes, unit: 'm' },
              { val: nextShiftCountdown.seconds, unit: 's' },
            ]
          : [
              { val: nextShiftCountdown.days, unit: 'd' },
              { val: nextShiftCountdown.hours, unit: 'h' },
              { val: nextShiftCountdown.minutes, unit: 'm' },
            ]
        : [];

      return (
        <div className={isLarge ? 'space-y-4' : 'space-y-3'}>
          {summary.activeShift && activeRemaining && (
            <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b border-slate-900/[0.08] dark:border-white/[0.08]">
              <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-200 tabular-nums inline-flex items-center gap-1.5 flex-wrap">
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${activeShiftStyle?.dot ?? 'bg-amber-500'}`}
                />
                <span className={`font-semibold ${activeShiftStyle?.accentText ?? 'text-amber-600 dark:text-amber-400'}`}>
                  Now
                </span>
                <span className="opacity-40">·</span>
                <span className="font-semibold text-slate-900 dark:text-white">
                  {summary.activeShift.label}
                </span>
                <span className="opacity-40">·</span>
                <span>
                  {summary.activeShift.startTime}–{summary.activeShift.endTime}
                </span>
              </p>
              <p className={`font-display text-xs sm:text-sm font-bold tabular-nums ${activeShiftStyle?.accentText ?? 'text-amber-600 dark:text-amber-400'}`}>
                Ends in {activeRemaining.compact}
              </p>
            </div>
          )}

          {summary.nextShift && nextShiftCountdown ? (
            <div className={isLarge ? 'space-y-4' : 'space-y-2.5'}>
              <div className="flex items-start justify-between gap-2">
                <div className="space-y-0.5 min-w-0">
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Next shift
                  </p>
                  <h1
                    className={`font-display ${
                      isLarge ? 'text-2xl sm:text-3xl' : 'text-xl sm:text-2xl'
                    } font-bold tracking-tight text-slate-900 dark:text-white flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5`}
                  >
                    <span className={`inline-flex items-center gap-2 ${nextShiftStyle.accentText}`}>
                      <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${nextShiftStyle.dot}`} />
                      <span>{summary.nextShift.label}</span>
                    </span>
                    <span className="text-sm sm:text-base font-medium text-slate-600 dark:text-slate-300 tabular-nums">
                      {formatShortDate(summary.nextShift.date)} · {summary.nextShift.startTime}–
                      {summary.nextShift.endTime}
                      {summary.nextShift.crossesMidnight ? ' (+1d)' : ''}
                    </span>
                  </h1>
                </div>

                {!editingLayout && (
                  <button
                    type="button"
                    onClick={() => onInspectDate(summary.nextShift!.date)}
                    className="tap-press min-h-[38px] px-2.5 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-900/[0.05] dark:hover:bg-white/[0.06] inline-flex items-center gap-0.5 cursor-pointer shrink-0"
                  >
                    <span>Edit</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="flex items-baseline gap-4 sm:gap-7" aria-label="Countdown to next shift">
                {countdownParts.map((part) => (
                  <div key={part.unit} className="flex items-baseline gap-0.5">
                    <span
                      className={`font-display ${
                        isLarge ? 'text-4xl sm:text-5xl' : 'text-3xl sm:text-4xl'
                      } font-bold tabular-nums tracking-tight text-slate-900 dark:text-white leading-none`}
                    >
                      {String(part.val).padStart(2, '0')}
                    </span>
                    <span className="font-display text-sm sm:text-base font-medium text-slate-400 dark:text-slate-500">
                      {part.unit}
                    </span>
                  </div>
                ))}
              </div>

              {isLarge && (
                <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {formatMinutesAsHours(summary.nextShift.paidMinutes)}
                  {summary.nextShift.unpaidBreakMinutes > 0
                    ? ` · ${summary.nextShift.unpaidBreakMinutes}m break`
                    : ''}
                  {summary.nextShift.dstDeltaMinutes !== 0 ? ' · Clock change' : ''}
                </p>
              )}
            </div>
          ) : nextCrewDuty.next && nextShiftCountdown ? (
            <div className="space-y-3">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Next duty</p>
              <p className="font-display text-xl font-bold text-slate-900 dark:text-white">
                {nextCrewDuty.next.shift.title}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {formatUtcInHomeDateTime(nextCrewDuty.next.startMs, homeTz)} →{' '}
                {formatUtcInHomeDateTime(nextCrewDuty.next.endMs, homeTz)}
              </p>
              <p className="font-display text-2xl font-bold tabular-nums text-amber-600 dark:text-amber-400">
                {nextShiftCountdown.compact}
              </p>
            </div>
          ) : (
            <div>
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Next shift</p>
              <p className="font-display text-xl font-bold text-slate-900 dark:text-white mt-0.5">
                No upcoming shifts
              </p>
            </div>
          )}
        </div>
      );
    }

    if (id === 'seven_day') {
      return (
        <SevenDayTimeline
          rows={timelineRows}
          hasPartner={Boolean(partnership)}
          partnerFirstName={partnerFirstName}
          viewStyle={sevenDayViewStyle}
          size={size}
          onChangeViewStyle={size === 'l' || editingLayout ? onChangeSevenDayViewStyle : undefined}
          onInspectDate={onInspectDate}
          onOpenCalendar={() => onNavigate('schedule', 'calendar')}
        />
      );
    }

    if (id === 'days_off') {
      const run = summary.nextDaysOffRun;
      const runHeadline = run
        ? run.isCurrent
          ? `Off now · ${run.lengthDays}d`
          : `${run.lengthDays}d off`
        : 'Check calendar';
      const runSub = run
        ? run.isCurrent
          ? `Until ${formatShortDate(run.endDate)}`
          : `Starts ${formatShortDate(run.startDate)}`
        : 'No rest run found';

      if (size === 's') {
        return (
          <button
            type="button"
            disabled={editingLayout}
            onClick={() => onNavigate('time_off', 'leave')}
            className="w-full text-left cursor-pointer disabled:cursor-default"
          >
            <div className="flex items-center justify-between gap-1">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                <Sun className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span>Days off</span>
              </span>
              <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            </div>
            <p className="mt-1.5 font-display text-base sm:text-lg font-bold tabular-nums text-slate-900 dark:text-white truncate">
              {runHeadline}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
              {runSub}
            </p>
          </button>
        );
      }

      return (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
              <Sun className="w-4 h-4 text-emerald-500" />
              <span>Days off &amp; leave</span>
            </span>
            {!editingLayout && (
              <button
                type="button"
                onClick={() => onNavigate('time_off', 'leave')}
                className="text-xs font-medium text-amber-600 dark:text-amber-400 inline-flex items-center gap-0.5 cursor-pointer"
              >
                <span>Time Off</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/20 p-2.5">
              <p className="text-[10px] font-medium text-emerald-800 dark:text-emerald-300">
                Next rest run
              </p>
              <p className="font-display text-base font-bold tabular-nums text-slate-900 dark:text-white mt-0.5">
                {runHeadline}
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">{runSub}</p>
            </div>
            <div className="rounded-xl bg-slate-900/[0.04] dark:bg-white/[0.04] border border-slate-900/[0.06] dark:border-white/[0.06] p-2.5">
              <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                {leaveSummary.hasAllowance ? 'Leave left' : 'Leave taken'}
              </p>
              <p className="font-display text-base font-bold tabular-nums text-slate-900 dark:text-white mt-0.5">
                {leaveSummary.hasAllowance
                  ? `${leaveSummary.remaining}${leaveSummary.unit === 'hours' ? 'h' : 'd'}`
                  : `${leaveSummary.takenDays}d`}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                {leaveSummary.bookedDays > 0
                  ? `${leaveSummary.bookedDays}d booked`
                  : `${leaveSummary.usedHours}h total`}
              </p>
            </div>
          </div>
          {size === 'l' && (
            <button
              type="button"
              disabled={editingLayout}
              onClick={() => onNavigate('time_off', 'suggestions')}
              className="tap-press w-full min-h-[38px] rounded-xl bg-slate-900/[0.05] dark:bg-white/[0.06] text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              Find best dates to book leave →
            </button>
          )}
        </div>
      );
    }

    if (id === 'next_together') {
      const headline = !partnership
        ? 'Link partner'
        : nextTogether
          ? nextTogether.isNow
            ? `Now with ${partnerFirstName || 'partner'}`
            : nextTogether.isFullDayOff
              ? formatShortDate(nextTogether.date)
              : `${formatShortDate(nextTogether.date)} · ${nextTogether.startTimeLabel}`
          : partnerHasSchedule
            ? 'Open Together'
            : `Waiting for ${partnerFirstName || 'partner'}`;

      return (
        <button
          type="button"
          disabled={editingLayout}
          onClick={() => onNavigate('together', 'plans')}
          className="w-full text-left cursor-pointer disabled:cursor-default"
        >
          <div className="flex items-center justify-between gap-1.5">
            <div className="flex items-center gap-1.5 min-w-0">
              <Heart className="h-3.5 w-3.5 text-teal-600 dark:text-teal-300 shrink-0" />
              <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 truncate">
                Together
              </span>
              {partnership && size === 'm' && <SharedBadge />}
            </div>
            <ChevronRight className="h-3.5 w-3.5 text-slate-400 shrink-0" />
          </div>
          <p className="mt-1.5 font-display text-base sm:text-lg font-bold tabular-nums text-slate-900 dark:text-white truncate">
            {headline}
          </p>
          {size === 'm' && nextTogether && (
            <p className="text-[11px] text-teal-700 dark:text-teal-300 tabular-nums mt-0.5">
              {nextTogether.isFullDayOff
                ? 'Both off all day'
                : `${nextTogether.startTimeLabel}–${nextTogether.endTimeLabel} (${formatMinutesAsHours(
                    nextTogether.durationMinutes
                  )})`}
            </p>
          )}
        </button>
      );
    }

    if (id === 'reminders') {
      const limitCount = size === 's' ? 1 : size === 'm' ? 3 : 6;
      const shown = upcomingReminders.slice(0, limitCount);
      const extraCount = Math.max(0, upcomingReminders.length - shown.length);

      return (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Bell className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                Reminders
              </span>
              {upcomingReminders.length > 0 && (
                <span className="text-[11px] font-semibold tabular-nums text-slate-400 dark:text-slate-500">
                  ({upcomingReminders.length})
                </span>
              )}
            </div>
            {!editingLayout && (
              <button
                type="button"
                onClick={() => onNavigate('schedule', 'tasks')}
                className="text-xs font-medium text-amber-600 dark:text-amber-400 inline-flex items-center gap-0.5 cursor-pointer"
              >
                <span>Open</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {shown.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              No upcoming reminders.
            </p>
          ) : (
            <ul className="divide-y divide-slate-900/[0.05] dark:divide-white/[0.06]">
              {shown.map((rem) => {
                const datePart = rem.startAt.slice(0, 10);
                const timePart = rem.startAt.includes('T') ? rem.startAt.slice(11, 16) : '';
                return (
                  <li
                    key={`${rem.isShared ? 's' : 'p'}-${rem.id}`}
                    className="py-1.5 flex items-center justify-between gap-2"
                  >
                    <button
                      type="button"
                      disabled={editingLayout || !isOnline}
                      onClick={() => void toggleEventCompleted(uid, rem.id, rem.isShared, true)}
                      aria-label={`Complete reminder ${rem.title}`}
                      className="flex items-center gap-2 min-w-0 text-left cursor-pointer disabled:cursor-default"
                    >
                      <Circle className="w-4 h-4 text-slate-400 hover:text-teal-500 shrink-0" />
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                          {rem.title}
                        </p>
                        {size === 'l' && rem.linkedShiftLabel && (
                          <p className="text-[10px] text-amber-600 dark:text-amber-400 truncate">
                            Linked: {rem.linkedShiftLabel}
                          </p>
                        )}
                      </div>
                    </button>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {rem.isShared && <SharedBadge />}
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        {datePart.length === 10 ? formatShortDate(datePart) : ''}
                        {timePart ? ` ${timePart}` : ''}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {extraCount > 0 && (
            <p className="text-[11px] text-slate-400 dark:text-slate-500">
              +{extraCount} more
            </p>
          )}
        </div>
      );
    }

    if (id === 'groceries') {
      const limitCount = size === 's' ? 2 : size === 'm' ? 4 : 8;
      const shown = activeGroceries.items.slice(0, limitCount);
      const extraCount = Math.max(0, activeGroceries.items.length - shown.length);

      return (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <ShoppingCart className="w-3.5 h-3.5 text-teal-500 shrink-0" />
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                Grocery list
              </span>
              {activeGroceries.isShared && <SharedBadge />}
              <span className="text-[11px] font-semibold tabular-nums text-slate-400 dark:text-slate-500">
                ({activeGroceries.items.length})
              </span>
            </div>
            {!editingLayout && (
              <button
                type="button"
                onClick={() => onNavigate('together', 'groceries')}
                className="text-xs font-medium text-teal-600 dark:text-teal-400 inline-flex items-center gap-0.5 cursor-pointer"
              >
                <span>Open</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {shown.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              All ticked off! Nothing left to pick up.
            </p>
          ) : size === 's' ? (
            <p className="text-xs text-slate-700 dark:text-slate-200 truncate">
              {shown.map((i) => (i.quantity ? `${i.name} (${i.quantity})` : i.name)).join(' · ')}
              {extraCount > 0 ? ` +${extraCount} more` : ''}
            </p>
          ) : (
            <ul className="divide-y divide-slate-900/[0.05] dark:divide-white/[0.06]">
              {shown.map((item) => (
                <li key={item.id} className="py-1.5 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    disabled={editingLayout || !isOnline}
                    onClick={() => {
                      if (activeGroceries.isShared && partnership) {
                        void toggleShoppingItemChecked(
                          partnership.pairId,
                          item.id,
                          true,
                          displayName
                        );
                      } else {
                        void togglePrivateShoppingItem(uid, item.id, true);
                      }
                    }}
                    className="flex items-center gap-2 min-w-0 text-left cursor-pointer disabled:cursor-default"
                  >
                    <CheckCircle2 className="w-4 h-4 text-slate-300 dark:text-slate-600 hover:text-teal-500 shrink-0" />
                    <span className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                      {item.name}
                    </span>
                  </button>
                  {item.quantity && (
                    <span className="text-[11px] text-slate-400 dark:text-slate-500 shrink-0">
                      {item.quantity}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}

          {size !== 's' && extraCount > 0 && (
            <p className="text-[11px] text-slate-400 dark:text-slate-500">
              +{extraCount} more items
            </p>
          )}
        </div>
      );
    }

    if (id === 'next_trip') {
      return (
        <button
          type="button"
          disabled={editingLayout}
          onClick={() => onNavigate('time_off', 'trips')}
          className="w-full text-left cursor-pointer disabled:cursor-default"
        >
          <div className="flex items-center justify-between gap-1.5">
            <div className="flex items-center gap-1.5 min-w-0">
              <Plane className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
              <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 truncate">
                {nextTrip ? nextTrip.title : 'Next trip'}
              </span>
              {nextTrip?.isShared && size === 'm' && <SharedBadge />}
            </div>
            <ChevronRight className="h-3.5 w-3.5 text-slate-400 shrink-0" />
          </div>
          {nextTrip ? (
            <div className="mt-1.5 flex items-baseline justify-between gap-2">
              <p className="font-display text-base sm:text-lg font-bold tabular-nums text-slate-900 dark:text-white truncate">
                {formatTripCountdownLabel(computeTripCountdown(nextTrip, summary.todayDate))}
              </p>
              {size === 'm' && nextTrip.totalCount > 0 && (
                <span className="text-xs tabular-nums text-slate-500 dark:text-slate-400">
                  {nextTrip.doneCount}/{nextTrip.totalCount} packed
                </span>
              )}
            </div>
          ) : (
            <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">No trips planned</p>
          )}
        </button>
      );
    }

    // quick_stats -> Monthly Summary (hours worked, overtime, days off, time together)
    return (
      <div className="space-y-2">
        {size === 'm' && (
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              {monthSummary.monthLabel} summary
            </span>
            <span className="text-[11px] text-slate-400 dark:text-slate-500">This month</span>
          </div>
        )}
        <div
          className={`grid grid-cols-4 divide-x divide-slate-200/70 dark:divide-white/[0.07] ${
            size === 'm' ? '-mx-4 -mb-4 border-t border-slate-200/70 dark:border-white/[0.07]' : '-m-3'
          }`}
        >
          <button
            type="button"
            disabled={editingLayout}
            onClick={() => onNavigate('schedule', 'hours')}
            className="tap-press px-2.5 py-3 text-left hover:bg-slate-50 dark:hover:bg-white/[0.03] cursor-pointer disabled:cursor-default min-w-0"
          >
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
              Worked
            </p>
            <p className="mt-0.5 font-display text-base sm:text-lg font-bold tabular-nums text-slate-900 dark:text-white truncate">
              {monthSummary.hoursWorkedLabel}
            </p>
          </button>

          <button
            type="button"
            disabled={editingLayout}
            onClick={() => onNavigate('schedule', 'hours')}
            className="tap-press px-2.5 py-3 text-left hover:bg-slate-50 dark:hover:bg-white/[0.03] cursor-pointer disabled:cursor-default min-w-0"
          >
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
              Overtime
            </p>
            <p className="mt-0.5 font-display text-base sm:text-lg font-bold tabular-nums text-amber-600 dark:text-amber-400 truncate">
              {monthSummary.overtimeLabel}
            </p>
          </button>

          <button
            type="button"
            disabled={editingLayout}
            onClick={() => onNavigate('time_off', 'leave')}
            className="tap-press px-2.5 py-3 text-left hover:bg-slate-50 dark:hover:bg-white/[0.03] cursor-pointer disabled:cursor-default min-w-0"
          >
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
              Days off
            </p>
            <p className="mt-0.5 font-display text-base sm:text-lg font-bold tabular-nums text-slate-900 dark:text-white truncate">
              {monthSummary.daysOffCount}d
            </p>
          </button>

          <button
            type="button"
            disabled={editingLayout}
            onClick={() => onNavigate('together', 'plans')}
            className="tap-press px-2.5 py-3 text-left hover:bg-slate-50 dark:hover:bg-white/[0.03] cursor-pointer disabled:cursor-default min-w-0"
          >
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
              Together
            </p>
            <p className="mt-0.5 font-display text-base sm:text-lg font-bold tabular-nums text-teal-600 dark:text-teal-400 truncate">
              {monthSummary.togetherLabel}
            </p>
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Minimal Context Header */}
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium tabular-nums text-slate-600 dark:text-slate-300 truncate">
          <span className="font-semibold text-slate-900 dark:text-white">
            {formatShortDate(summary.todayDate)}
          </span>
          <span aria-hidden="true" className="mx-1.5 opacity-40">
            ·
          </span>
          <span
            className={
              todayTimelineRow?.isPartlyUsed
                ? 'font-semibold text-amber-700 dark:text-amber-300'
                : summary.currentStatus === 'off'
                  ? 'font-semibold text-teal-700 dark:text-teal-300'
                  : summary.currentStatus === 'on_shift'
                    ? `font-semibold ${activeShiftStyle?.accentText ?? 'text-amber-600 dark:text-amber-400'}`
                    : 'font-semibold text-emerald-700 dark:text-emerald-300'
            }
          >
            {statusLabel}
          </span>
        </p>

        {hasAnySchedule && (
          <div className="flex items-center gap-1.5 shrink-0">
            {!editingLayout ? (
              <button
                type="button"
                onClick={() => {
                  setDraftLayout(homeLayout);
                  setEditingLayout(true);
                }}
                aria-label="Customise home screen"
                className="tap-press min-h-[40px] px-3 rounded-xl border border-slate-200/90 dark:border-white/10 bg-white/80 dark:bg-[#0F1A2E]/90 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:border-amber-400/60"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>Customise</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={handleResetLayout}
                  className="tap-press min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-white/15 bg-white dark:bg-[#111B2E] text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset</span>
                </button>
                <button
                  type="button"
                  disabled={savingLayout}
                  onClick={() => void handleDoneEditing()}
                  className="tap-press min-h-[40px] px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                >
                  <Check className="w-4 h-4" strokeWidth={2.4} />
                  <span>{savingLayout ? 'Saving...' : 'Done'}</span>
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {/* Customise Mode Banner */}
      {editingLayout && hasAnySchedule && (
        <div className="rounded-2xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-950 dark:text-amber-200 flex items-center justify-between gap-2">
          <span>
            Hold &amp; drag a handle to reorder tiles, drop onto <strong>Hidden tiles</strong> below
            to hide, or pick <strong>S / M / L</strong>.
          </span>
        </div>
      )}

      {/* Offline Notice */}
      {!isOnline && (
        <div className="flex items-center gap-2.5 rounded-2xl bg-slate-900/[0.04] dark:bg-white/[0.05] px-4 py-2.5 text-xs text-slate-600 dark:text-slate-300">
          <WifiOff className="w-4 h-4 shrink-0 text-slate-500 dark:text-slate-400" strokeWidth={1.75} />
          <span className="tabular-nums">
            Offline schedule
            {offlineSavedAt
              ? ` · Synced ${new Date(offlineSavedAt).toLocaleString('en-GB', {
                  day: 'numeric',
                  month: 'short',
                  hour: '2-digit',
                  minute: '2-digit',
                })}`
              : ''}
          </span>
        </div>
      )}

      {/* Clash Alert */}
      {summary.upcomingClashes.length > 0 && (
        <div
          role="alert"
          className="rounded-2xl bg-rose-500/10 border border-rose-500/25 px-4 py-2.5 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2.5 text-xs sm:text-sm text-rose-900 dark:text-rose-200 min-w-0">
            <AlertTriangle className="w-4 h-4 shrink-0 text-rose-500" strokeWidth={1.8} />
            <span className="truncate tabular-nums">
              {summary.upcomingClashes.length}{' '}
              {summary.upcomingClashes.length === 1 ? 'shift clash' : 'shift clashes'} ·{' '}
              {formatShortDate(summary.upcomingClashes[0].date)}
            </span>
          </div>
          <button
            type="button"
            onClick={() => onInspectDate(summary.upcomingClashes[0].date)}
            className="tap-press min-h-[36px] px-3 rounded-xl text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-500/10 cursor-pointer whitespace-nowrap shrink-0"
          >
            Review
          </button>
        </div>
      )}

      {/* EMPTY SCHEDULE ONBOARDING */}
      {!hasAnySchedule ? (
        <section className="hero-aurora-amber rounded-3xl border border-slate-200/80 dark:border-white/10 bg-white/95 dark:bg-[#0F1A2E]/95 p-6 sm:p-8 space-y-6 shadow-sm">
          <h1
            className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white"
            style={{ textWrap: 'balance' }}
          >
            How do your shifts work?
          </h1>

          <div
            className="grid grid-cols-1 sm:grid-cols-2 gap-3.5"
            role="radiogroup"
            aria-label="Schedule style"
          >
            <button
              type="button"
              role="radio"
              aria-checked={onboardingChoice === 'pattern'}
              onClick={() => setOnboardingChoice('pattern')}
              className={`tap-press min-h-[108px] p-5 rounded-2xl border text-left flex flex-col justify-between gap-3 cursor-pointer ${
                onboardingChoice === 'pattern'
                  ? 'border-amber-500 bg-amber-500/12 shadow-sm'
                  : 'border-slate-900/10 dark:border-white/10 bg-white/80 dark:bg-[#091224]/80'
              }`}
            >
              <div className="flex items-center justify-between">
                <Repeat
                  className={`w-5 h-5 ${
                    onboardingChoice === 'pattern'
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                  strokeWidth={1.8}
                />
                <span
                  className={`w-5 h-5 rounded-full border flex items-center justify-center ${
                    onboardingChoice === 'pattern'
                      ? 'border-amber-500 bg-amber-500 text-slate-950'
                      : 'border-slate-300 dark:border-slate-600'
                  }`}
                >
                  {onboardingChoice === 'pattern' && <Check className="w-3.5 h-3.5" strokeWidth={2.5} />}
                </span>
              </div>
              <div>
                <p className="text-base font-semibold text-slate-900 dark:text-white">
                  Repeating pattern
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  4 on 4 off, 5 on 2 off, 2-2-3, or custom.
                </p>
              </div>
            </button>

            <button
              type="button"
              role="radio"
              aria-checked={onboardingChoice === 'vary'}
              onClick={() => setOnboardingChoice('vary')}
              className={`tap-press min-h-[108px] p-5 rounded-2xl border text-left flex flex-col justify-between gap-3 cursor-pointer ${
                onboardingChoice === 'vary'
                  ? 'border-amber-500 bg-amber-500/12 shadow-sm'
                  : 'border-slate-900/10 dark:border-white/10 bg-white/80 dark:bg-[#091224]/80'
              }`}
            >
              <div className="flex items-center justify-between">
                <CalendarPlus
                  className={`w-5 h-5 ${
                    onboardingChoice === 'vary'
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                  strokeWidth={1.8}
                />
                <span
                  className={`w-5 h-5 rounded-full border flex items-center justify-center ${
                    onboardingChoice === 'vary'
                      ? 'border-amber-500 bg-amber-500 text-slate-950'
                      : 'border-slate-300 dark:border-slate-600'
                  }`}
                >
                  {onboardingChoice === 'vary' && <Check className="w-3.5 h-3.5" strokeWidth={2.5} />}
                </span>
              </div>
              <div>
                <p className="text-base font-semibold text-slate-900 dark:text-white">
                  Shifts vary
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Add shifts manually or import from a photo or .ics.
                </p>
              </div>
            </button>
          </div>

          <div className="pt-1">
            {onboardingChoice === 'pattern' && (
              <button
                type="button"
                disabled={!isOnline}
                onClick={onOpenPatternBuilder}
                className="tap-press w-full sm:w-auto min-h-[48px] px-6 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <Repeat className="w-4 h-4" strokeWidth={2} />
                <span>Set up pattern</span>
              </button>
            )}

            {onboardingChoice === 'vary' && (
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  disabled={!isOnline}
                  onClick={() => onOpenQuickAdd()}
                  className="tap-press w-full sm:w-auto min-h-[48px] px-6 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <CalendarPlus className="w-4 h-4" strokeWidth={2} />
                  <span>Add shifts</span>
                </button>
                <button
                  type="button"
                  disabled={!isOnline}
                  onClick={() => onOpenRosterImport('screenshot')}
                  className="tap-press w-full sm:w-auto min-h-[48px] px-5 rounded-xl border border-slate-900/10 dark:border-white/10 bg-white dark:bg-[#101C32] text-slate-900 dark:text-slate-100 text-sm font-medium inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <Upload className="w-4 h-4 text-teal-600 dark:text-teal-400" strokeWidth={1.9} />
                  <span>Import photo or .ics</span>
                </button>
              </div>
            )}
          </div>
        </section>
      ) : (
        <>
          {/* CUSTOMISABLE TILE GRID */}
          <div
            data-drop-zone="show"
            className={`grid grid-cols-2 gap-3 transition-colors rounded-3xl ${
              dragState?.fromHidden && dragState.overShowZone
                ? 'ring-2 ring-teal-400/80 bg-teal-500/[0.05] p-2 -m-2'
                : ''
            }`}
          >
            {visibleTiles.map((tile, idx) => {
              const meta = HOME_TILE_META_MAP[tile.id];
              const isHalfWidth = !editingLayout && meta.halfWidthOnSmall && tile.size === 's';
              const isBeingDragged = dragState?.tileId === tile.id;
              const isDropTarget = dragState?.overTileId === tile.id;
              const isHero = tile.id === 'next_shift' && tile.size !== 's';

              return (
                <section
                  key={tile.id}
                  data-tile-id={tile.id}
                  aria-label={meta.label}
                  className={`${isHalfWidth ? 'col-span-1' : 'col-span-2'} ${
                    isHero ? heroAuraClass : ''
                  } rounded-3xl border bg-white/95 dark:bg-[#0F1A2E]/95 shadow-sm transition-all overflow-hidden ${
                    tile.size === 's' ? 'p-3.5' : tile.size === 'm' ? 'p-4 sm:p-5' : 'p-5 sm:p-6'
                  } ${
                    isDropTarget
                      ? 'border-amber-400 ring-2 ring-amber-400/70'
                      : editingLayout
                        ? 'border-slate-300 dark:border-white/20'
                        : 'border-slate-200/80 dark:border-white/10'
                  } ${isBeingDragged ? 'opacity-45 scale-[0.98]' : ''}`}
                >
                  {/* Edit Mode Controls Bar */}
                  {editingLayout && (
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 mb-2.5 border-b border-slate-900/[0.07] dark:border-white/[0.08]">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <button
                          type="button"
                          onPointerDown={(e) => startTileDrag(e, tile.id, false)}
                          onPointerMove={moveTileDrag}
                          onPointerUp={endTileDrag}
                          onPointerCancel={endTileDrag}
                          aria-label={`Drag to reorder or hide ${meta.label}`}
                          className="touch-none select-none min-h-[40px] min-w-[40px] -ml-1.5 rounded-xl flex items-center justify-center text-slate-500 dark:text-slate-300 bg-slate-900/[0.05] dark:bg-white/[0.07] active:bg-amber-500 active:text-slate-950 cursor-grab active:cursor-grabbing"
                        >
                          <GripVertical className="w-4 h-4" />
                        </button>
                        <span className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">
                          {meta.label}
                        </span>
                      </div>

                      <div className="flex items-center gap-1">
                        {/* S / M / L Size Picker */}
                        <div
                          role="group"
                          aria-label={`${meta.label} size`}
                          className="inline-flex rounded-lg bg-slate-100 dark:bg-[#091224] p-0.5 border border-slate-200/80 dark:border-white/[0.07]"
                        >
                          {meta.allowedSizes.map((sz: HomeTileSize) => (
                            <button
                              key={sz}
                              type="button"
                              onClick={() =>
                                setDraftLayout((prev) => setHomeTileSize(prev, tile.id, sz))
                              }
                              className={`min-h-[30px] min-w-[28px] px-1.5 rounded-md text-[11px] font-bold uppercase cursor-pointer ${
                                tile.size === sz
                                  ? 'bg-amber-500 text-slate-950'
                                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                              }`}
                            >
                              {sz}
                            </button>
                          ))}
                        </div>

                        {/* Up/Down fallback nudge buttons */}
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() =>
                            setDraftLayout((prev) => nudgeVisibleTile(prev, tile.id, 'up'))
                          }
                          aria-label={`Move ${meta.label} up`}
                          className="min-h-[34px] min-w-[32px] rounded-lg flex items-center justify-center text-slate-500 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.08] disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === visibleTiles.length - 1}
                          onClick={() =>
                            setDraftLayout((prev) => nudgeVisibleTile(prev, tile.id, 'down'))
                          }
                          aria-label={`Move ${meta.label} down`}
                          className="min-h-[34px] min-w-[32px] rounded-lg flex items-center justify-center text-slate-500 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.08] disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>

                        {/* Hide tile button */}
                        <button
                          type="button"
                          disabled={visibleTiles.length <= 1}
                          onClick={() =>
                            setDraftLayout((prev) => setHomeTileVisible(prev, tile.id, false))
                          }
                          aria-label={`Hide ${meta.label}`}
                          className="min-h-[34px] min-w-[34px] rounded-lg flex items-center justify-center text-slate-500 hover:text-rose-500 hover:bg-rose-500/10 disabled:opacity-30 cursor-pointer"
                        >
                          <EyeOff className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  )}

                  {renderTileContent(tile)}
                </section>
              );
            })}
          </div>

          {/* HIDDEN TILES TRAY / DROP-TO-HIDE TARGET (Edit Mode Only) */}
          {editingLayout && (
            <section
              data-drop-zone="hide"
              aria-label="Hidden tiles"
              className={`rounded-3xl border-2 border-dashed p-4 space-y-3 transition-colors ${
                dragState && !dragState.fromHidden && dragState.overHideZone
                  ? 'border-rose-400 bg-rose-500/12'
                  : 'border-slate-300 dark:border-white/15 bg-slate-100/70 dark:bg-[#0B1324]/70'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                  <EyeOff className="w-4 h-4 text-slate-400" />
                  <span>
                    {dragState && !dragState.fromHidden
                      ? 'Drop here to hide tile'
                      : `Hidden tiles (${hiddenTiles.length})`}
                  </span>
                </div>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Drag up or tap Show
                </span>
              </div>

              {hiddenTiles.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 py-1">
                  All tiles are shown on Home. Drag any tile here to hide it.
                </p>
              ) : (
                <div className="space-y-2">
                  {hiddenTiles.map((tile) => {
                    const meta = HOME_TILE_META_MAP[tile.id];
                    const isDragged = dragState?.tileId === tile.id;
                    return (
                      <div
                        key={tile.id}
                        className={`flex items-center justify-between gap-2 rounded-2xl border border-slate-200/90 dark:border-white/10 bg-white dark:bg-[#0F1A2E] px-3 py-2 ${
                          isDragged ? 'opacity-45' : ''
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <button
                            type="button"
                            onPointerDown={(e) => startTileDrag(e, tile.id, true)}
                            onPointerMove={moveTileDrag}
                            onPointerUp={endTileDrag}
                            onPointerCancel={endTileDrag}
                            aria-label={`Drag ${meta.label} onto Home`}
                            className="touch-none select-none min-h-[38px] min-w-[38px] -ml-1 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 bg-slate-900/[0.04] dark:bg-white/[0.05] cursor-grab active:cursor-grabbing"
                          >
                            <GripVertical className="w-4 h-4" />
                          </button>
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                              {meta.label}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              {meta.description}
                            </p>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            setDraftLayout((prev) => setHomeTileVisible(prev, tile.id, true))
                          }
                          className="tap-press min-h-[36px] px-3 rounded-xl bg-teal-500/15 hover:bg-teal-500/25 text-teal-800 dark:text-teal-200 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Show</span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* Floating Drag Ghost Pill (follows finger smoothly on iPhone) */}
          {dragState && (
            <div
              aria-hidden="true"
              style={{
                left: dragState.pointerX,
                top: dragState.pointerY,
                transform: 'translate(-50%, -130%)',
              }}
              className={`fixed z-50 pointer-events-none px-3.5 py-2 rounded-2xl shadow-xl border text-xs font-bold flex items-center gap-2 ${
                dragState.overHideZone && !dragState.fromHidden
                  ? 'bg-rose-600 text-white border-rose-400'
                  : 'bg-amber-500 text-slate-950 border-amber-300'
              }`}
            >
              {dragState.overHideZone && !dragState.fromHidden ? (
                <>
                  <EyeOff className="w-3.5 h-3.5" />
                  <span>Hide {HOME_TILE_META_MAP[dragState.tileId].label}</span>
                </>
              ) : dragState.fromHidden && (dragState.overShowZone || dragState.overTileId) ? (
                <>
                  <Eye className="w-3.5 h-3.5" />
                  <span>Show {HOME_TILE_META_MAP[dragState.tileId].label}</span>
                </>
              ) : (
                <>
                  <GripVertical className="w-3.5 h-3.5" />
                  <span>{HOME_TILE_META_MAP[dragState.tileId].label}</span>
                </>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
};
