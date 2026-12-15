import React, { useEffect, useMemo, useState } from 'react';
import {
  CalendarCheck,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  Clock,
  Luggage,
  MapPin,
  Plane,
  Plus,
  Settings2,
  Share2,
  Sparkles,
  Trash2,
  Lock,
  X,
} from 'lucide-react';
import type {
  DayOverride,
  LeaveAllowanceConfig,
  LeaveAllowanceUnit,
  LeaveRequest,
  LeaveRequestStatus,
  ManualShift,
  PartnerAvailability,
  PartnerShift,
  Partnership,
  RotaConfig,
  RotaPattern,
  SharedTrip,
  ShiftType,
  TimeOffSubTab,
  Trip,
  UkBankHolidayRegion,
} from '../types';
import {
  deleteDayOverride,
  deleteLeaveRequest,
  deleteSharedTrip,
  deleteTrip,
  saveLeaveAllowance,
  saveLeaveRequest,
  saveSharedTrip,
  saveTrip,
  shareTripWithPartner,
  toggleLeaveRequestShared,
  unshareTripToPrivate,
  updateLeaveRequestStatus,
  updateSharedTripChecklist,
  updateTripChecklist,
} from '../services/firestoreService';
import {
  addDays,
  DEFAULT_TIME_ZONE,
  diffDays,
  getIsoDateInTimeZone,
  indexShiftTypes,
  resolveBasePatternShiftForDate,
} from '../utils/rotaEngine';
import {
  computeLeaveBalanceSummary,
  DEFAULT_LEAVE_ALLOWANCE,
  formatLeaveAmount,
  formatLeaveDaysAndHours,
} from '../utils/workAnalytics';
import {
  DEFAULT_LEAVE_CODES,
  getEffectiveLeaveCodes,
  normalizeRosterCode,
} from '../utils/rosterImport';
import {
  computeBestLeaveSuggestions,
  computeTripCountdown,
  encodeChecklistItem,
  formatTripCountdownLabel,
  getUpcomingUkBankHolidays,
  parseChecklistItem,
  UK_REGION_LABELS,
} from '../utils/timeOffEngine';
import { InfoTip } from './InfoTip';
import { SharedBadge } from './SharedBadge';

interface TimeOffViewProps {
  uid: string;
  myDisplayName: string;
  subTab: TimeOffSubTab;
  onChangeSubTab: (tab: TimeOffSubTab) => void;
  homeTimeZone?: string;
  shiftTypes: ShiftType[];
  rotaConfig: RotaConfig | null;
  rotaPatterns: RotaPattern[];
  dayOverrides: DayOverride[];
  manualShifts: ManualShift[];
  myPartnerShifts: PartnerShift[];
  myAvailability: PartnerAvailability | null;
  leaveAllowance: LeaveAllowanceConfig | null;
  leaveRequests: LeaveRequest[];
  trips: Trip[];
  sharedTrips: SharedTrip[];
  partnership: Partnership | null;
  partnerDisplayName: string | null;
  partnerAvailability: PartnerAvailability | null;
  partnerShiftTypes: ShiftType[];
  partnerRotaConfig: RotaConfig | null;
  partnerRotaPatterns: RotaPattern[];
  partnerManualShifts: ManualShift[];
  partnerShifts: PartnerShift[];
  isOnline: boolean;
  onInspectDate: (dateIso: string) => void;
  onToast: (message: string) => void;
}

const MONTH_OPTIONS = [
  { value: 1, label: 'January' },
  { value: 2, label: 'February' },
  { value: 3, label: 'March' },
  { value: 4, label: 'April' },
  { value: 5, label: 'May' },
  { value: 6, label: 'June' },
  { value: 7, label: 'July' },
  { value: 8, label: 'August' },
  { value: 9, label: 'September' },
  { value: 10, label: 'October' },
  { value: 11, label: 'November' },
  { value: 12, label: 'December' },
];

const PACKING_STARTERS = [
  'Passports & boarding passes',
  'Travel insurance',
  'Chargers & adapters',
  'Medication & toiletries',
  'Bank cards & currency',
];

const REQUEST_STATUS_STYLES: Record<
  LeaveRequestStatus,
  { label: string; badgeCls: string; cardCls: string }
> = {
  planned: {
    label: 'Planned',
    badgeCls:
      'border border-dashed border-slate-300 dark:border-slate-600 bg-slate-100/80 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300',
    cardCls:
      'border border-dashed border-slate-200 dark:border-white/[0.1] bg-slate-50/50 dark:bg-[#081020]/40',
  },
  requested: {
    label: 'Requested · Pending',
    badgeCls:
      'border border-dashed border-amber-500/70 bg-amber-500/15 text-amber-800 dark:text-amber-200',
    cardCls:
      'border border-dashed border-amber-500/50 bg-amber-50/40 dark:bg-amber-500/[0.06]',
  },
  approved: {
    label: 'Approved',
    badgeCls:
      'border border-emerald-500/40 bg-emerald-500/15 text-emerald-800 dark:text-emerald-300',
    cardCls:
      'border border-emerald-500/35 bg-emerald-50/30 dark:bg-emerald-500/[0.05]',
  },
  declined: {
    label: 'Declined',
    badgeCls:
      'border border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300',
    cardCls:
      'border border-slate-200/70 dark:border-white/[0.06] bg-slate-50/50 dark:bg-[#081020]/30 opacity-70',
  },
};

function formatShortDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

function formatDateRange(startIso: string, endIso: string): string {
  if (startIso === endIso) return formatShortDate(startIso);
  return `${formatShortDate(startIso)} – ${formatShortDate(endIso)}`;
}

export const TimeOffView: React.FC<TimeOffViewProps> = ({
  uid,
  myDisplayName,
  subTab,
  onChangeSubTab,
  homeTimeZone,
  shiftTypes,
  rotaConfig,
  rotaPatterns,
  dayOverrides,
  manualShifts,
  myPartnerShifts,
  myAvailability,
  leaveAllowance,
  leaveRequests,
  trips,
  sharedTrips,
  partnership,
  partnerDisplayName,
  partnerAvailability,
  partnerShiftTypes,
  partnerRotaConfig,
  partnerRotaPatterns,
  partnerManualShifts,
  partnerShifts,
  isOnline,
  onInspectDate,
  onToast,
}) => {
  const timeZone =
    homeTimeZone || rotaConfig?.timeZone || rotaPatterns[0]?.timeZone || DEFAULT_TIME_ZONE;
  const todayIso = useMemo(() => getIsoDateInTimeZone(Date.now(), timeZone), [timeZone]);
  const ukRegion: UkBankHolidayRegion = leaveAllowance?.ukRegion ?? 'england-and-wales';
  const partnerFirstName = partnerDisplayName?.trim().split(/\s+/)[0] || 'Partner';
  const myFirstName = myDisplayName.trim().split(/\s+/)[0] || 'Me';

  // --- LEAVE BALANCE & SETTINGS ---
  const [leaveYearOffset, setLeaveYearOffset] = useState(0);
  const [showAllowanceEditor, setShowAllowanceEditor] = useState(false);
  const [alHasAllowance, setAlHasAllowance] = useState<boolean>(
    Boolean(
      leaveAllowance &&
        (leaveAllowance.hasAllowance === true ||
          (leaveAllowance.hasAllowance === undefined && leaveAllowance.annualAllowance > 0))
    )
  );
  const [alUnit, setAlUnit] = useState<LeaveAllowanceUnit>(
    leaveAllowance?.unit ?? DEFAULT_LEAVE_ALLOWANCE.unit
  );
  const [alAnnual, setAlAnnual] = useState(
    String(leaveAllowance?.annualAllowance || 28)
  );
  const [alCarried, setAlCarried] = useState(
    String(leaveAllowance?.carriedOver ?? DEFAULT_LEAVE_ALLOWANCE.carriedOver)
  );
  const [alHoursPerDay, setAlHoursPerDay] = useState(
    leaveAllowance?.hoursPerLeaveDay ? String(leaveAllowance.hoursPerLeaveDay) : ''
  );
  const [alLeaveCodes, setAlLeaveCodes] = useState<string[]>(
    getEffectiveLeaveCodes(leaveAllowance)
  );
  const [alNewCode, setAlNewCode] = useState('');
  const [alStartMonth, setAlStartMonth] = useState(
    leaveAllowance?.leaveYearStartMonth ?? DEFAULT_LEAVE_ALLOWANCE.leaveYearStartMonth
  );
  const [alStartDay, setAlStartDay] = useState(
    leaveAllowance?.leaveYearStartDay ?? DEFAULT_LEAVE_ALLOWANCE.leaveYearStartDay
  );
  const [alRegion, setAlRegion] = useState<UkBankHolidayRegion>(ukRegion);
  const [savingAllowance, setSavingAllowance] = useState(false);
  const [quickHoursInput, setQuickHoursInput] = useState('');
  const [savingQuickHours, setSavingQuickHours] = useState(false);

  useEffect(() => {
    if (!leaveAllowance) return;
    const configuredAllowance =
      leaveAllowance.hasAllowance === true ||
      (leaveAllowance.hasAllowance === undefined && leaveAllowance.annualAllowance > 0);
    setAlHasAllowance(configuredAllowance);
    setAlUnit(leaveAllowance.unit);
    setAlAnnual(String(leaveAllowance.annualAllowance || 28));
    setAlCarried(String(leaveAllowance.carriedOver));
    setAlHoursPerDay(leaveAllowance.hoursPerLeaveDay ? String(leaveAllowance.hoursPerLeaveDay) : '');
    setAlLeaveCodes(getEffectiveLeaveCodes(leaveAllowance));
    setAlStartMonth(leaveAllowance.leaveYearStartMonth);
    setAlStartDay(leaveAllowance.leaveYearStartDay);
    if (leaveAllowance.ukRegion) setAlRegion(leaveAllowance.ukRegion);
  }, [leaveAllowance]);

  // --- NEW LEAVE REQUEST FORM ---
  const [showRequestForm, setShowRequestForm] = useState(false);
  const [reqTitle, setReqTitle] = useState('');
  const [reqStartDate, setReqStartDate] = useState(todayIso);
  const [reqEndDate, setReqEndDate] = useState(addDays(todayIso, 2));
  const [reqDaysCount, setReqDaysCount] = useState('1');
  const [reqStatus, setReqStatus] = useState<LeaveRequestStatus>('requested');
  const [reqNote, setReqNote] = useState('');
  const [reqShare, setReqShare] = useState(false);
  const [savingReq, setSavingReq] = useState(false);

  // --- BEST DATES SUGGESTIONS ---
  const [maxDaysToUse, setMaxDaysToUse] = useState<number>(4);
  const [creatingFromSuggestion, setCreatingFromSuggestion] = useState<string | null>(null);

  // --- TRIPS & CHECKLISTS ---
  const [showTripForm, setShowTripForm] = useState(false);
  const [tripTitle, setTripTitle] = useState('');
  const [tripDestination, setTripDestination] = useState('');
  const [tripStartDate, setTripStartDate] = useState(addDays(todayIso, 21));
  const [tripEndDate, setTripEndDate] = useState(addDays(todayIso, 28));
  const [tripNotes, setTripNotes] = useState('');
  const [tripUseStarters, setTripUseStarters] = useState(true);
  const [tripShareWithPartner, setTripShareWithPartner] = useState(false);
  const [savingTrip, setSavingTrip] = useState(false);
  const [newItemByTripId, setNewItemByTripId] = useState<Record<string, string>>({});
  const [busyTripId, setBusyTripId] = useState<string | null>(null);

  const shiftTypesById = useMemo(() => indexShiftTypes(shiftTypes), [shiftTypes]);

  // Auto-estimate working days in leave request range
  useEffect(() => {
    if (!reqStartDate || !reqEndDate || reqEndDate < reqStartDate) return;
    const span = Math.min(60, diffDays(reqStartDate, reqEndDate) + 1);
    const hasPattern =
      rotaPatterns.some((p) => p.cycleDays.length > 0) ||
      Boolean(rotaConfig && rotaConfig.cycleDays.length > 0);
    if (!hasPattern) {
      setReqDaysCount(String(span));
      return;
    }
    let workDays = 0;
    for (let i = 0; i < span; i++) {
      const d = addDays(reqStartDate, i);
      const base = resolveBasePatternShiftForDate(d, rotaConfig, shiftTypesById, rotaPatterns);
      if (base) workDays += 1;
    }
    setReqDaysCount(String(Math.max(1, workDays || span)));
  }, [reqStartDate, reqEndDate, rotaConfig, rotaPatterns, shiftTypesById]);

  const leaveSummary = useMemo(
    () =>
      computeLeaveBalanceSummary({
        todayIso,
        allowanceConfig: leaveAllowance,
        dayOverrides,
        leaveRequests,
        rotaConfig,
        rotaPatterns,
        shiftTypes,
        yearOffset: leaveYearOffset,
      }),
    [
      todayIso,
      leaveAllowance,
      dayOverrides,
      leaveRequests,
      rotaConfig,
      rotaPatterns,
      shiftTypes,
      leaveYearOffset,
    ]
  );

  const totalDeducted = leaveSummary.usedTotal;
  const remainingBalance = leaveSummary.remaining;
  const pendingPrimaryAmount =
    leaveSummary.unit === 'hours' ? leaveSummary.pendingHours : leaveSummary.pendingDays;

  const upcomingBankHolidays = useMemo(
    () => getUpcomingUkBankHolidays(todayIso, ukRegion, 8),
    [todayIso, ukRegion]
  );

  const sortedRequests = useMemo(
    () => [...leaveRequests].sort((a, b) => a.startDate.localeCompare(b.startDate)),
    [leaveRequests]
  );

  const leaveSuggestions = useMemo(() => {
    if (subTab !== 'suggestions') return [];
    return computeBestLeaveSuggestions({
      todayIso,
      timeZone,
      region: ukRegion,
      horizonDays: 240,
      maxLeaveDays: maxDaysToUse,
      rotaConfig,
      rotaPatterns,
      shiftTypes,
      dayOverrides,
      manualShifts,
      myPartnerShifts,
      partnerLinked: Boolean(partnership),
      partnerDisplayName,
      partnerRotaConfig,
      partnerRotaPatterns,
      partnerShiftTypes,
      partnerManualShifts,
      partnerShifts,
    });
  }, [
    subTab,
    todayIso,
    maxDaysToUse,
    ukRegion,
    timeZone,
    rotaConfig,
    rotaPatterns,
    shiftTypes,
    dayOverrides,
    manualShifts,
    myPartnerShifts,
    partnership,
    partnerDisplayName,
    partnerRotaConfig,
    partnerRotaPatterns,
    partnerShiftTypes,
    partnerManualShifts,
    partnerShifts,
  ]);

  const combinedTrips = useMemo(() => {
    const priv = trips.map((t) => ({
      ...t,
      isShared: false as const,
      isOwner: true,
      addedByName: myFirstName,
    }));
    const sh = sharedTrips.map((t) => ({
      ...t,
      isShared: true as const,
      isOwner: t.addedByUid === uid,
    }));
    return [...priv, ...sh].sort((a, b) => a.startDate.localeCompare(b.startDate));
  }, [trips, sharedTrips, uid, myFirstName]);

  const handleSaveAllowance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline) return;
    setSavingAllowance(true);
    try {
      const parsedHours = Number(alHoursPerDay);
      const validHoursPerDay =
        alHoursPerDay.trim() !== '' && Number.isFinite(parsedHours) && parsedHours >= 0.5 && parsedHours <= 24
          ? Math.round(parsedHours * 100) / 100
          : undefined;

      await saveLeaveAllowance(uid, {
        unit: alUnit,
        annualAllowance: alHasAllowance ? Number(alAnnual) || 0 : 0,
        carriedOver: alHasAllowance ? Number(alCarried) || 0 : 0,
        leaveYearStartMonth: alStartMonth,
        leaveYearStartDay: alStartDay,
        ukRegion: alRegion,
        hasAllowance: alHasAllowance,
        hoursPerLeaveDay: validHoursPerDay,
        leaveCodes: Array.from(new Set([...DEFAULT_LEAVE_CODES, ...alLeaveCodes])),
      });
      setShowAllowanceEditor(false);
      onToast('Leave settings saved.');
    } catch {
      onToast('Could not save leave settings.');
    } finally {
      setSavingAllowance(false);
    }
  };

  const handleSaveQuickHours = async (hoursVal: number) => {
    if (!isOnline || !Number.isFinite(hoursVal) || hoursVal < 0.5 || hoursVal > 24) return;
    setSavingQuickHours(true);
    try {
      const rounded = Math.round(hoursVal * 100) / 100;
      await saveLeaveAllowance(uid, {
        unit: leaveAllowance?.unit ?? 'days',
        annualAllowance: leaveSummary.hasAllowance ? leaveAllowance?.annualAllowance ?? 0 : 0,
        carriedOver: leaveSummary.hasAllowance ? leaveAllowance?.carriedOver ?? 0 : 0,
        leaveYearStartMonth: leaveAllowance?.leaveYearStartMonth ?? 4,
        leaveYearStartDay: leaveAllowance?.leaveYearStartDay ?? 1,
        ukRegion: leaveAllowance?.ukRegion ?? ukRegion,
        hasAllowance: leaveSummary.hasAllowance,
        hoursPerLeaveDay: rounded,
        leaveCodes: getEffectiveLeaveCodes(leaveAllowance),
      });
      setQuickHoursInput('');
      onToast(`Set 1 leave day = ${rounded}h.`);
    } catch {
      onToast('Could not save leave day hours.');
    } finally {
      setSavingQuickHours(false);
    }
  };

  const handleCreateRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline || !reqTitle.trim()) return;
    setSavingReq(true);
    try {
      const amount = Math.max(0.5, Number(reqDaysCount) || 1);
      const hrsPerDay = leaveSummary.hoursPerLeaveDay ?? 8;
      const deductionHours =
        leaveSummary.unit === 'hours' ? amount : Math.round(amount * hrsPerDay * 100) / 100;
      await saveLeaveRequest(uid, {
        title: reqTitle.trim(),
        startDate: reqStartDate,
        endDate: reqEndDate >= reqStartDate ? reqEndDate : reqStartDate,
        deductionAmount: amount,
        deductionHours,
        hoursPerDay: hrsPerDay,
        status: reqStatus,
        note: reqNote.trim(),
        shareWithPartner: Boolean(partnership && reqShare),
      });
      setReqTitle('');
      setReqNote('');
      setReqShare(false);
      setShowRequestForm(false);
      onToast('Leave request saved.');
    } catch {
      onToast('Could not save leave request.');
    } finally {
      setSavingReq(false);
    }
  };

  const handleCreateFromSuggestion = async (suggestionId: string) => {
    const match = leaveSuggestions.find((s) => s.id === suggestionId);
    if (!match || !isOnline) return;
    setCreatingFromSuggestion(suggestionId);
    try {
      const startIso = match.leaveDates[0] ?? match.breakStartDate;
      const endIso = match.leaveDates[match.leaveDates.length - 1] ?? match.breakEndDate;
      const bankNames = match.bankHolidays.map((b) => b.title.replace(' (substitute)', '')).join(', ');
      await saveLeaveRequest(uid, {
        title: bankNames ? `${bankNames} break` : `${match.totalConsecutiveDaysOff}-day break`,
        startDate: startIso,
        endDate: endIso,
        deductionAmount: match.leaveDaysRequired,
        status: 'planned',
        note: `${match.totalConsecutiveDaysOff} days off total (${formatDateRange(match.breakStartDate, match.breakEndDate)})`,
        shareWithPartner: false,
      });
      onToast('Added to your leave requests.');
      onChangeSubTab('leave');
    } catch {
      onToast('Could not save leave request.');
    } finally {
      setCreatingFromSuggestion(null);
    }
  };

  const handleCreateTrip = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline || !tripTitle.trim()) return;
    setSavingTrip(true);
    try {
      const checklist = tripUseStarters
        ? PACKING_STARTERS.map((text) => encodeChecklistItem(false, text))
        : [];
      const payload = {
        title: tripTitle.trim(),
        destination: tripDestination.trim(),
        startDate: tripStartDate,
        endDate: tripEndDate >= tripStartDate ? tripEndDate : tripStartDate,
        notes: tripNotes.trim(),
        checklist,
      };
      if (partnership && tripShareWithPartner) {
        await saveSharedTrip(partnership.pairId, uid, myFirstName, payload);
      } else {
        await saveTrip(uid, payload);
      }
      setTripTitle('');
      setTripDestination('');
      setTripNotes('');
      setTripShareWithPartner(false);
      setShowTripForm(false);
      onToast(partnership && tripShareWithPartner ? 'Shared trip added.' : 'Trip added.');
    } catch {
      onToast('Could not save trip.');
    } finally {
      setSavingTrip(false);
    }
  };

  const handleToggleChecklistItem = async (
    trip: (typeof combinedTrips)[number],
    index: number
  ) => {
    if (!isOnline) return;
    const next = trip.checklist.map((raw, i) => {
      if (i !== index) return raw;
      const item = parseChecklistItem(raw);
      return encodeChecklistItem(!item.done, item.text);
    });
    try {
      if (trip.isShared && partnership) {
        await updateSharedTripChecklist(partnership.pairId, trip.id, next);
      } else {
        await updateTripChecklist(uid, trip.id, next);
      }
    } catch {
      onToast('Could not update checklist.');
    }
  };

  const handleAddChecklistItem = async (trip: (typeof combinedTrips)[number]) => {
    const text = (newItemByTripId[trip.id] ?? '').trim();
    if (!text || !isOnline || trip.checklist.length >= 30) return;
    const next = [...trip.checklist, encodeChecklistItem(false, text)];
    try {
      if (trip.isShared && partnership) {
        await updateSharedTripChecklist(partnership.pairId, trip.id, next);
      } else {
        await updateTripChecklist(uid, trip.id, next);
      }
      setNewItemByTripId((prev) => ({ ...prev, [trip.id]: '' }));
    } catch {
      onToast('Could not add checklist item.');
    }
  };

  const handleRemoveChecklistItem = async (
    trip: (typeof combinedTrips)[number],
    index: number
  ) => {
    if (!isOnline) return;
    const next = trip.checklist.filter((_, i) => i !== index);
    try {
      if (trip.isShared && partnership) {
        await updateSharedTripChecklist(partnership.pairId, trip.id, next);
      } else {
        await updateTripChecklist(uid, trip.id, next);
      }
    } catch {
      onToast('Could not remove item.');
    }
  };

  const handleToggleTripSharing = async (trip: (typeof combinedTrips)[number]) => {
    if (!partnership || !isOnline) return;
    setBusyTripId(trip.id);
    try {
      if (trip.isShared) {
        await unshareTripToPrivate(uid, partnership.pairId, trip);
        onToast(`Moved "${trip.title}" to private.`);
      } else {
        await shareTripWithPartner(uid, partnership.pairId, myFirstName, trip);
        onToast(`Shared "${trip.title}" with ${partnerFirstName}.`);
      }
    } catch {
      onToast('Could not change sharing right now.');
    } finally {
      setBusyTripId(null);
    }
  };

  const denom = Math.max(1, leaveSummary.totalEntitlement);
  const takenPrimary = leaveSummary.unit === 'hours' ? leaveSummary.takenHours : leaveSummary.takenDays;
  const bookedPrimary = leaveSummary.unit === 'hours' ? leaveSummary.bookedHours : leaveSummary.bookedDays;
  const takenPct = leaveSummary.hasAllowance
    ? Math.min(100, Math.max(0, (takenPrimary / denom) * 100))
    : 0;
  const bookedPct = leaveSummary.hasAllowance
    ? Math.min(100 - takenPct, Math.max(0, (bookedPrimary / denom) * 100))
    : 0;
  const pendingPct = leaveSummary.hasAllowance
    ? Math.min(100 - takenPct - bookedPct, Math.max(0, (pendingPrimaryAmount / denom) * 100))
    : 0;

  return (
    <div className="space-y-6">
      {/* ================================================================= */}
      {/* SUB-TAB 1: LEAVE BALANCE, REQUESTS & UK BANK HOLIDAYS             */}
      {/* ================================================================= */}
      {subTab === 'leave' && (
        <div className="space-y-5">
          {/* Leave Balance Card */}
          <section className="rounded-3xl border border-slate-200/80 dark:border-white/[0.08] bg-white/95 dark:bg-[#0F1A2E]/95 p-5 sm:p-6 shadow-sm space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setLeaveYearOffset((v) => v - 1)}
                  aria-label="Previous leave year"
                  className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 dark:border-white/[0.08] flex items-center justify-center text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="text-sm font-medium tabular-nums text-slate-800 dark:text-slate-200 px-1">
                  {leaveSummary.leaveYearLabel}
                </span>
                <button
                  type="button"
                  onClick={() => setLeaveYearOffset((v) => v + 1)}
                  aria-label="Next leave year"
                  className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 dark:border-white/[0.08] flex items-center justify-center text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>

              <button
                type="button"
                onClick={() => setShowAllowanceEditor((v) => !v)}
                className="tap-press min-h-[40px] px-3.5 rounded-xl border border-slate-200 dark:border-white/[0.1] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.05] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Settings2 className="w-3.5 h-3.5 text-amber-500" />
                <span>{showAllowanceEditor ? 'Close' : 'Leave settings'}</span>
              </button>
            </div>

            {/* Taken & Booked summary (always in BOTH days and hours) */}
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-2xl border border-slate-200/80 dark:border-white/[0.07] bg-slate-50/70 dark:bg-[#081020]/70 p-3.5">
                <p className="text-xs text-slate-500 dark:text-slate-400">Leave taken</p>
                <p className="font-display text-2xl sm:text-3xl font-bold tabular-nums text-slate-900 dark:text-white mt-0.5">
                  {formatLeaveAmount(leaveSummary.takenDays, 'days')}
                </p>
                <p className="text-xs font-medium tabular-nums text-teal-700 dark:text-teal-300 mt-0.5">
                  {leaveSummary.hoursPerLeaveDayKnown || leaveSummary.takenHours > 0
                    ? formatLeaveAmount(leaveSummary.takenHours, 'hours')
                    : 'Set day hours below'}
                </p>
              </div>

              <div className="rounded-2xl border border-slate-200/80 dark:border-white/[0.07] bg-slate-50/70 dark:bg-[#081020]/70 p-3.5">
                <p className="text-xs text-slate-500 dark:text-slate-400">Leave booked</p>
                <p className="font-display text-2xl sm:text-3xl font-bold tabular-nums text-slate-900 dark:text-white mt-0.5">
                  {formatLeaveAmount(leaveSummary.bookedDays, 'days')}
                </p>
                <p className="text-xs font-medium tabular-nums text-emerald-700 dark:text-emerald-300 mt-0.5">
                  {leaveSummary.hoursPerLeaveDayKnown || leaveSummary.bookedHours > 0
                    ? formatLeaveAmount(leaveSummary.bookedHours, 'hours')
                    : 'Set day hours below'}
                </p>
              </div>
            </div>

            {/* Pending / Unapproved strip (explicitly excluded from taken/booked) */}
            {leaveSummary.pendingDays > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-dashed border-amber-500/50 bg-amber-50/50 dark:bg-amber-500/[0.07] px-3.5 py-2.5 text-xs">
                <div className="flex items-center gap-2 text-amber-900 dark:text-amber-200 font-medium">
                  <Clock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                  <span>
                    Pending / requested:{' '}
                    <strong className="tabular-nums">
                      {formatLeaveDaysAndHours(
                        leaveSummary.pendingDays,
                        leaveSummary.pendingHours,
                        leaveSummary.hoursPerLeaveDayKnown || leaveSummary.pendingHours > 0
                      )}
                    </strong>
                  </span>
                </div>
                <span className="text-[11px] text-amber-800/80 dark:text-amber-300/80">
                  Not counted as taken until approved
                </span>
              </div>
            )}

            {/* Optional Remaining Allowance */}
            {leaveSummary.hasAllowance ? (
              <div className="space-y-2.5 pt-1">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">Allowance left</p>
                    <p
                      className={`font-display text-3xl sm:text-4xl font-bold tracking-tight tabular-nums mt-0.5 ${
                        remainingBalance < 0
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-slate-900 dark:text-white'
                      }`}
                    >
                      {leaveSummary.remainingDays !== null
                        ? formatLeaveDaysAndHours(
                            leaveSummary.remainingDays,
                            leaveSummary.remainingHours,
                            leaveSummary.remainingHours !== null
                          )
                        : formatLeaveAmount(remainingBalance, leaveSummary.unit)}
                    </p>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    of {formatLeaveAmount(leaveSummary.totalEntitlement, leaveSummary.unit)} allowance
                  </p>
                </div>

                <div className="h-2.5 rounded-full bg-slate-100 dark:bg-white/[0.07] overflow-hidden flex">
                  {takenPct > 0 && (
                    <div style={{ width: `${takenPct}%` }} className="h-full bg-teal-600" />
                  )}
                  {bookedPct > 0 && (
                    <div style={{ width: `${bookedPct}%` }} className="h-full bg-emerald-400" />
                  )}
                  {pendingPct > 0 && (
                    <div style={{ width: `${pendingPct}%` }} className="h-full bg-amber-400/75" />
                  )}
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200/80 dark:border-white/[0.07] bg-slate-50/50 dark:bg-[#081020]/50 px-4 py-3 text-xs">
                <span className="text-slate-600 dark:text-slate-300">
                  No annual allowance set. Add one if you want to see what’s left.
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setAlHasAllowance(true);
                    setShowAllowanceEditor(true);
                  }}
                  className="font-semibold text-amber-600 dark:text-amber-400 hover:underline cursor-pointer"
                >
                  Add allowance (optional)
                </button>
              </div>
            )}

            {/* Inline prompt if hours per leave day is unknown */}
            {!leaveSummary.hoursPerLeaveDayKnown &&
              (leaveSummary.usedDays > 0 || leaveSummary.pendingDays > 0) && (
                <div className="rounded-2xl border border-teal-500/30 bg-teal-500/[0.07] p-3.5 space-y-2">
                  <p className="text-xs font-semibold text-teal-950 dark:text-teal-200">
                    How many hours is 1 leave day?
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {[7.5, 8, 10, 12].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        disabled={savingQuickHours || !isOnline}
                        onClick={() => void handleSaveQuickHours(preset)}
                        className="min-h-[34px] rounded-lg border border-teal-500/30 bg-white dark:bg-[#0F1A2E] px-2.5 text-xs font-semibold tabular-nums text-teal-800 dark:text-teal-200 hover:bg-teal-500 hover:text-slate-950 transition cursor-pointer disabled:opacity-50"
                      >
                        {preset}h
                      </button>
                    ))}
                    <input
                      type="number"
                      step="0.5"
                      min="0.5"
                      max="24"
                      value={quickHoursInput}
                      onChange={(e) => setQuickHoursInput(e.target.value)}
                      placeholder="Custom"
                      className="min-h-[34px] w-20 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#081020] px-2 text-xs tabular-nums text-slate-900 dark:text-white"
                    />
                    <button
                      type="button"
                      disabled={savingQuickHours || !quickHoursInput || !isOnline}
                      onClick={() => void handleSaveQuickHours(Number(quickHoursInput))}
                      className="min-h-[34px] rounded-lg bg-teal-600 px-3 text-xs font-semibold text-white hover:bg-teal-500 disabled:opacity-40 cursor-pointer"
                    >
                      Save
                    </button>
                  </div>
                </div>
              )}

            {showAllowanceEditor && (
              <form
                onSubmit={(e) => void handleSaveAllowance(e)}
                className="pt-4 border-t border-slate-200/70 dark:border-white/[0.07] space-y-4"
              >
                <label className="flex min-h-[36px] items-center gap-2.5 text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={alHasAllowance}
                    onChange={(e) => setAlHasAllowance(e.target.checked)}
                    className="h-4 w-4 accent-amber-500"
                  />
                  <span>Track an annual allowance (optional)</span>
                </label>

                {alHasAllowance && (
                  <>
                    <div className="grid grid-cols-2 gap-2">
                      {(['days', 'hours'] as const).map((u) => (
                        <button
                          key={u}
                          type="button"
                          onClick={() => setAlUnit(u)}
                          className={`min-h-[42px] rounded-xl text-xs font-semibold border cursor-pointer capitalize ${
                            alUnit === u
                              ? 'bg-amber-500 text-slate-950 border-transparent'
                              : 'border-slate-200 dark:border-white/[0.1] text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          Allowance in {u}
                        </button>
                      ))}
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                          Allowance ({alUnit})
                        </label>
                        <input
                          type="number"
                          step="0.5"
                          min={0}
                          max={3000}
                          required
                          value={alAnnual}
                          onChange={(e) => setAlAnnual(e.target.value)}
                          className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#081020] px-3 text-sm tabular-nums text-slate-900 dark:text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                          Carried over
                        </label>
                        <input
                          type="number"
                          step="0.5"
                          min={-500}
                          max={1000}
                          value={alCarried}
                          onChange={(e) => setAlCarried(e.target.value)}
                          className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#081020] px-3 text-sm tabular-nums text-slate-900 dark:text-white"
                        />
                      </div>
                    </div>
                  </>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400 mb-1">
                      <span>Hours in 1 leave day</span>
                      <InfoTip text="Used to convert leave days into hours (and vice versa). Leave blank to infer from your rota." />
                    </label>
                    <input
                      type="number"
                      step="0.5"
                      min={0.5}
                      max={24}
                      value={alHoursPerDay}
                      onChange={(e) => setAlHoursPerDay(e.target.value)}
                      placeholder={
                        leaveSummary.hoursPerLeaveDay
                          ? `${leaveSummary.hoursPerLeaveDay}h (from rota)`
                          : 'e.g. 7.5 or 12'
                      }
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#081020] px-3 text-sm tabular-nums text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400 mb-1">
                      <span>Leave year</span>
                      <InfoTip text="The month your employer resets your annual leave balance (commonly January or April)." />
                    </label>
                    <select
                      value={alStartMonth}
                      onChange={(e) => setAlStartMonth(Number(e.target.value))}
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#081020] px-2.5 text-sm text-slate-900 dark:text-white"
                    >
                      {MONTH_OPTIONS.map((m) => (
                        <option key={m.value} value={m.value}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400 mb-1">
                      <span>UK region</span>
                      <InfoTip text="Used for UK bank holidays and leave maximiser suggestions." />
                    </label>
                    <select
                      value={alRegion}
                      onChange={(e) => setAlRegion(e.target.value as UkBankHolidayRegion)}
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#081020] px-2.5 text-sm text-slate-900 dark:text-white"
                    >
                      {(Object.keys(UK_REGION_LABELS) as UkBankHolidayRegion[]).map((r) => (
                        <option key={r} value={r}>
                          {UK_REGION_LABELS[r]}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Custom annual leave codes for roster upload */}
                <div className="space-y-2">
                  <label className="flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
                    <span>Roster annual leave codes</span>
                    <InfoTip text="Codes recognised as annual leave when uploading a roster screenshot or .ics file. AL is always included." />
                  </label>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {alLeaveCodes.map((code) => (
                      <span
                        key={code}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 px-2.5 py-1 text-xs font-semibold text-emerald-800 dark:text-emerald-300"
                      >
                        <span>{code}</span>
                        {code !== 'AL' && (
                          <button
                            type="button"
                            onClick={() =>
                              setAlLeaveCodes((prev) => prev.filter((c) => c !== code))
                            }
                            aria-label={`Remove ${code}`}
                            className="hover:text-rose-500"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        )}
                      </span>
                    ))}
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={alNewCode}
                      onChange={(e) => setAlNewCode(e.target.value.toUpperCase())}
                      placeholder="Add code (e.g. HOL, A/L)"
                      maxLength={16}
                      className="min-h-[38px] flex-1 rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#081020] px-3 text-xs text-slate-900 dark:text-white"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const clean = normalizeRosterCode(alNewCode);
                        if (clean && !alLeaveCodes.includes(clean)) {
                          setAlLeaveCodes((prev) => [...prev, clean]);
                        }
                        setAlNewCode('');
                      }}
                      className="min-h-[38px] rounded-xl border border-slate-200 dark:border-white/[0.1] px-3 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.06] cursor-pointer"
                    >
                      Add
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={savingAllowance || !isOnline}
                  className="tap-press min-h-[44px] px-5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <Check className="w-4 h-4" />
                  <span>{savingAllowance ? 'Saving…' : 'Save settings'}</span>
                </button>
              </form>
            )}
          </section>

          {/* Leave Requests */}
          <section className="rounded-3xl border border-slate-200/80 dark:border-white/[0.08] bg-white/95 dark:bg-[#0F1A2E]/95 p-5 sm:p-6 shadow-sm space-y-4">
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                <CalendarCheck className="w-4 h-4 text-teal-500" />
                <span>Leave requests</span>
              </h2>
              <button
                type="button"
                disabled={!isOnline}
                onClick={() => setShowRequestForm((v) => !v)}
                className="tap-press min-h-[40px] px-3.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
              >
                <Plus className="w-4 h-4" />
                <span>{showRequestForm ? 'Close' : 'Add request'}</span>
              </button>
            </div>

            {showRequestForm && (
              <form
                onSubmit={(e) => void handleCreateRequest(e)}
                className="rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-slate-50 dark:bg-[#081020] p-4 space-y-3"
              >
                <input
                  type="text"
                  required
                  maxLength={100}
                  value={reqTitle}
                  onChange={(e) => setReqTitle(e.target.value)}
                  placeholder="Title (e.g. Summer week off)"
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0F1A2E] px-3.5 text-sm text-slate-900 dark:text-white"
                />

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div>
                    <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                      Start
                    </label>
                    <input
                      type="date"
                      required
                      value={reqStartDate}
                      onChange={(e) => {
                        setReqStartDate(e.target.value);
                        if (reqEndDate < e.target.value) setReqEndDate(e.target.value);
                      }}
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0F1A2E] px-2.5 text-sm tabular-nums text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                      End
                    </label>
                    <input
                      type="date"
                      required
                      min={reqStartDate}
                      value={reqEndDate}
                      onChange={(e) => setReqEndDate(e.target.value)}
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0F1A2E] px-2.5 text-sm tabular-nums text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                      Deduct ({leaveSummary.unit})
                    </label>
                    <input
                      type="number"
                      step="0.5"
                      min={0.5}
                      max={365}
                      value={reqDaysCount}
                      onChange={(e) => setReqDaysCount(e.target.value)}
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0F1A2E] px-3 text-sm tabular-nums text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                      Status
                    </label>
                    <select
                      value={reqStatus}
                      onChange={(e) => setReqStatus(e.target.value as LeaveRequestStatus)}
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0F1A2E] px-2.5 text-sm text-slate-900 dark:text-white"
                    >
                      <option value="planned">Planned</option>
                      <option value="requested">Requested</option>
                      <option value="approved">Approved</option>
                    </select>
                  </div>
                </div>

                <input
                  type="text"
                  maxLength={240}
                  value={reqNote}
                  onChange={(e) => setReqNote(e.target.value)}
                  placeholder="Note (optional)"
                  className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0F1A2E] px-3.5 text-sm text-slate-900 dark:text-white"
                />

                {partnership && (
                  <label className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={reqShare}
                      onChange={(e) => setReqShare(e.target.checked)}
                      className="h-4 w-4 accent-teal-500"
                    />
                    <span>Share dates with {partnerFirstName}</span>
                  </label>
                )}

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={savingReq || !reqTitle.trim()}
                    className="tap-press min-h-[44px] px-5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {savingReq ? 'Saving…' : 'Save request'}
                  </button>
                </div>
              </form>
            )}

            {sortedRequests.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400 py-2">
                No leave requests yet. Add one above, import a roster with AL, or pick from Best Dates.
              </p>
            ) : (
              <div className="space-y-2.5">
                {sortedRequests.map((req) => {
                  const statusMeta = REQUEST_STATUS_STYLES[req.status];
                  const reqDays =
                    req.dates && req.dates.length > 0
                      ? req.dates.length
                      : leaveSummary.unit === 'days'
                        ? req.deductionAmount
                        : Math.round(
                            (req.deductionAmount /
                              (req.hoursPerDay || leaveSummary.hoursPerLeaveDay || 8)) *
                              10
                          ) / 10;
                  const reqHours =
                    typeof req.deductionHours === 'number' && req.deductionHours > 0
                      ? req.deductionHours
                      : leaveSummary.unit === 'hours'
                        ? req.deductionAmount
                        : Math.round(
                            reqDays * (req.hoursPerDay || leaveSummary.hoursPerLeaveDay || 8) * 10
                          ) / 10;

                  return (
                    <div
                      key={req.id}
                      className={`rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${statusMeta.cardCls}`}
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`text-sm font-semibold text-slate-900 dark:text-white ${
                              req.status === 'declined' ? 'line-through' : ''
                            }`}
                          >
                            {req.title}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-semibold ${statusMeta.badgeCls}`}
                          >
                            {req.status === 'approved' ? (
                              <CheckCircle2 className="w-3 h-3" />
                            ) : req.status === 'requested' ? (
                              <Clock className="w-3 h-3" />
                            ) : null}
                            <span>{statusMeta.label}</span>
                          </span>
                          {req.sharedEventId && <SharedBadge />}
                        </div>
                        <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-1">
                          {formatDateRange(req.startDate, req.endDate)} ·{' '}
                          {formatLeaveDaysAndHours(
                            reqDays,
                            reqHours,
                            leaveSummary.hoursPerLeaveDayKnown || Boolean(req.deductionHours)
                          )}
                          {req.note ? ` · ${req.note}` : ''}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <select
                          aria-label={`Status for ${req.title}`}
                          disabled={!isOnline}
                          value={req.status}
                          onChange={(e) =>
                            void updateLeaveRequestStatus(
                              uid,
                              req,
                              e.target.value as LeaveRequestStatus
                            )
                          }
                          className="min-h-[38px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#081020] px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200"
                        >
                          <option value="planned">Planned</option>
                          <option value="requested">Requested</option>
                          <option value="approved">Approved</option>
                          <option value="declined">Declined</option>
                        </select>
                        {partnership && (
                          <button
                            type="button"
                            disabled={!isOnline}
                            onClick={() =>
                              void toggleLeaveRequestShared(uid, req, !req.sharedEventId)
                            }
                            aria-label={req.sharedEventId ? 'Stop sharing dates' : 'Share dates'}
                            title={req.sharedEventId ? 'Make private' : `Share with ${partnerFirstName}`}
                            className={`min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl cursor-pointer ${
                              req.sharedEventId
                                ? 'bg-teal-500/12 text-teal-600 dark:text-teal-300'
                                : 'text-slate-400 hover:text-teal-600 dark:hover:text-teal-300'
                            }`}
                          >
                            {req.sharedEventId ? (
                              <Lock className="w-4 h-4" />
                            ) : (
                              <Share2 className="w-4 h-4" />
                            )}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={!isOnline}
                          onClick={() => void deleteLeaveRequest(uid, req)}
                          aria-label={`Delete ${req.title}`}
                          className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 cursor-pointer disabled:opacity-40"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Calendar annual leave days (from Day Sheet or roster upload) */}
            {leaveSummary.entries.filter((e) => e.source === 'override').length > 0 && (
              <div className="pt-3 border-t border-slate-200/70 dark:border-white/[0.06] space-y-2">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Calendar leave days ({leaveSummary.entries.filter((e) => e.source === 'override').length})
                </p>
                <div className="divide-y divide-slate-200/60 dark:divide-white/[0.05]">
                  {leaveSummary.entries
                    .filter((e) => e.source === 'override')
                    .map((entry) => (
                      <div
                        key={entry.date}
                        className="py-2 flex items-center justify-between gap-2 text-xs"
                      >
                        <button
                          type="button"
                          onClick={() => onInspectDate(entry.date)}
                          className="flex flex-wrap items-center gap-1.5 text-left text-slate-700 dark:text-slate-200 hover:text-teal-600 dark:hover:text-teal-400 tabular-nums cursor-pointer"
                        >
                          <span className="font-medium">{formatShortDate(entry.date)}</span>
                          <span
                            className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                              entry.status === 'requested'
                                ? 'border border-dashed border-amber-500/70 bg-amber-500/15 text-amber-800 dark:text-amber-200'
                                : 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300'
                            }`}
                          >
                            {entry.status === 'requested'
                              ? 'Requested'
                              : entry.isTaken
                                ? 'Taken'
                                : 'Booked'}
                          </span>
                          <span className="text-slate-500 dark:text-slate-400">
                            {formatLeaveAmount(entry.hoursEquivalent, 'hours')}
                            {entry.note ? ` · ${entry.note}` : ''}
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={!isOnline}
                          onClick={() => void deleteDayOverride(uid, entry.date)}
                          aria-label={`Remove leave on ${entry.date}`}
                          className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-500 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                </div>
              </div>
            )}
          </section>

          {/* UK Bank Holidays */}
          <section className="rounded-3xl border border-slate-200/80 dark:border-white/[0.08] bg-white/95 dark:bg-[#0F1A2E]/95 p-5 sm:p-6 shadow-sm space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-base sm:text-lg font-semibold text-slate-900 dark:text-white">
                UK bank holidays
              </h2>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                {UK_REGION_LABELS[ukRegion]}
              </span>
            </div>

            <div className="divide-y divide-slate-200/70 dark:divide-white/[0.06]">
              {upcomingBankHolidays.map((bh) => {
                const daysAway = diffDays(todayIso, bh.date);
                return (
                  <div
                    key={bh.date}
                    className="py-2.5 flex items-center justify-between gap-3 text-sm"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-slate-900 dark:text-white truncate">
                        {bh.title}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        {formatShortDate(bh.date)}
                      </p>
                    </div>
                    <span className="text-xs font-medium tabular-nums text-teal-700 dark:text-teal-300 shrink-0">
                      {daysAway === 0
                        ? 'Today'
                        : daysAway === 1
                          ? 'Tomorrow'
                          : `In ${daysAway}d`}
                    </span>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {/* ================================================================= */}
      {/* SUB-TAB 2: BEST DATES (LEAVE MAXIMISER + TIME TOGETHER)           */}
      {/* ================================================================= */}
      {subTab === 'suggestions' && (
        <div className="space-y-5">
          <section className="rounded-3xl border border-slate-200/80 dark:border-white/[0.08] bg-white/95 dark:bg-[#0F1A2E]/95 p-5 sm:p-6 shadow-sm space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-amber-500" />
                  <span>Stretch your leave</span>
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {partnership
                    ? `Combines your rota, UK bank holidays, and ${partnerFirstName}’s off days.`
                    : 'Combines your rota and UK bank holidays for longer breaks.'}
                </p>
              </div>

              <div className="flex items-center gap-1.5">
                <span className="text-xs text-slate-500 dark:text-slate-400 mr-1">Max days:</span>
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setMaxDaysToUse(n)}
                    className={`tap-press min-h-[38px] min-w-[38px] rounded-xl text-xs font-semibold tabular-nums cursor-pointer ${
                      maxDaysToUse === n
                        ? 'bg-amber-500 text-slate-950'
                        : 'bg-slate-100 dark:bg-white/[0.06] text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>

            {leaveSuggestions.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400 py-4">
                Add your shifts or a repeating pattern in Schedule → Setup to see tailored leave
                windows.
              </p>
            ) : (
              <div className="space-y-3">
                {leaveSuggestions.map((s) => (
                  <div
                    key={s.id}
                    className="rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-slate-50/80 dark:bg-[#081020]/70 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-display text-base font-bold text-slate-900 dark:text-white tabular-nums">
                          Book {s.leaveDaysRequired} {s.leaveDaysRequired === 1 ? 'day' : 'days'} →{' '}
                          <span className="text-teal-600 dark:text-teal-400">
                            {s.totalConsecutiveDaysOff} days off
                          </span>
                        </span>
                        {partnership && s.daysTogetherWithPartner > 0 && (
                          <SharedBadge
                            label={`${s.daysTogetherWithPartner}d with ${partnerFirstName}`}
                          />
                        )}
                      </div>
                      <p className="text-xs font-medium text-slate-700 dark:text-slate-200 tabular-nums">
                        {formatDateRange(s.breakStartDate, s.breakEndDate)}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Book: {s.leaveDates.map(formatShortDate).join(', ')}
                        {s.bankHolidays.length > 0
                          ? ` · Includes ${s.bankHolidays.map((b) => b.title.replace(' (substitute)', '')).join(', ')}`
                          : ''}
                      </p>
                    </div>

                    <button
                      type="button"
                      disabled={!isOnline || creatingFromSuggestion === s.id}
                      onClick={() => void handleCreateFromSuggestion(s.id)}
                      className="tap-press min-h-[42px] px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold cursor-pointer disabled:opacity-50 shrink-0"
                    >
                      {creatingFromSuggestion === s.id ? 'Adding…' : 'Plan leave'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* ================================================================= */}
      {/* SUB-TAB 3: TRIPS, COUNTDOWNS & HOLIDAY CHECKLISTS                 */}
      {/* ================================================================= */}
      {subTab === 'trips' && (
        <div className="space-y-5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <Plane className="w-4 h-4 text-teal-500" />
              <span>Trips &amp; checklists</span>
            </h2>
            <button
              type="button"
              disabled={!isOnline}
              onClick={() => setShowTripForm((v) => !v)}
              className="tap-press min-h-[40px] px-3.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
            >
              <Plus className="w-4 h-4" />
              <span>{showTripForm ? 'Close' : 'Add trip'}</span>
            </button>
          </div>

          {showTripForm && (
            <form
              onSubmit={(e) => void handleCreateTrip(e)}
              className="rounded-3xl border border-slate-200/80 dark:border-white/[0.08] bg-white/95 dark:bg-[#0F1A2E]/95 p-5 space-y-3.5 shadow-sm"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  maxLength={100}
                  value={tripTitle}
                  onChange={(e) => setTripTitle(e.target.value)}
                  placeholder="Trip name (e.g. Cornwall week)"
                  className="min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#081020] px-3.5 text-sm text-slate-900 dark:text-white"
                />
                <input
                  type="text"
                  maxLength={100}
                  value={tripDestination}
                  onChange={(e) => setTripDestination(e.target.value)}
                  placeholder="Destination (optional)"
                  className="min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#081020] px-3.5 text-sm text-slate-900 dark:text-white"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                    Departure
                  </label>
                  <input
                    type="date"
                    required
                    value={tripStartDate}
                    onChange={(e) => {
                      setTripStartDate(e.target.value);
                      if (tripEndDate < e.target.value) setTripEndDate(e.target.value);
                    }}
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#081020] px-3 text-sm tabular-nums text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                    Return
                  </label>
                  <input
                    type="date"
                    required
                    min={tripStartDate}
                    value={tripEndDate}
                    onChange={(e) => setTripEndDate(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#081020] px-3 text-sm tabular-nums text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <input
                type="text"
                maxLength={240}
                value={tripNotes}
                onChange={(e) => setTripNotes(e.target.value)}
                placeholder="Flight ref or hotel note (optional)"
                className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#081020] px-3.5 text-sm text-slate-900 dark:text-white"
              />

              <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700 dark:text-slate-200">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={tripUseStarters}
                    onChange={(e) => setTripUseStarters(e.target.checked)}
                    className="h-4 w-4 accent-teal-500"
                  />
                  <span>Add starter packing list</span>
                </label>

                {partnership && (
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={tripShareWithPartner}
                      onChange={(e) => setTripShareWithPartner(e.target.checked)}
                      className="h-4 w-4 accent-teal-500"
                    />
                    <span>Share with {partnerFirstName}</span>
                  </label>
                )}
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={savingTrip || !tripTitle.trim()}
                  className="tap-press min-h-[44px] px-5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-semibold cursor-pointer disabled:opacity-50"
                >
                  {savingTrip ? 'Saving…' : 'Save trip'}
                </button>
              </div>
            </form>
          )}

          {combinedTrips.length === 0 ? (
            <section className="rounded-3xl border border-slate-200/80 dark:border-white/[0.08] bg-white/95 dark:bg-[#0F1A2E]/95 p-6 text-center space-y-2">
              <Luggage className="w-6 h-6 text-slate-400 mx-auto" />
              <p className="text-sm text-slate-600 dark:text-slate-300">
                No trips planned yet. Add a getaway for a countdown and packing checklist.
              </p>
            </section>
          ) : (
            <div className="space-y-4">
              {combinedTrips.map((trip) => {
                const cd = computeTripCountdown(trip, todayIso);
                const items = trip.checklist.map(parseChecklistItem);
                const doneCount = items.filter((i) => i.done).length;
                const pct = items.length > 0 ? Math.round((doneCount / items.length) * 100) : 0;

                return (
                  <section
                    key={`${trip.isShared ? 'sh' : 'pr'}_${trip.id}`}
                    className="rounded-3xl border border-slate-200/80 dark:border-white/[0.08] bg-white/95 dark:bg-[#0F1A2E]/95 p-5 shadow-sm space-y-4"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                            {trip.title}
                          </h3>
                          {trip.isShared && <SharedBadge />}
                        </div>
                        <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span>{formatDateRange(trip.startDate, trip.endDate)}</span>
                          <span>· {cd.nights} {cd.nights === 1 ? 'night' : 'nights'}</span>
                          {trip.destination && (
                            <span className="inline-flex items-center gap-1">
                              · <MapPin className="w-3 h-3" /> {trip.destination}
                            </span>
                          )}
                        </p>
                        {trip.notes && (
                          <p className="text-xs text-slate-600 dark:text-slate-300">{trip.notes}</p>
                        )}
                      </div>

                      <div className="text-right shrink-0">
                        <span
                          className={`font-display text-base font-bold tabular-nums ${
                            cd.status === 'in_progress'
                              ? 'text-teal-600 dark:text-teal-400'
                              : cd.status === 'upcoming'
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-slate-400'
                          }`}
                        >
                          {formatTripCountdownLabel(cd)}
                        </span>
                      </div>
                    </div>

                    {/* Checklist progress + items */}
                    <div className="space-y-2.5 pt-2 border-t border-slate-200/70 dark:border-white/[0.06]">
                      <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        <span>Holiday checklist</span>
                        <span>
                          {doneCount}/{items.length} ready
                        </span>
                      </div>

                      {items.length > 0 && (
                        <div className="h-2 rounded-full bg-slate-100 dark:bg-white/[0.07] overflow-hidden">
                          <div
                            style={{ width: `${pct}%` }}
                            className="h-full bg-teal-500 transition-all duration-300"
                          />
                        </div>
                      )}

                      <div className="space-y-1">
                        {items.map((item, idx) => (
                          <div
                            key={`${trip.id}_item_${idx}`}
                            className="flex items-center justify-between gap-2"
                          >
                            <button
                              type="button"
                              disabled={!isOnline}
                              onClick={() => void handleToggleChecklistItem(trip, idx)}
                              className="flex min-h-[38px] min-w-0 flex-1 items-center gap-2.5 text-left cursor-pointer"
                            >
                              {item.done ? (
                                <CheckCircle2 className="w-4.5 h-4.5 text-teal-500 shrink-0" />
                              ) : (
                                <Circle className="w-4.5 h-4.5 text-slate-400 shrink-0" />
                              )}
                              <span
                                className={`text-sm truncate ${
                                  item.done
                                    ? 'line-through text-slate-400 dark:text-slate-500'
                                    : 'text-slate-800 dark:text-slate-100'
                                }`}
                              >
                                {item.text}
                              </span>
                            </button>
                            <button
                              type="button"
                              disabled={!isOnline}
                              onClick={() => void handleRemoveChecklistItem(trip, idx)}
                              aria-label={`Remove ${item.text}`}
                              className="h-8 w-8 flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-500 cursor-pointer shrink-0"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>

                      {items.length < 30 && (
                        <div className="flex gap-2 pt-1">
                          <input
                            type="text"
                            maxLength={120}
                            value={newItemByTripId[trip.id] ?? ''}
                            onChange={(e) =>
                              setNewItemByTripId((prev) => ({
                                ...prev,
                                [trip.id]: e.target.value,
                              }))
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void handleAddChecklistItem(trip);
                              }
                            }}
                            placeholder="Add checklist item…"
                            className="flex-1 min-h-[40px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#081020] px-3 text-xs text-slate-900 dark:text-white"
                          />
                          <button
                            type="button"
                            disabled={!isOnline || !(newItemByTripId[trip.id] ?? '').trim()}
                            onClick={() => void handleAddChecklistItem(trip)}
                            className="tap-press min-h-[40px] px-3.5 rounded-xl bg-slate-900 dark:bg-white/[0.1] text-white text-xs font-semibold cursor-pointer disabled:opacity-40"
                          >
                            Add
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Footer actions (creator-only share/unshare/delete) */}
                    {trip.isOwner && (
                      <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200/70 dark:border-white/[0.06]">
                        {partnership && (
                          <button
                            type="button"
                            disabled={!isOnline || busyTripId === trip.id}
                            onClick={() => void handleToggleTripSharing(trip)}
                            className="tap-press min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-white/[0.1] text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                          >
                            {trip.isShared ? (
                              <>
                                <Lock className="w-3.5 h-3.5" />
                                <span>Make private</span>
                              </>
                            ) : (
                              <>
                                <Share2 className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                                <span>Share with {partnerFirstName}</span>
                              </>
                            )}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={!isOnline}
                          onClick={() =>
                            void (trip.isShared && partnership
                              ? deleteSharedTrip(partnership.pairId, trip.id)
                              : deleteTrip(uid, trip.id))
                          }
                          aria-label={`Delete ${trip.title}`}
                          className="tap-press min-h-[38px] px-3 rounded-xl text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Delete</span>
                        </button>
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
