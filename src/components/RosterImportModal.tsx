import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CalendarArrowUp,
  Camera,
  Check,
  FileUp,
  Globe,
  Loader2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { auth, formatUserFriendlyError } from '../firebase';
import type {
  DayOverride,
  LeaveAllowanceConfig,
  LeaveRequest,
  PartnerShift,
  RotaConfig,
  RotaPattern,
  RosterCode,
  RosterUncertaintyFlag,
  ShiftCategory,
  ShiftColor,
  ShiftType,
} from '../types';
import {
  clearAllRosterCodes,
  commitRosterImportBatch,
  deleteRosterCode,
  resetLeaveImportRules,
  saveLeaveAllowance,
  saveRosterCode,
} from '../services/firestoreService';
import { parseIcsCalendar } from '../utils/icsParser';
import {
  applyRosterCodeToDraft,
  buildDraftsFromIcs,
  buildDraftsFromScreenshot,
  buildRosterColorGroups,
  DEFAULT_LEAVE_CODES,
  defaultColorForShift,
  getEffectiveLeaveCodes,
  normalizeRosterCode,
  recomputeDraftMatches,
  resolveDraftUtcRange,
  type RawGeminiRosterEntry,
  type RosterDraftItem,
} from '../utils/rosterImport';
import {
  addDays,
  DEFAULT_TIME_ZONE,
  getIsoDateInTimeZone,
} from '../utils/rotaEngine';
import { getShiftColorStyle, SHIFT_COLORS } from '../utils/shiftColors';
import { formatUtcInHomeDateTime } from '../utils/togetherEngine';
import { resolveKnownLeaveDayHours } from '../utils/workAnalytics';

interface Props {
  uid: string;
  homeTimeZone: string;
  existingPartnerShifts: PartnerShift[];
  rosterCodes: RosterCode[];
  dayOverrides?: DayOverride[];
  leaveAllowance?: LeaveAllowanceConfig | null;
  leaveRequests?: LeaveRequest[];
  shiftTypes?: ShiftType[];
  rotaConfig?: RotaConfig | null;
  rotaPatterns?: RotaPattern[];
  initialTab?: 'screenshot' | 'ics' | 'codes';
  onClose: () => void;
  onSaved?: (message: string) => void;
}

const COMMON_TIME_ZONES = [
  'Europe/London',
  'UTC',
  'Europe/Dublin',
  'Europe/Paris',
  'Europe/Madrid',
  'Europe/Amsterdam',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'Asia/Dubai',
  'Asia/Singapore',
  'Australia/Sydney',
];

const UNCERTAINTY_LABELS: Record<RosterUncertaintyFlag, string> = {
  date: 'Check date',
  time: 'Check times',
  timezone: 'Check time zone',
  unknown_code: 'Unknown code',
};

const CATEGORY_OPTIONS: Array<{ value: ShiftCategory; label: string }> = [
  { value: 'day', label: 'Day shift' },
  { value: 'night', label: 'Night shift' },
  { value: 'swing', label: 'Late / swing' },
  { value: 'on_call', label: 'Standby / on call' },
  { value: 'travel', label: 'Trip / away' },
];

const MAX_RAW_GALLERY_BYTES = 25 * 1024 * 1024; // Accept up to 25 MB raw phone gallery photos before downscaling
const MAX_UPLOAD_BYTES = 8 * 1024 * 1024; // Server cap after client-side optimisation

const ALLOWED_IMAGE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/pjpeg',
  'image/webp',
  'image/heic',
  'image/heif',
  'image/heic-sequence',
  'image/heif-sequence',
]);

function normalizeClientImageMime(rawMime: string, fileName: string): string {
  const lower = rawMime.trim().toLowerCase();
  if (lower === 'image/jpg' || lower === 'image/pjpeg') return 'image/jpeg';
  if (lower === 'image/heic-sequence') return 'image/heic';
  if (lower === 'image/heif-sequence') return 'image/heif';
  if (ALLOWED_IMAGE_TYPES.has(lower)) return lower;

  // Fallback to file extension when mobile gallery pickers omit file.type (common on iOS/Android)
  const ext = fileName.toLowerCase().split('.').pop() || '';
  if (ext === 'jpg' || ext === 'jpeg' || ext === 'jfif') return 'image/jpeg';
  if (ext === 'png') return 'image/png';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'heic') return 'image/heic';
  if (ext === 'heif') return 'image/heif';
  if (lower.startsWith('image/')) return lower;
  return '';
}

async function sniffFileImageMime(file: File): Promise<string> {
  try {
    const headerBuf = await file.slice(0, 16).arrayBuffer();
    const b = new Uint8Array(headerBuf);
    if (b.length >= 4 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
      return 'image/png';
    }
    if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
      return 'image/jpeg';
    }
    if (
      b.length >= 12 &&
      String.fromCharCode(b[0], b[1], b[2], b[3]) === 'RIFF' &&
      String.fromCharCode(b[8], b[9], b[10], b[11]) === 'WEBP'
    ) {
      return 'image/webp';
    }
    if (b.length >= 12 && String.fromCharCode(b[4], b[5], b[6], b[7]) === 'ftyp') {
      const brand = String.fromCharCode(b[8], b[9], b[10], b[11]).toLowerCase();
      if (['heic', 'heix', 'hevc', 'hevx'].includes(brand)) return 'image/heic';
      if (['mif1', 'msf1', 'heif', 'heim', 'heis', 'hevm', 'hevs'].includes(brand)) {
        return 'image/heif';
      }
    }
  } catch {
    // Ignore slice errors
  }
  return normalizeClientImageMime(file.type, file.name);
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Could not read the selected photo from your device.'));
    reader.readAsDataURL(file);
  });
}

function renderSourceToJpegBase64(
  source: CanvasImageSource,
  naturalWidth: number,
  naturalHeight: number,
  maxDim: number,
  quality: number
): { base64: string; approxBytes: number } {
  const scale = Math.min(1, maxDim / Math.max(naturalWidth || 1, naturalHeight || 1));
  const targetW = Math.max(1, Math.round(naturalWidth * scale));
  const targetH = Math.max(1, Math.round(naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, targetW, targetH);
  ctx.drawImage(source, 0, 0, targetW, targetH);

  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  const commaIdx = dataUrl.indexOf(',');
  const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  const approxBytes = Math.round((base64.length * 3) / 4);
  return { base64, approxBytes };
}

/**
 * Optimises gallery photos & Retina screenshots in-browser (max 1600px, JPEG)
 * so large 12MP–48MP phone photos shrink cleanly to ~250–500 KB, while falling back
 * to raw HEIC/HEIF bytes when a browser cannot decode HEIC on canvas (Gemini Vision reads HEIC natively).
 */
async function compressScreenshotForScan(
  file: File
): Promise<{ base64: string; mimeType: string; finalBytes: number }> {
  const detectedMime = (await sniffFileImageMime(file)) || 'image/jpeg';
  const serverDirectTypes = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/heic', 'image/heif']);
  const browserDirectTypes = new Set(['image/png', 'image/jpeg', 'image/webp']);

  // Small already-standard images can upload directly; always attempt JPEG conversion for HEIC/HEIF
  if (file.size <= 300 * 1024 && browserDirectTypes.has(detectedMime)) {
    const base64 = await readFileAsBase64(file);
    return { base64, mimeType: detectedMime, finalBytes: file.size };
  }

  const TARGET_OPTIMISED_BYTES = 650 * 1024;

  // Try createImageBitmap first (automatically respects phone EXIF orientation)
  if (typeof createImageBitmap === 'function') {
    let bitmap: ImageBitmap | null = null;
    try {
      bitmap = await createImageBitmap(file);
      let rendered = renderSourceToJpegBase64(bitmap, bitmap.width, bitmap.height, 1280, 0.78);
      if (rendered.approxBytes > TARGET_OPTIMISED_BYTES) {
        rendered = renderSourceToJpegBase64(bitmap, bitmap.width, bitmap.height, 1024, 0.68);
      }
      if (rendered.approxBytes <= MAX_UPLOAD_BYTES) {
        return { base64: rendered.base64, mimeType: 'image/jpeg', finalBytes: rendered.approxBytes };
      }
    } catch {
      // Fall through to HTMLImageElement decoder
    } finally {
      bitmap?.close();
    }
  }

  // HTMLImageElement fallback (works on iOS Safari including HEIC)
  try {
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error('Could not decode image'));
        image.src = objectUrl;
      });

      let rendered = renderSourceToJpegBase64(img, img.naturalWidth, img.naturalHeight, 1280, 0.78);
      if (rendered.approxBytes > TARGET_OPTIMISED_BYTES) {
        rendered = renderSourceToJpegBase64(img, img.naturalWidth, img.naturalHeight, 1024, 0.68);
      }
      if (rendered.approxBytes <= MAX_UPLOAD_BYTES) {
        return { base64: rendered.base64, mimeType: 'image/jpeg', finalBytes: rendered.approxBytes };
      }
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    // Graceful fallback to original bytes (e.g. HEIC on non-Safari browsers)
  }

  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error(
      'That photo could not be resized below 8 MB on this browser. Try a screenshot or smaller photo.'
    );
  }
  if (!serverDirectTypes.has(detectedMime)) {
    throw new Error('Please choose a JPEG, PNG, WebP, or iPhone HEIC photo from your gallery.');
  }
  const base64 = await readFileAsBase64(file);
  return { base64, mimeType: detectedMime, finalBytes: file.size };
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const RosterImportModal: React.FC<Props> = ({
  uid,
  homeTimeZone,
  existingPartnerShifts,
  rosterCodes,
  dayOverrides = [],
  leaveAllowance = null,
  leaveRequests = [],
  shiftTypes = [],
  rotaConfig = null,
  rotaPatterns = [],
  initialTab = 'screenshot',
  onClose,
  onSaved,
}) => {
  const homeTz = homeTimeZone || DEFAULT_TIME_ZONE;
  const todayIso = useMemo(() => getIsoDateInTimeZone(Date.now(), homeTz), [homeTz]);

  const timeZoneOptions = useMemo(() => {
    const set = new Set<string>([homeTz, 'UTC', ...COMMON_TIME_ZONES]);
    return Array.from(set);
  }, [homeTz]);

  const [tab, setTab] = useState<'screenshot' | 'ics' | 'codes'>(initialTab);

  // Screenshot scan state (kept strictly in memory; cleared right after scan & on unmount)
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewThumbUrl, setPreviewThumbUrl] = useState<string | null>(null);
  const [thumbLoadFailed, setThumbLoadFailed] = useState(false);
  const [referenceYearMonth, setReferenceYearMonth] = useState<string>(todayIso.slice(0, 7));
  const [scanTimeZone, setScanTimeZone] = useState<string>(homeTz);
  const [scanning, setScanning] = useState(false);
  const [scanStage, setScanStage] = useState<'idle' | 'optimising' | 'reading' | 'matching'>('idle');
  const [scanElapsedSec, setScanElapsedSec] = useState(0);
  const [scanSizeNote, setScanSizeNote] = useState<string>('');
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanErrorKind, setScanErrorKind] = useState<
    'billing_credits' | 'daily_limit' | 'temporary' | 'other' | null
  >(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const scanAbortRef = useRef<AbortController | null>(null);
  const previewListRef = useRef<HTMLDivElement | null>(null);

  // Calendar (.ics) state
  const [feedUrl, setFeedUrl] = useState('');
  const [fetchingFeed, setFetchingFeed] = useState(false);
  const [icsError, setIcsError] = useState<string | null>(null);

  // Unified editable preview state (NOTHING saved to Firestore until Confirm)
  const [drafts, setDrafts] = useState<RosterDraftItem[]>([]);
  const [previewOriginLabel, setPreviewOriginLabel] = useState<string>('');
  const [importFileName, setImportFileName] = useState<string>('');
  const [detectedHintBanner, setDetectedHintBanner] = useState<string>('');
  const [previewFilter, setPreviewFilter] = useState<'all' | 'review'>('all');
  const [savingImport, setSavingImport] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Annual leave import options & custom leave codes
  const [localLeaveAllowance, setLocalLeaveAllowance] = useState<LeaveAllowanceConfig | null>(
    leaveAllowance
  );
  useEffect(() => {
    setLocalLeaveAllowance(leaveAllowance);
  }, [leaveAllowance]);

  const [newLeaveCodeInput, setNewLeaveCodeInput] = useState('');
  const [savingLeaveCodes, setSavingLeaveCodes] = useState(false);
  const [addLeaveToRequest, setAddLeaveToRequest] = useState(true);
  const [importedLeaveStatus, setImportedLeaveStatus] = useState<'approved' | 'requested'>(
    'approved'
  );
  const [leaveHoursInput, setLeaveHoursInput] = useState<string>('');
  const [editingKnownHours, setEditingKnownHours] = useState(false);

  // Inline "Teach code" state for a preview row
  const [teachingDraftId, setTeachingDraftId] = useState<string | null>(null);
  const [teachCode, setTeachCode] = useState('');
  const [teachLabel, setTeachLabel] = useState('');
  const [teachIsOff, setTeachIsOff] = useState(false);
  const [teachIsAnnualLeave, setTeachIsAnnualLeave] = useState(false);
  const [teachIsAway, setTeachIsAway] = useState(false);
  const [teachStartTime, setTeachStartTime] = useState('07:00');
  const [teachEndTime, setTeachEndTime] = useState('15:00');
  const [teachCategory, setTeachCategory] = useState<ShiftCategory>('day');
  const [teachColor, setTeachColor] = useState<ShiftColor>('sky');
  const [savingTeach, setSavingTeach] = useState(false);
  const [teachError, setTeachError] = useState<string | null>(null);

  // "My roster codes" tab form state
  const [editingCodeId, setEditingCodeId] = useState<string | null>(null);
  const [codeInput, setCodeInput] = useState('');
  const [codeLabelInput, setCodeLabelInput] = useState('');
  const [codeIsOffInput, setCodeIsOffInput] = useState(false);
  const [codeIsAnnualLeaveInput, setCodeIsAnnualLeaveInput] = useState(false);
  const [codeIsAwayInput, setCodeIsAwayInput] = useState(false);
  const [codeStartInput, setCodeStartInput] = useState('07:00');
  const [codeEndInput, setCodeEndInput] = useState('15:00');
  const [codeCategoryInput, setCodeCategoryInput] = useState<ShiftCategory>('day');
  const [codeColorInput, setCodeColorInput] = useState<ShiftColor>('sky');
  const [savingCode, setSavingCode] = useState(false);
  const [codeFormError, setCodeFormError] = useState<string | null>(null);
  const [deletingCodeId, setDeletingCodeId] = useState<string | null>(null);
  const [confirmResetAllRules, setConfirmResetAllRules] = useState(false);
  const [resettingRules, setResettingRules] = useState(false);
  const [rulesHoursInput, setRulesHoursInput] = useState<string>(
    leaveAllowance?.hoursPerLeaveDay ? String(leaveAllowance.hoursPerLeaveDay) : ''
  );
  const [savingRulesHours, setSavingRulesHours] = useState(false);
  const [rulesNotice, setRulesNotice] = useState<string | null>(null);

  // Local mirror of learned codes so inline teaching updates immediately even before snapshot ticks
  const [localCodes, setLocalCodes] = useState<RosterCode[]>(rosterCodes);
  useEffect(() => {
    setLocalCodes(rosterCodes);
  }, [rosterCodes]);

  const effectiveLeaveCodes = useMemo(
    () => getEffectiveLeaveCodes(localLeaveAllowance, localCodes),
    [localLeaveAllowance, localCodes]
  );

  const knownLeaveDayHours = useMemo(
    () =>
      resolveKnownLeaveDayHours({
        allowanceConfig: localLeaveAllowance,
        shiftTypes,
        rotaConfig,
        rotaPatterns,
      }),
    [localLeaveAllowance, shiftTypes, rotaConfig, rotaPatterns]
  );

  useEffect(() => {
    if (knownLeaveDayHours.hours !== null && !editingKnownHours) {
      setLeaveHoursInput(String(knownLeaveDayHours.hours));
    }
  }, [knownLeaveDayHours.hours, editingKnownHours]);

  // Live elapsed timer while scanning so user clearly sees progress
  useEffect(() => {
    if (!scanning) {
      setScanElapsedSec(0);
      return;
    }
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setScanElapsedSec(Math.floor((Date.now() - startedAt) / 1000));
    }, 500);
    return () => window.clearInterval(timer);
  }, [scanning]);

  // Ensure any in-memory file reference, preview object URL, or active scan is dropped on unmount
  useEffect(() => {
    return () => {
      scanAbortRef.current?.abort();
      setSelectedFile(null);
    };
  }, []);

  useEffect(() => {
    setThumbLoadFailed(false);
    if (!selectedFile) {
      setPreviewThumbUrl(null);
      return;
    }
    const url = URL.createObjectURL(selectedFile);
    setPreviewThumbUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [selectedFile]);

  // Re-evaluate duplicate/update matching if existingPartnerShifts/dayOverrides/leaveRequests change while preview is open
  useEffect(() => {
    setDrafts((prev) =>
      prev.length > 0
        ? recomputeDraftMatches(
            prev,
            existingPartnerShifts,
            homeTz,
            false,
            dayOverrides,
            leaveRequests
          )
        : prev
    );
  }, [existingPartnerShifts, dayOverrides, leaveRequests, homeTz]);

  const sortedCodes = useMemo(
    () => [...localCodes].sort((a, b) => a.code.localeCompare(b.code)),
    [localCodes]
  );

  const colorGroups = useMemo(() => buildRosterColorGroups(drafts), [drafts]);

  const parsedLeaveHours = useMemo(() => {
    const n = Number(leaveHoursInput);
    if (!Number.isFinite(n) || n < 0.5 || n > 24) return null;
    return Math.round(n * 100) / 100;
  }, [leaveHoursInput]);

  // Preview statistics & validation
  const previewStats = useMemo(() => {
    let newCount = 0;
    let updatedCount = 0;
    let unchangedCount = 0;
    let offCount = 0;
    let leaveDetectedCount = 0;
    let selectedNewLeaveCount = 0;
    let unchangedLeaveCount = 0;
    let selectedShiftCount = 0;
    let needsReviewCount = 0;
    let selectedActionableCount = 0;
    let selectedInvalidCount = 0;
    let unselectedInvalidCount = 0;
    let selectedUncertainCount = 0;

    for (const d of drafts) {
      if (d.isAnnualLeave) {
        leaveDetectedCount++;
        const validDate = /^\d{4}-\d{2}-\d{2}$/.test(d.startDate);
        const isRowInvalid = !validDate;
        const hasReviewFlag = d.uncertainties.length > 0 || isRowInvalid;
        if (d.matchStatus === 'unchanged') {
          unchangedCount++;
          unchangedLeaveCount++;
        } else {
          newCount++;
        }
        if (hasReviewFlag) needsReviewCount++;
        if (d.selected && d.matchStatus !== 'unchanged') {
          selectedActionableCount++;
          selectedNewLeaveCount++;
          if (isRowInvalid) selectedInvalidCount++;
          if (d.uncertainties.length > 0) selectedUncertainCount++;
        } else if (!d.selected && isRowInvalid) {
          unselectedInvalidCount++;
        }
        continue;
      }

      const range = resolveDraftUtcRange(d);
      const isRowInvalid = !d.isOff && !range.valid;
      const hasReviewFlag = d.uncertainties.length > 0 || isRowInvalid;

      if (d.isOff) {
        offCount++;
      } else if (d.matchStatus === 'new') {
        newCount++;
      } else if (d.matchStatus === 'updated') {
        updatedCount++;
      } else {
        unchangedCount++;
      }

      if (hasReviewFlag) needsReviewCount++;

      if (d.selected && !d.isOff && d.matchStatus !== 'unchanged') {
        selectedActionableCount++;
        selectedShiftCount++;
        if (isRowInvalid) selectedInvalidCount++;
        if (d.uncertainties.length > 0) selectedUncertainCount++;
      } else if (!d.selected && isRowInvalid) {
        unselectedInvalidCount++;
      }
    }

    return {
      newCount,
      updatedCount,
      unchangedCount,
      offCount,
      leaveDetectedCount,
      selectedNewLeaveCount,
      unchangedLeaveCount,
      selectedShiftCount,
      needsReviewCount,
      selectedActionableCount,
      selectedInvalidCount,
      unselectedInvalidCount,
      selectedUncertainCount,
    };
  }, [drafts]);

  const needsLeaveHoursAnswer =
    previewStats.selectedNewLeaveCount > 0 && parsedLeaveHours === null;

  const visibleDrafts = useMemo(() => {
    if (previewFilter === 'review') {
      return drafts.filter((d) => {
        if (d.isAnnualLeave) {
          return d.uncertainties.length > 0 || !/^\d{4}-\d{2}-\d{2}$/.test(d.startDate);
        }
        const range = resolveDraftUtcRange(d);
        return d.uncertainties.length > 0 || (!d.isOff && !range.valid);
      });
    }
    return drafts;
  }, [drafts, previewFilter]);

  const handleAddCustomLeaveCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = normalizeRosterCode(newLeaveCodeInput);
    if (!clean) return;
    if (effectiveLeaveCodes.includes(clean)) {
      setNewLeaveCodeInput('');
      return;
    }
    setSavingLeaveCodes(true);
    try {
      const nextCodes = Array.from(
        new Set([...(localLeaveAllowance?.leaveCodes ?? DEFAULT_LEAVE_CODES), clean])
      );
      await saveLeaveAllowance(uid, {
        unit: localLeaveAllowance?.unit ?? 'days',
        annualAllowance: localLeaveAllowance?.annualAllowance ?? 0,
        carriedOver: localLeaveAllowance?.carriedOver ?? 0,
        leaveYearStartMonth: localLeaveAllowance?.leaveYearStartMonth ?? 4,
        leaveYearStartDay: localLeaveAllowance?.leaveYearStartDay ?? 1,
        hasAllowance: localLeaveAllowance?.hasAllowance ?? Boolean(localLeaveAllowance && localLeaveAllowance.annualAllowance > 0),
        hoursPerLeaveDay: localLeaveAllowance?.hoursPerLeaveDay,
        leaveCodes: nextCodes,
      });
      setLocalLeaveAllowance((prev) => ({
        ownerId: uid,
        unit: prev?.unit ?? 'days',
        annualAllowance: prev?.annualAllowance ?? 0,
        carriedOver: prev?.carriedOver ?? 0,
        leaveYearStartMonth: prev?.leaveYearStartMonth ?? 4,
        leaveYearStartDay: prev?.leaveYearStartDay ?? 1,
        hasAllowance: prev?.hasAllowance ?? Boolean(prev && prev.annualAllowance > 0),
        hoursPerLeaveDay: prev?.hoursPerLeaveDay,
        leaveCodes: nextCodes,
      }));
      setNewLeaveCodeInput('');
    } finally {
      setSavingLeaveCodes(false);
    }
  };

  const handleRemoveCustomLeaveCode = async (codeToRemove: string) => {
    if (codeToRemove === 'AL') return;
    setSavingLeaveCodes(true);
    try {
      const nextCodes = (localLeaveAllowance?.leaveCodes ?? DEFAULT_LEAVE_CODES).filter(
        (c) => normalizeRosterCode(c) !== codeToRemove
      );
      if (!nextCodes.includes('AL')) nextCodes.unshift('AL');
      await saveLeaveAllowance(uid, {
        unit: localLeaveAllowance?.unit ?? 'days',
        annualAllowance: localLeaveAllowance?.annualAllowance ?? 0,
        carriedOver: localLeaveAllowance?.carriedOver ?? 0,
        leaveYearStartMonth: localLeaveAllowance?.leaveYearStartMonth ?? 4,
        leaveYearStartDay: localLeaveAllowance?.leaveYearStartDay ?? 1,
        hasAllowance: localLeaveAllowance?.hasAllowance ?? Boolean(localLeaveAllowance && localLeaveAllowance.annualAllowance > 0),
        hoursPerLeaveDay: localLeaveAllowance?.hoursPerLeaveDay,
        leaveCodes: nextCodes,
      });
      setLocalLeaveAllowance((prev) =>
        prev ? { ...prev, leaveCodes: nextCodes } : prev
      );
    } finally {
      setSavingLeaveCodes(false);
    }
  };

  const handleSelectColorForGroup = (groupDraftIds: string[], color: ShiftColor) => {
    const idSet = new Set(groupDraftIds);
    setDrafts((prev) => {
      const next = prev.map((d) =>
        idSet.has(d.draftId) ? { ...d, color, colorSource: 'user' as const } : d
      );
      return recomputeDraftMatches(
        next,
        existingPartnerShifts,
        homeTz,
        false,
        dayOverrides,
        leaveRequests
      );
    });
  };

  const handleApproveAllUncertain = () => {
    setSaveError(null);
    setDrafts((prev) =>
      prev.map((d) => {
        if (!d.selected || d.uncertainties.length === 0) return d;
        const valid = d.isAnnualLeave
          ? /^\d{4}-\d{2}-\d{2}$/.test(d.startDate)
          : d.isOff || resolveDraftUtcRange(d).valid;
        if (!valid) return d;
        return {
          ...d,
          uncertainties: [],
          uncertaintyNote: '',
        };
      })
    );
  };

  const handleSkipUncertainRows = () => {
    setSaveError(null);
    setDrafts((prev) =>
      prev.map((d) => (d.uncertainties.length > 0 ? { ...d, selected: false } : d))
    );
  };

  const handleSaveRulesLeaveHours = async (e: React.FormEvent) => {
    e.preventDefault();
    const n = Number(rulesHoursInput);
    if (!Number.isFinite(n) || n < 0.5 || n > 24) {
      setCodeFormError('Enter leave day hours between 0.5 and 24.');
      return;
    }
    setCodeFormError(null);
    setSavingRulesHours(true);
    try {
      const rounded = Math.round(n * 100) / 100;
      await saveLeaveAllowance(uid, {
        unit: localLeaveAllowance?.unit ?? 'days',
        annualAllowance: localLeaveAllowance?.annualAllowance ?? 0,
        carriedOver: localLeaveAllowance?.carriedOver ?? 0,
        leaveYearStartMonth: localLeaveAllowance?.leaveYearStartMonth ?? 4,
        leaveYearStartDay: localLeaveAllowance?.leaveYearStartDay ?? 1,
        ukRegion: localLeaveAllowance?.ukRegion ?? 'england-and-wales',
        hasAllowance:
          localLeaveAllowance?.hasAllowance ??
          Boolean(localLeaveAllowance && localLeaveAllowance.annualAllowance > 0),
        hoursPerLeaveDay: rounded,
        leaveCodes: localLeaveAllowance?.leaveCodes ?? effectiveLeaveCodes,
      });
      setLocalLeaveAllowance((prev) => ({
        ownerId: uid,
        unit: prev?.unit ?? 'days',
        annualAllowance: prev?.annualAllowance ?? 0,
        carriedOver: prev?.carriedOver ?? 0,
        leaveYearStartMonth: prev?.leaveYearStartMonth ?? 4,
        leaveYearStartDay: prev?.leaveYearStartDay ?? 1,
        ukRegion: prev?.ukRegion ?? 'england-and-wales',
        hasAllowance: prev?.hasAllowance ?? Boolean(prev && prev.annualAllowance > 0),
        hoursPerLeaveDay: rounded,
        leaveCodes: prev?.leaveCodes ?? effectiveLeaveCodes,
      }));
      setLeaveHoursInput(String(rounded));
      setRulesNotice(`Saved ${rounded}h per leave day.`);
    } catch (err) {
      setCodeFormError(formatUserFriendlyError(err, 'Could not save leave day hours.'));
    } finally {
      setSavingRulesHours(false);
    }
  };

  const handleResetAllLearnedRules = async () => {
    setCodeFormError(null);
    setRulesNotice(null);
    setResettingRules(true);
    try {
      await clearAllRosterCodes(
        uid,
        localCodes.map((c) => c.id)
      );
      await resetLeaveImportRules(uid, localLeaveAllowance);
      setLocalCodes([]);
      setLocalLeaveAllowance((prev) =>
        prev
          ? {
              ...prev,
              leaveCodes: ['AL'],
              hoursPerLeaveDay: undefined,
            }
          : prev
      );
      setRulesHoursInput('');
      setLeaveHoursInput('');
      resetCodeForm();
      setConfirmResetAllRules(false);
      setRulesNotice('All learned shift codes, colours, and custom leave rules have been reset.');
    } catch (err) {
      setCodeFormError(formatUserFriendlyError(err, 'Could not reset learned rules.'));
    } finally {
      setResettingRules(false);
    }
  };

  const handleSelectScreenshotFile = async (file: File | null) => {
    setScanError(null);
    setScanErrorKind(null);
    if (!file) {
      setSelectedFile(null);
      return;
    }
    // Never send .ics calendar files to AI — parse them directly with the local calendar parser!
    if (/\.ics$/i.test(file.name) || file.type === 'text/calendar') {
      setSelectedFile(null);
      setTab('ics');
      if (file.size > 2 * 1024 * 1024) {
        setIcsError('Calendar file is larger than 2 MB.');
        return;
      }
      try {
        const text = await file.text();
        processIcsRawText(text, file.name);
      } catch {
        setIcsError('Could not read the selected calendar file.');
      }
      return;
    }
    if (file.size === 0) {
      setScanError('That photo appears to be empty. Try selecting it again.');
      setSelectedFile(null);
      return;
    }
    if (file.size > MAX_RAW_GALLERY_BYTES) {
      setScanError('Photo is over 25 MB. Try a screenshot or smaller image.');
      setSelectedFile(null);
      return;
    }
    const sniffed = await sniffFileImageMime(file);
    const looksLikeImage =
      Boolean(sniffed) ||
      file.type.startsWith('image/') ||
      /\.(jpe?g|png|webp|heic|heif|jfif|gif|bmp)$/i.test(file.name);
    if (!looksLikeImage) {
      setScanError('Please choose a photo or screenshot from your gallery (JPEG, PNG, WebP, or HEIC).');
      setSelectedFile(null);
      return;
    }
    setSelectedFile(file);
  };

  const handleCancelScan = () => {
    scanAbortRef.current?.abort();
    scanAbortRef.current = null;
    setScanning(false);
    setScanStage('idle');
    setScanSizeNote('');
    setScanError('Scan cancelled. Your photo is still selected below.');
    setScanErrorKind('temporary');
  };

  const handleScanScreenshot = async () => {
    if (!selectedFile) {
      setScanError('Choose a roster screenshot first.');
      setScanErrorKind('other');
      return;
    }
    setScanError(null);
    setScanErrorKind(null);
    setSaveError(null);
    setScanning(true);
    setScanStage('optimising');
    setScanSizeNote('');

    const controller = new AbortController();
    scanAbortRef.current = controller;

    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) {
        setScanError('Please sign in again before scanning a screenshot.');
        setScanErrorKind('other');
        return;
      }

      const originalSize = selectedFile.size;
      const fileName = selectedFile.name;
      const compressed = await compressScreenshotForScan(selectedFile);
      if (controller.signal.aborted) return;

      if (compressed.finalBytes < originalSize) {
        setScanSizeNote(
          `Resized ${formatBytes(originalSize)} → ${formatBytes(compressed.finalBytes)} for faster scan`
        );
      }

      setScanStage('reading');

      const res = await fetch('/api/parse-roster-screenshot', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
          'X-Requested-With': 'ShiftLife-Roster-Import',
        },
        body: JSON.stringify({
          imageBase64: compressed.base64,
          mimeType: compressed.mimeType,
          homeTimeZone: scanTimeZone,
          referenceYearMonth,
          knownCodes: localCodes.map((c) => ({
            code: c.code,
            label: c.label,
            isOff: c.isOff,
            isAnnualLeave: c.isAnnualLeave,
            isAwayFromHome: c.isAwayFromHome,
            startTime: c.startTime,
            endTime: c.endTime,
            shiftCategory: c.shiftCategory,
          })),
          leaveCodes: effectiveLeaveCodes,
        }),
      });

      const data = (await res.json().catch(() => null)) as {
        detectedTimeZoneHint?: string;
        detectedMonthHint?: string;
        entries?: RawGeminiRosterEntry[];
        error?: string;
        errorType?:
          | 'billing_credits'
          | 'daily_limit'
          | 'temporary'
          | 'config'
          | 'invalid_response'
          | 'unknown';
      } | null;

      if (!res.ok || !data) {
        // Keep selectedFile so the user doesn't have to pick their photo again!
        const kind =
          data?.errorType === 'billing_credits' || res.status === 402
            ? 'billing_credits'
            : data?.errorType === 'daily_limit'
              ? 'daily_limit'
              : data?.errorType === 'temporary' ||
                  res.status === 502 ||
                  res.status === 503 ||
                  res.status === 504 ||
                  res.status === 429
                ? 'temporary'
                : 'other';
        setScanErrorKind(kind);
        setScanError(
          data?.error ||
            (res.status === 504 || res.status === 502
              ? 'The AI scanner took too long to respond. Your photo is kept below — tap Try again.'
              : 'Could not read shifts from that screenshot. Your photo is kept below.')
        );
        return;
      }

      setScanStage('matching');

      const rawEntries = Array.isArray(data.entries) ? data.entries : [];
      if (rawEntries.length === 0) {
        setScanErrorKind('other');
        setScanError(
          'No shifts were detected in that image. Your photo is kept — try a clearer crop of your roster table or calendar.'
        );
        return;
      }

      const built = buildDraftsFromScreenshot({
        rawEntries,
        homeTimeZone: scanTimeZone,
        detectedTimeZoneHint: data.detectedTimeZoneHint,
        rosterCodes: localCodes,
        existingPartnerShifts,
        leaveCodes: effectiveLeaveCodes,
        existingDayOverrides: dayOverrides,
        existingLeaveRequests: leaveRequests,
      });

      // Only release the in-memory File reference once the scan has succeeded
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';

      setDrafts(built);
      setImportFileName(fileName || 'Roster screenshot');
      setPreviewOriginLabel(`Screenshot · ${fileName || 'Photo'}`);
      const hintParts: string[] = [];
      if (data.detectedMonthHint) hintParts.push(`Month: ${data.detectedMonthHint}`);
      if (data.detectedTimeZoneHint) {
        hintParts.push(`Detected time zone: ${data.detectedTimeZoneHint}`);
      } else {
        hintParts.push(`Time zone not shown on image — assumed ${scanTimeZone}`);
      }
      setDetectedHintBanner(hintParts.join(' · '));
      setPreviewFilter('all');
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        return;
      }
      setScanErrorKind('temporary');
      setScanError(
        err instanceof Error
          ? `${err.message} Your photo is still selected below.`
          : 'Network error while reading the screenshot. Your photo is still selected below.'
      );
    } finally {
      scanAbortRef.current = null;
      setScanning(false);
      setScanStage('idle');
    }
  };

  const processIcsRawText = (rawText: string, sourceLabel: string) => {
    setIcsError(null);
    setSaveError(null);
    if (!rawText.includes('BEGIN:VCALENDAR')) {
      setIcsError('This does not look like a valid .ics calendar file.');
      return;
    }
    const parsed = parseIcsCalendar(rawText, homeTz);
    if (parsed.entries.length === 0) {
      setIcsError('No valid calendar entries were found in that file.');
      return;
    }

    const built = buildDraftsFromIcs({
      entries: parsed.entries,
      homeTimeZone: homeTz,
      rosterCodes: localCodes,
      existingPartnerShifts,
      leaveCodes: effectiveLeaveCodes,
      existingDayOverrides: dayOverrides,
      existingLeaveRequests: leaveRequests,
    });

    setDrafts(built);
    setImportFileName(sourceLabel);
    setPreviewOriginLabel(`Calendar · ${sourceLabel}`);
    const metaParts: string[] = [`Times shown in ${homeTz}`];
    if (parsed.skippedCancelled > 0) {
      metaParts.push(`${parsed.skippedCancelled} cancelled skipped`);
    }
    if (parsed.skippedInvalid > 0) {
      metaParts.push(`${parsed.skippedInvalid} invalid skipped`);
    }
    setDetectedHintBanner(metaParts.join(' · '));
    setPreviewFilter('all');
  };

  const handleIcsFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIcsError(null);
    if (file.size > 2 * 1024 * 1024) {
      setIcsError('Calendar file is larger than 2 MB.');
      e.target.value = '';
      return;
    }
    try {
      const text = await file.text();
      processIcsRawText(text, file.name);
    } catch {
      setIcsError('Could not read the selected calendar file.');
    } finally {
      e.target.value = '';
    }
  };

  const handleFetchIcsFeed = async (e: React.FormEvent) => {
    e.preventDefault();
    setIcsError(null);
    const trimmed = feedUrl.trim();
    if (!trimmed) {
      setIcsError('Paste an https:// or webcal:// calendar feed link.');
      return;
    }
    setFetchingFeed(true);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) {
        setIcsError('Please sign in again before loading a calendar feed.');
        return;
      }
      const res = await fetch('/api/fetch-ics', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
          'X-Requested-With': 'ShiftLife-Roster-Import',
        },
        body: JSON.stringify({ url: trimmed }),
      });
      const data = (await res.json().catch(() => null)) as {
        icsText?: string;
        error?: string;
      } | null;

      if (!res.ok || !data?.icsText) {
        setIcsError(data?.error || 'Could not load that calendar feed.');
        return;
      }
      processIcsRawText(data.icsText, 'Calendar feed');
    } catch {
      setIcsError('Network error while loading the calendar feed.');
    } finally {
      setFetchingFeed(false);
    }
  };

  const updateDraft = (
    draftId: string,
    updater: (draft: RosterDraftItem) => RosterDraftItem
  ) => {
    setSaveError(null);
    setDrafts((prev) => {
      const next = prev.map((d) => {
        if (d.draftId !== draftId) return d;
        const wasInvalid = d.isAnnualLeave
          ? !/^\d{4}-\d{2}-\d{2}$/.test(d.startDate)
          : !d.isOff && !resolveDraftUtcRange(d).valid;
        const updated = updater(d);
        const range = resolveDraftUtcRange(updated);
        const dateRe = /^\d{4}-\d{2}-\d{2}$/;
        const cleanedUncertainties = updated.uncertainties.filter((flag) => {
          if (flag === 'date' && dateRe.test(updated.startDate) && (updated.isAnnualLeave || dateRe.test(updated.endDate))) {
            return false;
          }
          if (flag === 'time' && (updated.isOff || updated.isAnnualLeave || range.valid)) {
            return false;
          }
          if (flag === 'unknown_code' && updated.isAnnualLeave) {
            return false;
          }
          return true;
        });
        const isNowValid = updated.isAnnualLeave
          ? dateRe.test(updated.startDate)
          : !updated.isOff && range.valid;
        const becameValid = wasInvalid && isNowValid;
        const userExplicitlyChangedSelection = updated.selected !== d.selected;
        return {
          ...updated,
          selected:
            becameValid && !userExplicitlyChangedSelection ? true : updated.selected,
          uncertainties: cleanedUncertainties,
          uncertaintyNote: cleanedUncertainties.length === 0 ? '' : updated.uncertaintyNote,
        };
      });
      return recomputeDraftMatches(
        next,
        existingPartnerShifts,
        homeTz,
        false,
        dayOverrides,
        leaveRequests
      );
    });
  };

  const handleUncheckInvalidRows = () => {
    setSaveError(null);
    setDrafts((prev) =>
      prev.map((d) => {
        if (d.isAnnualLeave) {
          if (d.selected && !/^\d{4}-\d{2}-\d{2}$/.test(d.startDate)) {
            return { ...d, selected: false };
          }
          return d;
        }
        const range = resolveDraftUtcRange(d);
        if (d.selected && !d.isOff && !range.valid) {
          return { ...d, selected: false };
        }
        return d;
      })
    );
  };

  const handleShowFlaggedRows = () => {
    setPreviewFilter('review');
    previewListRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const confirmRowTimeZone = (draftId: string, nextTz?: string) => {
    updateDraft(draftId, (d) => ({
      ...d,
      timeZone: nextTz ?? d.timeZone,
      uncertainties: d.uncertainties.filter((u) => u !== 'timezone'),
    }));
  };

  const removeDraftRow = (draftId: string) => {
    setDrafts((prev) =>
      recomputeDraftMatches(
        prev.filter((d) => d.draftId !== draftId),
        existingPartnerShifts,
        homeTz,
        false,
        dayOverrides,
        leaveRequests
      )
    );
  };

  const handleAddBlankDraft = () => {
    const newId = `draft_manual_${Date.now()}`;
    const extUid = `ss:${todayIso}:${drafts.length}`;
    const blank: RosterDraftItem = {
      draftId: newId,
      source: tab === 'ics' ? 'ics' : 'screenshot',
      rawCode: '',
      label: 'Shift',
      startDate: todayIso,
      startTime: '07:00',
      endDate: todayIso,
      endTime: '15:00',
      timeZone: homeTz,
      kind: 'shift',
      shiftCategory: 'day',
      isOff: false,
      isAnnualLeave: false,
      isAwayFromHome: false,
      color: 'sky',
      uncertainties: [],
      uncertaintyNote: '',
      matchStatus: 'new',
      externalUid: extUid,
      docId: `ss_${Date.now().toString(36)}`,
      selected: true,
    };
    setDrafts((prev) =>
      recomputeDraftMatches(
        [...prev, blank],
        existingPartnerShifts,
        homeTz,
        false,
        dayOverrides,
        leaveRequests
      )
    );
  };

  // Inline "Teach code" workflow
  const openInlineTeach = (draft: RosterDraftItem) => {
    const initialCode = normalizeRosterCode(draft.rawCode || draft.label);
    setTeachingDraftId(draft.draftId);
    setTeachCode(initialCode);
    setTeachLabel(draft.label || initialCode);
    setTeachIsOff(draft.isOff);
    setTeachIsAnnualLeave(Boolean(draft.isAnnualLeave));
    setTeachIsAway(draft.isAwayFromHome);
    setTeachStartTime(draft.startTime || '07:00');
    setTeachEndTime(draft.endTime || '15:00');
    setTeachCategory(draft.shiftCategory === 'off' ? 'day' : draft.shiftCategory);
    setTeachColor(draft.color || defaultColorForShift(draft));
    setTeachError(null);
  };

  const handleSaveInlineTeach = async (e: React.FormEvent) => {
    e.preventDefault();
    setTeachError(null);
    const cleanCode = normalizeRosterCode(teachCode);
    if (!cleanCode) {
      setTeachError('Enter the short code as it appears on your roster (for example, E1 or AL).');
      return;
    }
    if (!teachLabel.trim()) {
      setTeachError('Enter a simple label for this code (for example, Early or Annual Leave).');
      return;
    }

    setSavingTeach(true);
    try {
      const saved = await saveRosterCode(uid, {
        code: cleanCode,
        label: teachLabel.trim(),
        isOff: teachIsOff || teachIsAnnualLeave,
        isAnnualLeave: teachIsAnnualLeave,
        isAwayFromHome: teachIsAnnualLeave ? false : teachIsAway,
        startTime: teachIsOff || teachIsAnnualLeave ? '' : teachStartTime,
        endTime: teachIsOff || teachIsAnnualLeave ? '' : teachEndTime,
        shiftCategory:
          teachIsOff || teachIsAnnualLeave ? 'off' : teachIsAway ? 'travel' : teachCategory,
        color: teachColor,
      });

      setLocalCodes((prev) => {
        const filtered = prev.filter((c) => c.id !== saved.id);
        return [...filtered, saved];
      });

      // Apply the newly taught code to EVERY matching row in the preview
      setDrafts((prev) => {
        const applied = prev.map((d) => {
          const matchesCode =
            normalizeRosterCode(d.rawCode) === cleanCode ||
            d.draftId === teachingDraftId;
          if (!matchesCode) return d;
          return applyRosterCodeToDraft(
            { ...d, rawCode: d.rawCode || cleanCode },
            saved
          );
        });
        return recomputeDraftMatches(
          applied,
          existingPartnerShifts,
          homeTz,
          false,
          dayOverrides,
          leaveRequests
        );
      });

      setTeachingDraftId(null);
    } catch (err) {
      setTeachError(formatUserFriendlyError(err, 'Could not save roster code.'));
    } finally {
      setSavingTeach(false);
    }
  };

  // Standalone "My roster codes" tab CRUD
  const resetCodeForm = () => {
    setEditingCodeId(null);
    setCodeInput('');
    setCodeLabelInput('');
    setCodeIsOffInput(false);
    setCodeIsAnnualLeaveInput(false);
    setCodeIsAwayInput(false);
    setCodeStartInput('07:00');
    setCodeEndInput('15:00');
    setCodeCategoryInput('day');
    setCodeColorInput('sky');
    setCodeFormError(null);
  };

  const startEditingCode = (rc: RosterCode) => {
    setEditingCodeId(rc.id);
    setCodeInput(rc.code);
    setCodeLabelInput(rc.label);
    setCodeIsOffInput(rc.isOff && !rc.isAnnualLeave);
    setCodeIsAnnualLeaveInput(Boolean(rc.isAnnualLeave));
    setCodeIsAwayInput(rc.isAwayFromHome);
    setCodeStartInput(rc.startTime || '07:00');
    setCodeEndInput(rc.endTime || '15:00');
    setCodeCategoryInput(rc.shiftCategory === 'off' ? 'day' : rc.shiftCategory);
    setCodeColorInput(
      rc.color ||
        defaultColorForShift({
          shiftCategory: rc.shiftCategory,
          isAwayFromHome: rc.isAwayFromHome,
          isAnnualLeave: rc.isAnnualLeave,
          label: rc.label,
        })
    );
    setCodeFormError(null);
  };

  const handleSaveCodeFromTab = async (e: React.FormEvent) => {
    e.preventDefault();
    setCodeFormError(null);
    const cleanCode = normalizeRosterCode(codeInput);
    if (!cleanCode) {
      setCodeFormError('Enter a roster code (e.g. E1, N2, AL, OFF).');
      return;
    }
    if (!codeLabelInput.trim()) {
      setCodeFormError('Enter a simple label (e.g. Early, Night, Annual Leave, Off).');
      return;
    }

    setSavingCode(true);
    try {
      const saved = await saveRosterCode(uid, {
        id: editingCodeId || undefined,
        code: cleanCode,
        label: codeLabelInput.trim(),
        isOff: codeIsOffInput || codeIsAnnualLeaveInput,
        isAnnualLeave: codeIsAnnualLeaveInput,
        isAwayFromHome: codeIsAnnualLeaveInput ? false : codeIsAwayInput,
        startTime: codeIsOffInput || codeIsAnnualLeaveInput ? '' : codeStartInput,
        endTime: codeIsOffInput || codeIsAnnualLeaveInput ? '' : codeEndInput,
        shiftCategory:
          codeIsOffInput || codeIsAnnualLeaveInput
            ? 'off'
            : codeIsAwayInput
              ? 'travel'
              : codeCategoryInput,
        color: codeColorInput,
      });

      setLocalCodes((prev) => {
        const filtered = prev.filter((c) => c.id !== saved.id);
        return [...filtered, saved];
      });

      // Also apply immediately to any matching preview rows if a preview is currently loaded
      if (drafts.length > 0) {
        setDrafts((prev) => {
          const applied = prev.map((d) =>
            normalizeRosterCode(d.rawCode) === cleanCode ? applyRosterCodeToDraft(d, saved) : d
          );
          return recomputeDraftMatches(
            applied,
            existingPartnerShifts,
            homeTz,
            false,
            dayOverrides,
            leaveRequests
          );
        });
      }

      resetCodeForm();
    } catch (err) {
      setCodeFormError(formatUserFriendlyError(err, 'Could not save roster code.'));
    } finally {
      setSavingCode(false);
    }
  };

  const handleDeleteCode = async (codeId: string) => {
    setDeletingCodeId(codeId);
    try {
      await deleteRosterCode(uid, codeId);
      setLocalCodes((prev) => prev.filter((c) => c.id !== codeId));
      if (editingCodeId === codeId) resetCodeForm();
    } catch (err) {
      setCodeFormError(formatUserFriendlyError(err, 'Could not delete roster code.'));
    } finally {
      setDeletingCodeId(null);
    }
  };

  const handleConfirmSave = async () => {
    setSaveError(null);
    if (previewStats.selectedInvalidCount > 0) {
      setSaveError(
        `Fix the dates and times on ${previewStats.selectedInvalidCount} selected ${
          previewStats.selectedInvalidCount === 1 ? 'item' : 'items'
        } (or uncheck them) before saving.`
      );
      return;
    }
    if (previewStats.selectedUncertainCount > 0) {
      setSaveError(
        `Please review or approve ${previewStats.selectedUncertainCount} flagged uncertain ${
          previewStats.selectedUncertainCount === 1 ? 'item' : 'items'
        } above (or skip them) before saving.`
      );
      return;
    }
    if (needsLeaveHoursAnswer) {
      setSaveError('Enter the hours in 1 leave day above so annual leave is tracked in days and hours.');
      return;
    }
    if (previewStats.selectedActionableCount === 0) {
      setSaveError('Select at least one new or updated shift or leave day to save.');
      return;
    }

    setSavingImport(true);
    try {
      const hoursPerDay = parsedLeaveHours ?? knownLeaveDayHours.hours ?? 8;

      // Save hoursPerLeaveDay if user provided or updated it during leave import
      if (
        previewStats.selectedNewLeaveCount > 0 &&
        parsedLeaveHours !== null &&
        parsedLeaveHours !== localLeaveAllowance?.hoursPerLeaveDay
      ) {
        await saveLeaveAllowance(uid, {
          unit: localLeaveAllowance?.unit ?? 'days',
          annualAllowance: localLeaveAllowance?.annualAllowance ?? 0,
          carriedOver: localLeaveAllowance?.carriedOver ?? 0,
          leaveYearStartMonth: localLeaveAllowance?.leaveYearStartMonth ?? 4,
          leaveYearStartDay: localLeaveAllowance?.leaveYearStartDay ?? 1,
          hasAllowance:
            localLeaveAllowance?.hasAllowance ??
            Boolean(localLeaveAllowance && localLeaveAllowance.annualAllowance > 0),
          hoursPerLeaveDay: parsedLeaveHours,
          leaveCodes: localLeaveAllowance?.leaveCodes ?? effectiveLeaveCodes,
        });
      }

      const result = await commitRosterImportBatch(uid, drafts, {
        importBatchId: `imp_${Date.now().toString(36)}`,
        importFileName: importFileName || previewOriginLabel || 'Roster import',
        leaveOptions:
          previewStats.selectedNewLeaveCount > 0
            ? {
                createLeaveRequests: addLeaveToRequest,
                leaveStatus: importedLeaveStatus,
                hoursPerLeaveDay: hoursPerDay,
                leaveUnit: localLeaveAllowance?.unit ?? 'days',
                existingDayOverrides: dayOverrides,
                existingLeaveRequests: leaveRequests,
              }
            : undefined,
        colorGroupsToRemember: colorGroups.map((grp) => ({
          persistCode: grp.persistCode,
          label: grp.label,
          startTime: grp.startTime,
          endTime: grp.endTime,
          shiftCategory: grp.shiftCategory,
          isAwayFromHome: grp.isAwayFromHome,
          isAnnualLeave: grp.isAnnualLeave,
          color: grp.color,
        })),
      });

      const parts: string[] = [];
      if (result.created > 0) {
        parts.push(`${result.created} new ${result.created === 1 ? 'shift' : 'shifts'}`);
      }
      if (result.updated > 0) {
        parts.push(`${result.updated} updated`);
      }
      if (result.leaveDaysSaved > 0) {
        parts.push(
          `${result.leaveDaysSaved} annual leave ${
            result.leaveDaysSaved === 1 ? 'day' : 'days'
          } (${importedLeaveStatus})`
        );
      }
      const msg =
        parts.length > 0
          ? `Roster saved: ${parts.join(', ')}.`
          : 'Your schedule was already up to date.';
      onSaved?.(msg);
      onClose();
    } catch (err) {
      setSaveError(formatUserFriendlyError(err, 'Could not save imported roster.'));
    } finally {
      setSavingImport(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/75 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="roster-import-title"
    >
      <div className="flex max-h-[94dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl border border-slate-200/80 bg-[#F4F7FA] text-slate-900 shadow-2xl dark:border-slate-800 dark:bg-[#0E1729] dark:text-slate-100 sm:rounded-3xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200/80 px-5 py-4 dark:border-slate-800/80">
          <div>
            <h2
              id="roster-import-title"
              className="text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-50"
            >
              Import your roster
            </h2>
            <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
              Into your own schedule only · Keeps only times and a simple label · Screenshots are never stored
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close roster import"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-500 transition hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Navigation tabs */}
        <div className="grid grid-cols-3 gap-1.5 border-b border-slate-200/80 bg-slate-100/80 px-4 py-2.5 dark:border-slate-800/80 dark:bg-[#111C31]">
          <button
            type="button"
            onClick={() => setTab('screenshot')}
            className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-medium transition sm:text-sm ${
              tab === 'screenshot'
                ? 'bg-white text-slate-900 shadow-sm dark:bg-[#1A2742] dark:text-slate-50'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <Camera className="h-4 w-4 text-amber-500" />
            <span>Screenshot</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('ics')}
            className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-medium transition sm:text-sm ${
              tab === 'ics'
                ? 'bg-white text-slate-900 shadow-sm dark:bg-[#1A2742] dark:text-slate-50'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <CalendarArrowUp className="h-4 w-4 text-teal-500" />
            <span>Calendar (.ics)</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('codes')}
            className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-medium transition sm:text-sm ${
              tab === 'codes'
                ? 'bg-white text-slate-900 shadow-sm dark:bg-[#1A2742] dark:text-slate-50'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <BookOpen className="h-4 w-4 text-sky-500" />
            <span>Learned ({localCodes.length})</span>
          </button>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {/* TAB 1: SCREENSHOT */}
          {tab === 'screenshot' && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-slate-200/80 bg-white p-4 dark:border-slate-800 dark:bg-[#131F36]">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400">
                    <Sparkles className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                      Upload a screenshot of your roster
                    </p>
                    <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                      We read shift dates, times, and codes into an editable preview. The image is discarded immediately and never saved.
                    </p>
                  </div>
                </div>

                {/* File picker (accept="image/*" without capture opens the gallery cleanly on iOS & Android) */}
                <div className="mt-4">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*,.heic,.heif"
                    onChange={(e) => {
                      const picked = e.target.files?.[0] ?? null;
                      void handleSelectScreenshotFile(picked);
                      // Clear value so picking the same gallery photo again always triggers onChange
                      e.currentTarget.value = '';
                    }}
                    className="sr-only"
                    id="roster-screenshot-file"
                  />
                  <label
                    htmlFor="roster-screenshot-file"
                    className="flex min-h-[92px] cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-slate-50/80 px-4 py-4 text-center transition hover:border-amber-500/70 hover:bg-amber-50/40 dark:border-slate-700 dark:bg-[#0E1729]/60 dark:hover:border-amber-400/60 dark:hover:bg-amber-500/5"
                  >
                    {selectedFile ? (
                      <div className="flex w-full items-center gap-3 text-left">
                        {previewThumbUrl && !thumbLoadFailed ? (
                          <img
                            src={previewThumbUrl}
                            alt="Selected roster photo preview"
                            onError={() => setThumbLoadFailed(true)}
                            className="h-16 w-16 shrink-0 rounded-xl border border-slate-200/80 object-cover dark:border-slate-700"
                          />
                        ) : (
                          <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl border border-slate-200/80 bg-amber-500/10 text-amber-600 dark:border-slate-700 dark:text-amber-400">
                            <Camera className="h-6 w-6" />
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {selectedFile.name || 'Selected gallery photo'}
                          </p>
                          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                            {formatBytes(selectedFile.size)} · Ready to scan · Tap to swap photo
                          </p>
                        </div>
                      </div>
                    ) : (
                      <>
                        <FileUp className="h-5 w-5 text-amber-500" />
                        <div className="mt-1.5">
                          <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                            Choose photo from gallery
                          </p>
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            JPG, PNG, WebP, or iPhone HEIC · Auto-resized before scan
                          </p>
                        </div>
                      </>
                    )}
                  </label>
                </div>

                {/* Month & Time Zone context */}
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block">
                    <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                      Roster month (helps read day numbers)
                    </span>
                    <input
                      type="month"
                      value={referenceYearMonth}
                      onChange={(e) => setReferenceYearMonth(e.target.value)}
                      disabled={scanning}
                      className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm tabular-nums text-slate-900 focus:border-amber-500 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-[#0E1729] dark:text-slate-100"
                    />
                  </label>

                  <label className="block">
                    <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                      Default time zone if not shown
                    </span>
                    <select
                      value={scanTimeZone}
                      onChange={(e) => setScanTimeZone(e.target.value)}
                      disabled={scanning}
                      className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 focus:border-amber-500 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-[#0E1729] dark:text-slate-100"
                    >
                      {timeZoneOptions.map((tzOpt) => (
                        <option key={tzOpt} value={tzOpt}>
                          {tzOpt}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                {localCodes.length > 0 && !scanning && (
                  <p className="mt-3 text-xs text-teal-700 dark:text-teal-300">
                    Using your {localCodes.length} taught roster{' '}
                    {localCodes.length === 1 ? 'code' : 'codes'} to decode abbreviations automatically.
                  </p>
                )}

                {/* Recognised annual leave codes */}
                {!scanning && (
                  <div className="mt-3 rounded-xl border border-slate-200/80 bg-slate-50/80 p-3 dark:border-slate-800 dark:bg-[#0E1729]/60">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        Annual leave codes
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {effectiveLeaveCodes.map((code) => (
                          <span
                            key={code}
                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 px-2 py-0.5 text-xs font-semibold text-emerald-800 dark:text-emerald-300"
                          >
                            <span>{code}</span>
                            {code !== 'AL' && (
                              <button
                                type="button"
                                onClick={() => void handleRemoveCustomLeaveCode(code)}
                                disabled={savingLeaveCodes}
                                aria-label={`Remove leave code ${code}`}
                                className="ml-0.5 text-emerald-700/70 hover:text-rose-600 dark:text-emerald-300/70 dark:hover:text-rose-400"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            )}
                          </span>
                        ))}
                      </div>
                    </div>
                    <form onSubmit={handleAddCustomLeaveCode} className="mt-2 flex items-center gap-2">
                      <input
                        type="text"
                        value={newLeaveCodeInput}
                        onChange={(e) => setNewLeaveCodeInput(e.target.value.toUpperCase())}
                        placeholder="Add leave code (e.g. HOL, A/L)"
                        maxLength={16}
                        className="min-h-[36px] flex-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none dark:border-slate-700 dark:bg-[#131F36] dark:text-slate-100"
                      />
                      <button
                        type="submit"
                        disabled={savingLeaveCodes || !newLeaveCodeInput.trim()}
                        className="min-h-[36px] rounded-lg bg-slate-900 px-3 text-xs font-medium text-white transition hover:bg-slate-800 disabled:opacity-40 dark:bg-slate-700 dark:hover:bg-slate-600"
                      >
                        Add
                      </button>
                    </form>
                  </div>
                )}

                {scanning && (
                  <div
                    role="status"
                    aria-live="polite"
                    className="mt-4 rounded-2xl border border-amber-500/30 bg-amber-500/[0.08] p-4"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <Loader2 className="h-4 w-4 animate-spin text-amber-500" />
                        <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {scanStage === 'optimising'
                            ? 'Optimising screenshot…'
                            : scanStage === 'reading'
                              ? 'Reading dates and shift times…'
                              : 'Matching your roster codes…'}
                        </span>
                      </div>
                      <span className="text-xs font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                        {scanElapsedSec}s
                      </span>
                    </div>

                    {/* Visual step progress bar */}
                    <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-slate-800">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-amber-500 via-amber-400 to-teal-400 transition-all duration-500"
                        style={{
                          width:
                            scanStage === 'optimising'
                              ? '24%'
                              : scanStage === 'reading'
                                ? `${Math.min(86, 40 + scanElapsedSec * 5)}%`
                                : '96%',
                        }}
                      />
                    </div>

                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
                      <span>
                        {scanStage === 'reading' && scanElapsedSec >= 8
                          ? 'Still scanning — retrying automatically or trying backup model if busy…'
                          : scanSizeNote || 'Working on your screenshot — usually takes 3–10 seconds.'}
                      </span>
                      <button
                        type="button"
                        onClick={handleCancelScan}
                        className="min-h-[34px] rounded-lg px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-500/10 dark:text-rose-300"
                      >
                        Cancel scan
                      </button>
                    </div>
                  </div>
                )}

                {scanError && (
                  <div
                    role="alert"
                    className={`mt-3 rounded-xl border px-3.5 py-3 text-xs ${
                      scanErrorKind === 'daily_limit' || scanErrorKind === 'billing_credits'
                        ? 'border-amber-500/30 bg-amber-500/10 text-amber-900 dark:text-amber-200'
                        : 'border-rose-500/25 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                      <div className="min-w-0 flex-1 space-y-1">
                        <p className="font-semibold">
                          {scanErrorKind === 'billing_credits'
                            ? 'AI Studio credits depleted'
                            : scanErrorKind === 'daily_limit'
                              ? 'Daily AI limit reached'
                              : scanErrorKind === 'temporary'
                                ? 'Temporary AI scanner issue'
                                : 'Could not scan photo'}
                        </p>
                        <p className="leading-relaxed">{scanError}</p>
                        <div className="flex flex-wrap items-center gap-2 pt-1.5">
                          {selectedFile && !scanning && (
                            <button
                              type="button"
                              onClick={() => void handleScanScreenshot()}
                              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-white dark:text-slate-950"
                            >
                              <RefreshCw className="h-3.5 w-3.5" />
                              <span>Try again</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setTab('ics')}
                            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-current/25 px-3 text-xs font-medium hover:bg-black/5 dark:hover:bg-white/10"
                          >
                            <CalendarArrowUp className="h-3.5 w-3.5" />
                            <span>Import .ics (no AI needed)</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {!scanning && (
                  <button
                    type="button"
                    onClick={handleScanScreenshot}
                    disabled={!selectedFile}
                    className="tap-press mt-4 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-semibold text-slate-950 shadow-md shadow-amber-500/20 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Sparkles className="h-4 w-4" />
                    <span>{scanError && selectedFile ? 'Try scanning photo again' : 'Read screenshot into preview'}</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: CALENDAR (.ICS) */}
          {tab === 'ics' && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-slate-200/80 bg-white p-4 dark:border-slate-800 dark:bg-[#131F36]">
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  Import a calendar file (.ics)
                </p>
                <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                  Export your roster as an .ics file or paste a read-only calendar feed link. Never asks for an employer login.
                </p>

                <div className="mt-3">
                  <label className="flex min-h-[68px] cursor-pointer items-center justify-center gap-2 rounded-2xl border border-dashed border-slate-300 bg-slate-50/80 px-4 py-3 text-sm font-medium text-slate-800 transition hover:border-teal-500/70 dark:border-slate-700 dark:bg-[#0E1729]/60 dark:text-slate-200">
                    <FileUp className="h-4 w-4 text-teal-500" />
                    <span>Choose .ics calendar file</span>
                    <input
                      type="file"
                      accept=".ics,text/calendar"
                      onChange={handleIcsFileUpload}
                      className="sr-only"
                    />
                  </label>
                </div>

                <form onSubmit={handleFetchIcsFeed} className="mt-4 space-y-2">
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                    Or load a read-only calendar feed link
                  </label>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <input
                      type="url"
                      value={feedUrl}
                      onChange={(e) => setFeedUrl(e.target.value)}
                      placeholder="https://… or webcal://…"
                      className="min-h-[44px] flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-500 focus:outline-none dark:border-slate-700 dark:bg-[#0E1729] dark:text-slate-100"
                    />
                    <button
                      type="submit"
                      disabled={fetchingFeed}
                      className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-4 text-sm font-medium text-white transition hover:bg-slate-800 disabled:opacity-50 dark:bg-slate-700 dark:hover:bg-slate-600"
                    >
                      {fetchingFeed ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <RefreshCw className="h-4 w-4" />
                      )}
                      <span>Load feed</span>
                    </button>
                  </div>
                </form>

                {icsError && (
                  <div className="mt-3 flex items-start gap-2 rounded-xl bg-rose-500/10 px-3 py-2.5 text-xs text-rose-700 dark:text-rose-300">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{icsError}</span>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 3: LEARNED RULES (PRIVATE TO THIS ACCOUNT) */}
          {tab === 'codes' && (
            <div className="space-y-4">
              {/* Learned leave rules card */}
              <div className="rounded-2xl border border-emerald-500/30 bg-white p-4 space-y-3 dark:border-emerald-500/25 dark:bg-[#131F36]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Learned leave rules
                    </h3>
                    <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                      Private to your account. &ldquo;AL&rdquo; is always recognised as annual leave; add any other codes your roster uses.
                    </p>
                  </div>
                </div>

                {/* Recognised leave codes */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {effectiveLeaveCodes.map((code) => (
                      <span
                        key={code}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/12 px-2.5 py-1 text-xs font-semibold text-emerald-900 dark:text-emerald-200"
                      >
                        <span>{code}</span>
                        {code !== 'AL' && (
                          <button
                            type="button"
                            disabled={savingLeaveCodes}
                            onClick={() => void handleRemoveCustomLeaveCode(code)}
                            aria-label={`Remove leave code ${code}`}
                            className="text-emerald-700 hover:text-rose-600 dark:text-emerald-300 dark:hover:text-rose-400"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </span>
                    ))}
                  </div>
                  <form onSubmit={handleAddCustomLeaveCode} className="flex items-center gap-2">
                    <input
                      type="text"
                      value={newLeaveCodeInput}
                      onChange={(e) => setNewLeaveCodeInput(e.target.value.toUpperCase())}
                      placeholder="Add leave code (e.g. HOL, A/L, VAC)"
                      maxLength={24}
                      className="min-h-[40px] flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none dark:border-slate-700 dark:bg-[#0E1729] dark:text-slate-100"
                    />
                    <button
                      type="submit"
                      disabled={savingLeaveCodes || !newLeaveCodeInput.trim()}
                      className="min-h-[40px] rounded-xl bg-emerald-600 px-3.5 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-50"
                    >
                      Add
                    </button>
                  </form>
                </div>

                {/* Learned hours per leave day */}
                <form
                  onSubmit={handleSaveRulesLeaveHours}
                  className="flex flex-wrap items-end gap-2 border-t border-slate-200/70 pt-3 dark:border-slate-800"
                >
                  <label className="min-w-0 flex-1">
                    <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                      Hours in 1 leave day{' '}
                      {localLeaveAllowance?.hoursPerLeaveDay
                        ? `(currently ${localLeaveAllowance.hoursPerLeaveDay}h)`
                        : '(not set — will ask on upload)'}
                    </span>
                    <input
                      type="number"
                      step="0.5"
                      min="0.5"
                      max="24"
                      value={rulesHoursInput}
                      onChange={(e) => setRulesHoursInput(e.target.value)}
                      placeholder="e.g. 7.5, 8, 12"
                      className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs tabular-nums text-slate-900 focus:border-emerald-500 focus:outline-none dark:border-slate-700 dark:bg-[#0E1729] dark:text-slate-100"
                    />
                  </label>
                  <button
                    type="submit"
                    disabled={savingRulesHours || !rulesHoursInput.trim()}
                    className="min-h-[40px] rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3.5 text-xs font-semibold text-emerald-900 hover:bg-emerald-500/25 disabled:opacity-50 dark:text-emerald-200"
                  >
                    {savingRulesHours ? 'Saving…' : 'Save hours'}
                  </button>
                </form>
              </div>

              {rulesNotice && (
                <div className="rounded-xl border border-teal-500/30 bg-teal-500/10 px-3.5 py-2.5 text-xs font-medium text-teal-900 dark:text-teal-200">
                  {rulesNotice}
                </div>
              )}

              <form
                onSubmit={handleSaveCodeFromTab}
                className="rounded-2xl border border-slate-200/80 bg-white p-4 dark:border-slate-800 dark:bg-[#131F36]"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {editingCodeId ? 'Edit learned code' : 'Teach a roster code'}
                  </h3>
                  {editingCodeId && (
                    <button
                      type="button"
                      onClick={resetCodeForm}
                      className="text-xs text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
                    >
                      Cancel edit
                    </button>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                  Private to your account. When a screenshot or calendar shows this code, ShiftLife applies your label and times automatically.
                </p>

                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block">
                    <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                      Roster code
                    </span>
                    <input
                      type="text"
                      value={codeInput}
                      onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
                      placeholder="e.g. E1, N2, SBY, OFF"
                      maxLength={24}
                      className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-[#0E1729] dark:text-slate-100"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                      Simple label
                    </span>
                    <input
                      type="text"
                      value={codeLabelInput}
                      onChange={(e) => setCodeLabelInput(e.target.value)}
                      placeholder="e.g. Early, Night, Standby, Off"
                      maxLength={60}
                      className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-[#0E1729] dark:text-slate-100"
                    />
                  </label>
                </div>

                <div className="mt-3 flex flex-wrap gap-4">
                  <label className="flex min-h-[36px] cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={codeIsAnnualLeaveInput}
                      onChange={(e) => {
                        setCodeIsAnnualLeaveInput(e.target.checked);
                        if (e.target.checked) {
                          setCodeIsOffInput(false);
                          setCodeIsAwayInput(false);
                          setCodeColorInput('emerald');
                          if (!codeLabelInput.trim()) setCodeLabelInput('Annual Leave');
                        }
                      }}
                      className="h-4 w-4 rounded border-slate-400 accent-emerald-500"
                    />
                    <span>Annual leave</span>
                  </label>
                  <label className="flex min-h-[36px] cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={codeIsOffInput}
                      onChange={(e) => {
                        setCodeIsOffInput(e.target.checked);
                        if (e.target.checked) {
                          setCodeIsAwayInput(false);
                          setCodeIsAnnualLeaveInput(false);
                        }
                      }}
                      className="h-4 w-4 rounded border-slate-400 accent-amber-500"
                    />
                    <span>Day off / rest</span>
                  </label>
                  {!codeIsOffInput && !codeIsAnnualLeaveInput && (
                    <label className="flex min-h-[36px] cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={codeIsAwayInput}
                        onChange={(e) => setCodeIsAwayInput(e.target.checked)}
                        className="h-4 w-4 rounded border-slate-400 accent-amber-500"
                      />
                      <span>Away from home (trip / layover)</span>
                    </label>
                  )}
                </div>

                {!codeIsOffInput && !codeIsAnnualLeaveInput && (
                  <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <label className="block">
                      <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                        Default start
                      </span>
                      <input
                        type="time"
                        value={codeStartInput}
                        onChange={(e) => setCodeStartInput(e.target.value)}
                        className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm tabular-nums text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-[#0E1729] dark:text-slate-100"
                      />
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                        Default end
                      </span>
                      <input
                        type="time"
                        value={codeEndInput}
                        onChange={(e) => setCodeEndInput(e.target.value)}
                        className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm tabular-nums text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-[#0E1729] dark:text-slate-100"
                      />
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                        Type
                      </span>
                      <select
                        value={codeIsAwayInput ? 'travel' : codeCategoryInput}
                        onChange={(e) => setCodeCategoryInput(e.target.value as ShiftCategory)}
                        disabled={codeIsAwayInput}
                        className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 focus:border-amber-500 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-[#0E1729] dark:text-slate-100"
                      >
                        {CATEGORY_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                )}

                {/* Colour picker */}
                <div className="mt-3">
                  <span className="mb-1.5 block text-xs font-medium text-slate-600 dark:text-slate-300">
                    Colour ({getShiftColorStyle(codeColorInput).label})
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {SHIFT_COLORS.map((c) => {
                      const active = codeColorInput === c.id;
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => setCodeColorInput(c.id)}
                          aria-label={`Select ${c.label} colour`}
                          className={`flex min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition ${
                            active
                              ? `${c.cellBg} ${c.cellBorder} ${c.codeText} ring-1 ring-current`
                              : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-[#0E1729] dark:text-slate-300'
                          }`}
                        >
                          <span className={`h-2.5 w-2.5 rounded-full ${c.dot}`} />
                          <span>{c.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {codeFormError && (
                  <p className="mt-2 text-xs text-rose-600 dark:text-rose-400">{codeFormError}</p>
                )}

                <button
                  type="submit"
                  disabled={savingCode}
                  className="mt-4 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 text-sm font-semibold text-slate-950 transition hover:bg-amber-400 disabled:opacity-50"
                >
                  {savingCode ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                  <span>{editingCodeId ? 'Update roster code' : 'Save roster code'}</span>
                </button>
              </form>

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Learned shift codes, times &amp; colours ({sortedCodes.length})
                  </h3>
                  {(sortedCodes.length > 0 ||
                    effectiveLeaveCodes.length > 1 ||
                    Boolean(localLeaveAllowance?.hoursPerLeaveDay)) && (
                    <div className="flex items-center gap-1.5">
                      {confirmResetAllRules ? (
                        <>
                          <button
                            type="button"
                            disabled={resettingRules}
                            onClick={() => void handleResetAllLearnedRules()}
                            className="min-h-[32px] rounded-lg bg-rose-600 px-2.5 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
                          >
                            {resettingRules ? 'Resetting…' : 'Confirm reset all'}
                          </button>
                          <button
                            type="button"
                            disabled={resettingRules}
                            onClick={() => setConfirmResetAllRules(false)}
                            className="min-h-[32px] rounded-lg px-2 text-xs text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
                          >
                            Cancel
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmResetAllRules(true)}
                          className="min-h-[32px] rounded-lg px-2.5 text-xs font-medium text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"
                        >
                          Reset learned rules
                        </button>
                      )}
                    </div>
                  )}
                </div>
                {sortedCodes.length === 0 ? (
                  <p className="rounded-2xl border border-slate-200/80 bg-white px-4 py-6 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-[#131F36] dark:text-slate-400">
                    No roster codes saved yet. Add your shorthand codes here, or pick colours in a roster preview to remember them automatically.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {sortedCodes.map((rc) => {
                      const style = getShiftColorStyle(
                        rc.color ||
                          defaultColorForShift({
                            shiftCategory: rc.shiftCategory,
                            isAwayFromHome: rc.isAwayFromHome,
                            isAnnualLeave: rc.isAnnualLeave,
                            label: rc.label,
                          })
                      );
                      return (
                        <div
                          key={rc.id}
                          className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white px-4 py-3 dark:border-slate-800 dark:bg-[#131F36]"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-0.5 text-xs font-semibold tabular-nums ${style.cellBg} ${style.cellBorder} ${style.codeText}`}
                              >
                                <span className={`h-2 w-2 rounded-full ${style.dot}`} />
                                <span>{rc.code}</span>
                              </span>
                              <span className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                                {rc.label}
                              </span>
                              {rc.isAnnualLeave && (
                                <span className="rounded-lg bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-800 dark:text-emerald-300">
                                  Annual leave
                                </span>
                              )}
                            </div>
                            <p className="mt-0.5 text-xs tabular-nums text-slate-500 dark:text-slate-400">
                              {rc.isAnnualLeave
                                ? `Annual leave · ${style.label}`
                                : rc.isOff
                                  ? `Day off / rest · ${style.label}`
                                  : `${rc.startTime || '—'} – ${rc.endTime || '—'}${
                                      rc.isAwayFromHome ? ' · Away from home' : ''
                                    } · ${style.label}`}
                            </p>
                          </div>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => startEditingCode(rc)}
                              className="min-h-[38px] rounded-xl px-3 text-xs font-medium text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteCode(rc.id)}
                              disabled={deletingCodeId === rc.id}
                              aria-label={`Delete code ${rc.code}`}
                              className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-400 transition hover:bg-rose-500/10 hover:text-rose-500"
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
            </div>
          )}

          {/* UNIFIED EDITABLE PREVIEW (shown for Screenshot or .ics) */}
          {tab !== 'codes' && drafts.length > 0 && (
            <div ref={previewListRef} className="space-y-3">
              {/* Reassurance & summary banner */}
              <div className="rounded-2xl border border-teal-500/30 bg-teal-500/10 px-4 py-3 text-xs text-teal-900 dark:text-teal-200">
                <div className="flex items-start gap-2">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-teal-600 dark:text-teal-400" />
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">
                      Nothing has been saved yet · {previewOriginLabel}
                    </p>
                    <p className="mt-0.5 text-teal-800/90 dark:text-teal-300/90">
                      {previewStats.newCount} new · {previewStats.updatedCount} updates ·{' '}
                      {previewStats.unchangedCount} already saved
                      {previewStats.leaveDetectedCount > 0
                        ? ` · ${previewStats.leaveDetectedCount} annual leave`
                        : ''}
                      {previewStats.needsReviewCount > 0
                        ? ` · ${previewStats.needsReviewCount} flagged to review`
                        : ''}
                    </p>
                    {detectedHintBanner && (
                      <p className="mt-0.5 text-teal-800/80 dark:text-teal-300/80">
                        {detectedHintBanner}
                      </p>
                    )}
                  </div>
                </div>
              </div>

              {/* Ask before applying uncertain items */}
              {previewStats.selectedUncertainCount > 0 && previewStats.selectedInvalidCount === 0 && (
                <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-950 dark:text-amber-200 space-y-2.5">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold">
                        Check {previewStats.selectedUncertainCount} uncertain{' '}
                        {previewStats.selectedUncertainCount === 1 ? 'item' : 'items'} before applying
                      </p>
                      <p className="mt-0.5 leading-relaxed opacity-90">
                        Some entries had an assumed time zone, ambiguous date, or unrecognised code. Review them below, approve the assumed values, or skip them so nothing uncertain is saved without your say-so.
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleApproveAllUncertain}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-amber-500 px-3 text-xs font-semibold text-slate-950 hover:bg-amber-400"
                    >
                      <Check className="h-3.5 w-3.5" />
                      <span>Approve &amp; apply assumed values</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleShowFlaggedRows}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-amber-600/30 bg-white/70 px-3 text-xs font-medium text-amber-950 hover:bg-white dark:bg-amber-500/15 dark:text-amber-100"
                    >
                      <span>Review flagged</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleSkipUncertainRows}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl px-2.5 text-xs font-medium text-amber-900 hover:bg-amber-500/15 dark:text-amber-200"
                    >
                      <span>Skip uncertain</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Annual leave detected panel */}
              {previewStats.leaveDetectedCount > 0 && (
                <div className="rounded-2xl border border-emerald-500/35 bg-emerald-500/[0.07] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold text-emerald-950 dark:text-emerald-200">
                        Annual leave detected ({previewStats.leaveDetectedCount}{' '}
                        {previewStats.leaveDetectedCount === 1 ? 'day' : 'days'})
                      </p>
                      <p className="text-xs text-emerald-900/80 dark:text-emerald-300/80">
                        {previewStats.selectedNewLeaveCount > 0
                          ? `${previewStats.selectedNewLeaveCount} new ${
                              previewStats.selectedNewLeaveCount === 1 ? 'day' : 'days'
                            } will be added to Calendar & Time Off.`
                          : 'All detected leave days are already saved — re-uploading will not count them twice.'}
                        {previewStats.unchangedLeaveCount > 0 && previewStats.selectedNewLeaveCount > 0
                          ? ` (${previewStats.unchangedLeaveCount} already saved skipped)`
                          : ''}
                      </p>
                    </div>
                  </div>

                  {previewStats.selectedNewLeaveCount > 0 && (
                    <>
                      {/* Hours in a leave day prompt / display */}
                      <div className="rounded-xl border border-emerald-500/25 bg-white/80 p-3 dark:bg-[#0E1729]/70">
                        {knownLeaveDayHours.hours !== null && !editingKnownHours ? (
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="text-slate-700 dark:text-slate-300">
                              Hours per leave day:{' '}
                              <strong className="tabular-nums text-slate-900 dark:text-white">
                                {parsedLeaveHours ?? knownLeaveDayHours.hours}h
                              </strong>{' '}
                              <span className="text-slate-500 dark:text-slate-400">
                                ({previewStats.selectedNewLeaveCount}d ={' '}
                                {Math.round(
                                  previewStats.selectedNewLeaveCount *
                                    (parsedLeaveHours ?? knownLeaveDayHours.hours) *
                                    10
                                ) / 10}
                                h)
                              </span>
                            </span>
                            <button
                              type="button"
                              onClick={() => setEditingKnownHours(true)}
                              className="font-medium text-emerald-700 hover:underline dark:text-emerald-300"
                            >
                              Change
                            </button>
                          </div>
                        ) : (
                          <div className="space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <label className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                                How many hours is 1 leave day?
                              </label>
                              {knownLeaveDayHours.hours !== null && (
                                <button
                                  type="button"
                                  onClick={() => setEditingKnownHours(false)}
                                  className="text-xs text-slate-500 hover:text-slate-800 dark:text-slate-400"
                                >
                                  Done
                                </button>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {[7.5, 8, 10, 12].map((preset) => (
                                <button
                                  key={preset}
                                  type="button"
                                  onClick={() => setLeaveHoursInput(String(preset))}
                                  className={`min-h-[34px] rounded-lg border px-2.5 text-xs font-medium tabular-nums transition ${
                                    leaveHoursInput === String(preset)
                                      ? 'border-emerald-500 bg-emerald-500 text-slate-950'
                                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-[#131F36] dark:text-slate-200'
                                  }`}
                                >
                                  {preset}h
                                </button>
                              ))}
                              <input
                                type="number"
                                step="0.5"
                                min="0.5"
                                max="24"
                                value={leaveHoursInput}
                                onChange={(e) => setLeaveHoursInput(e.target.value)}
                                placeholder="Hours"
                                className="min-h-[34px] w-24 rounded-lg border border-slate-200 bg-white px-2.5 text-xs tabular-nums text-slate-900 focus:border-emerald-500 focus:outline-none dark:border-slate-700 dark:bg-[#131F36] dark:text-slate-100"
                              />
                            </div>
                            {parsedLeaveHours === null && (
                              <p className="text-[11px] text-amber-700 dark:text-amber-300">
                                Enter a value (0.5–24h) so Time Off shows days and hours accurately.
                              </p>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Add to Leave Request + Approved vs Requested status */}
                      <div className="space-y-2">
                        <label className="flex min-h-[34px] cursor-pointer items-center gap-2 text-xs font-medium text-slate-800 dark:text-slate-200">
                          <input
                            type="checkbox"
                            checked={addLeaveToRequest}
                            onChange={(e) => setAddLeaveToRequest(e.target.checked)}
                            className="h-4 w-4 rounded border-slate-400 accent-emerald-500"
                          />
                          <span>Add imported leave to a Time Off leave request</span>
                        </label>

                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => setImportedLeaveStatus('approved')}
                            className={`flex min-h-[42px] flex-col items-start justify-center rounded-xl border px-3 py-1.5 text-left transition ${
                              importedLeaveStatus === 'approved'
                                ? 'border-emerald-500 bg-emerald-500/15 text-emerald-950 dark:text-emerald-200'
                                : 'border-slate-200 bg-white/70 text-slate-600 dark:border-slate-700 dark:bg-[#0E1729]/60 dark:text-slate-400'
                            }`}
                          >
                            <span className="text-xs font-semibold">Approved</span>
                            <span className="text-[11px] opacity-80">Counts as taken / booked</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setImportedLeaveStatus('requested')}
                            className={`flex min-h-[42px] flex-col items-start justify-center rounded-xl border border-dashed px-3 py-1.5 text-left transition ${
                              importedLeaveStatus === 'requested'
                                ? 'border-amber-500 bg-amber-500/15 text-amber-950 dark:text-amber-200'
                                : 'border-slate-300 bg-white/70 text-slate-600 dark:border-slate-700 dark:bg-[#0E1729]/60 dark:text-slate-400'
                            }`}
                          >
                            <span className="text-xs font-semibold">Requested</span>
                            <span className="text-[11px] opacity-80">Pending · not counted as taken</span>
                          </button>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              )}

              {/* Grouped shift colour coding panel */}
              {colorGroups.length > 0 && (
                <div className="rounded-2xl border border-slate-200/80 bg-white p-4 dark:border-slate-800 dark:bg-[#131F36]">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        Shift colours
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Grouped by code and times · Saved automatically for future uploads
                      </p>
                    </div>
                  </div>
                  <div className="mt-3 space-y-2.5">
                    {colorGroups.map((grp) => {
                      const activeStyle = getShiftColorStyle(grp.color);
                      const timeText = grp.isAnnualLeave
                        ? 'Annual leave'
                        : grp.startTime && grp.endTime
                          ? `${grp.startTime}–${grp.endTime}`
                          : 'Times TBC';
                      return (
                        <div
                          key={grp.groupKey}
                          className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-2.5 dark:border-slate-800 dark:bg-[#0E1729]/60"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                              <span
                                className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-0.5 text-xs font-semibold ${activeStyle.cellBg} ${activeStyle.cellBorder} ${activeStyle.codeText}`}
                              >
                                <span className={`h-2 w-2 rounded-full ${activeStyle.dot}`} />
                                <span>{grp.rawCode || grp.label}</span>
                              </span>
                              {grp.rawCode && grp.label && grp.rawCode !== grp.label && (
                                <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
                                  {grp.label}
                                </span>
                              )}
                              <span className="text-xs tabular-nums text-slate-500 dark:text-slate-400">
                                {timeText} · {grp.count} {grp.count === 1 ? 'day' : 'days'}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5">
                              {grp.colorSource === 'image' && (
                                <span className="rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-300">
                                  Matched from image
                                </span>
                              )}
                              {grp.colorSource === 'learned' && (
                                <span className="rounded-md bg-teal-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-teal-800 dark:text-teal-300">
                                  Remembered
                                </span>
                              )}
                              <span className={`text-xs font-medium ${activeStyle.codeText}`}>
                                {activeStyle.label}
                              </span>
                            </div>
                          </div>
                          <div className="mt-2 flex flex-wrap items-center gap-1.5">
                            {SHIFT_COLORS.map((c) => {
                              const selected = grp.color === c.id;
                              return (
                                <button
                                  key={c.id}
                                  type="button"
                                  onClick={() => handleSelectColorForGroup(grp.draftIds, c.id)}
                                  aria-label={`Set ${grp.label} to ${c.label}`}
                                  title={c.label}
                                  className={`flex min-h-[30px] items-center gap-1 rounded-lg border px-2 text-[11px] font-medium transition ${
                                    selected
                                      ? `${c.cellBg} ${c.cellBorder} ${c.codeText} ring-1 ring-current`
                                      : 'border-slate-200/80 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-[#131F36] dark:text-slate-300'
                                  }`}
                                >
                                  <span className={`h-2.5 w-2.5 rounded-full ${c.dot}`} />
                                  <span>{c.label}</span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Filter + Add row controls */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setPreviewFilter('all')}
                    className={`min-h-[36px] rounded-xl px-3 text-xs font-medium transition ${
                      previewFilter === 'all'
                        ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950'
                        : 'bg-slate-200/70 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    All ({drafts.length})
                  </button>
                  {previewStats.needsReviewCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setPreviewFilter('review')}
                      className={`min-h-[36px] rounded-xl px-3 text-xs font-medium transition ${
                        previewFilter === 'review'
                          ? 'bg-amber-500 text-slate-950'
                          : 'bg-amber-500/15 text-amber-800 hover:bg-amber-500/25 dark:text-amber-300'
                      }`}
                    >
                      Needs review ({previewStats.needsReviewCount})
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleAddBlankDraft}
                    className="flex min-h-[36px] items-center gap-1 rounded-xl bg-slate-200/70 px-3 text-xs font-medium text-slate-700 transition hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add row</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDrafts([]);
                      setPreviewOriginLabel('');
                      setImportFileName('');
                      setDetectedHintBanner('');
                      setSaveError(null);
                    }}
                    className="min-h-[36px] rounded-xl px-2.5 text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
                  >
                    Clear preview
                  </button>
                </div>
              </div>

              {/* Editable draft rows */}
              <div className="space-y-3">
                {visibleDrafts.map((draft) => {
                  const range = resolveDraftUtcRange(draft);
                  const isRowInvalid = draft.isAnnualLeave
                    ? !/^\d{4}-\d{2}-\d{2}$/.test(draft.startDate)
                    : !draft.isOff && !range.valid;
                  const hasFlag = draft.uncertainties.length > 0 || isRowInvalid;
                  const isTeachingThis = teachingDraftId === draft.draftId;
                  const showHomeTimeConversion =
                    !draft.isOff && !draft.isAnnualLeave && range.valid && draft.timeZone !== homeTz;
                  const rowColorStyle = getShiftColorStyle(
                    draft.color || defaultColorForShift(draft)
                  );

                  return (
                    <div
                      key={draft.draftId}
                      className={`rounded-2xl border p-4 transition ${
                        hasFlag
                          ? 'border-amber-500/50 bg-amber-50/40 dark:border-amber-400/40 dark:bg-amber-500/[0.06]'
                          : 'border-slate-200/80 bg-white dark:border-slate-800 dark:bg-[#131F36]'
                      }`}
                    >
                      {/* Top bar: Checkbox, status badge, code badge, delete */}
                      <div className="flex items-start justify-between gap-2">
                        <label className="flex min-h-[36px] cursor-pointer items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={draft.selected}
                            disabled={draft.matchStatus === 'unchanged'}
                            onChange={(e) =>
                              updateDraft(draft.draftId, (d) => ({
                                ...d,
                                selected: e.target.checked,
                              }))
                            }
                            className="h-5 w-5 rounded border-slate-400 accent-amber-500"
                          />
                          <div className="flex flex-wrap items-center gap-1.5">
                            {draft.matchStatus === 'new' && (
                              <span className="rounded-lg bg-teal-500/15 px-2 py-0.5 text-xs font-medium text-teal-800 dark:text-teal-300">
                                New
                              </span>
                            )}
                            {draft.matchStatus === 'updated' && (
                              <span className="rounded-lg bg-amber-500/15 px-2 py-0.5 text-xs font-medium text-amber-800 dark:text-amber-300">
                                Updates {draft.matchedExistingSummary || 'existing shift'}
                              </span>
                            )}
                            {draft.matchStatus === 'unchanged' && (
                              <span className="rounded-lg bg-slate-200/80 px-2 py-0.5 text-xs font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-400">
                                {draft.matchedExistingSummary
                                  ? `Already saved (${draft.matchedExistingSummary})`
                                  : 'Already saved'}
                              </span>
                            )}
                            {draft.isAnnualLeave ? (
                              <span
                                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-xs font-semibold ${
                                  importedLeaveStatus === 'requested'
                                    ? 'border-dashed border-amber-500/60 bg-amber-500/15 text-amber-800 dark:text-amber-200'
                                    : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-800 dark:text-emerald-300'
                                }`}
                              >
                                <span>
                                  Annual Leave · {importedLeaveStatus === 'requested' ? 'Requested' : 'Approved'}
                                </span>
                              </span>
                            ) : !draft.isOff ? (
                              <span
                                className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-0.5 text-xs font-medium ${rowColorStyle.cellBg} ${rowColorStyle.cellBorder} ${rowColorStyle.codeText}`}
                              >
                                <span className={`h-2 w-2 rounded-full ${rowColorStyle.dot}`} />
                                <span>{rowColorStyle.label}</span>
                              </span>
                            ) : null}
                            {draft.rawCode && (
                              <span className="rounded-lg bg-slate-200/70 px-2 py-0.5 text-xs font-semibold tabular-nums text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                                Code: {draft.rawCode}
                              </span>
                            )}
                          </div>
                        </label>

                        <button
                          type="button"
                          onClick={() => removeDraftRow(draft.draftId)}
                          aria-label="Remove row from preview"
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-400 transition hover:bg-rose-500/10 hover:text-rose-500"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>

                      {/* Uncertainty flags & Teach code button */}
                      {hasFlag && (
                        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                          {draft.uncertainties.map((flag) => (
                            <span
                              key={flag}
                              className="inline-flex items-center gap-1 rounded-lg bg-amber-500/20 px-2 py-0.5 text-xs font-medium text-amber-900 dark:text-amber-200"
                            >
                              <AlertTriangle className="h-3 w-3" />
                              <span>
                                {flag === 'unknown_code' && draft.rawCode
                                  ? `Unknown code: ${draft.rawCode}`
                                  : UNCERTAINTY_LABELS[flag]}
                              </span>
                            </span>
                          ))}
                          {isRowInvalid && !draft.uncertainties.includes('time') && (
                            <span className="inline-flex items-center gap-1 rounded-lg bg-rose-500/15 px-2 py-0.5 text-xs font-medium text-rose-700 dark:text-rose-300">
                              <AlertTriangle className="h-3 w-3" />
                              <span>End must be after start</span>
                            </span>
                          )}
                          {draft.uncertainties.includes('timezone') && (
                            <button
                              type="button"
                              onClick={() => confirmRowTimeZone(draft.draftId)}
                              className="rounded-lg bg-slate-900/10 px-2 py-0.5 text-xs font-medium text-slate-800 transition hover:bg-slate-900/20 dark:bg-white/10 dark:text-slate-200 dark:hover:bg-white/20"
                            >
                              Confirm {draft.timeZone}
                            </button>
                          )}
                        </div>
                      )}

                      {draft.uncertaintyNote && (
                        <p className="mt-1.5 text-xs text-amber-900/80 dark:text-amber-200/80">
                          {draft.uncertaintyNote}
                        </p>
                      )}

                      {/* Editable fields */}
                      <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        <label className="block">
                          <span className="mb-1 block text-xs text-slate-500 dark:text-slate-400">
                            Simple label
                          </span>
                          <input
                            type="text"
                            value={draft.label}
                            maxLength={100}
                            onChange={(e) =>
                              updateDraft(draft.draftId, (d) => ({ ...d, label: e.target.value }))
                            }
                            className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-[#0E1729] dark:text-slate-100"
                          />
                        </label>

                        <label className="block">
                          <span className="mb-1 block text-xs text-slate-500 dark:text-slate-400">
                            Time zone
                          </span>
                          <select
                            value={draft.timeZone}
                            onChange={(e) => confirmRowTimeZone(draft.draftId, e.target.value)}
                            className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-[#0E1729] dark:text-slate-100"
                          >
                            {!timeZoneOptions.includes(draft.timeZone) && (
                              <option value={draft.timeZone}>{draft.timeZone}</option>
                            )}
                            {timeZoneOptions.map((tzOpt) => (
                              <option key={tzOpt} value={tzOpt}>
                                {tzOpt}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>

                      {/* Off / Annual leave / Away toggles */}
                      <div className="mt-2.5 flex flex-wrap items-center gap-4">
                        <label className="flex min-h-[34px] cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                          <input
                            type="checkbox"
                            checked={Boolean(draft.isAnnualLeave)}
                            onChange={(e) =>
                              updateDraft(draft.draftId, (d) => ({
                                ...d,
                                isAnnualLeave: e.target.checked,
                                isOff: false,
                                isAwayFromHome: false,
                                label: e.target.checked
                                  ? d.label && d.label !== 'Shift'
                                    ? d.label
                                    : 'Annual Leave'
                                  : d.label,
                                shiftCategory: e.target.checked ? 'off' : 'day',
                                color: e.target.checked ? 'emerald' : d.color || 'sky',
                                selected: true,
                              }))
                            }
                            className="h-4 w-4 rounded border-slate-400 accent-emerald-500"
                          />
                          <span>Annual leave</span>
                        </label>

                        <label className="flex min-h-[34px] cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                          <input
                            type="checkbox"
                            checked={draft.isOff}
                            onChange={(e) =>
                              updateDraft(draft.draftId, (d) => ({
                                ...d,
                                isOff: e.target.checked,
                                isAnnualLeave: e.target.checked ? false : d.isAnnualLeave,
                                shiftCategory: e.target.checked ? 'off' : 'day',
                                selected: e.target.checked ? false : true,
                              }))
                            }
                            className="h-4 w-4 rounded border-slate-400 accent-amber-500"
                          />
                          <span>Day off (skip saving)</span>
                        </label>

                        {!draft.isOff && !draft.isAnnualLeave && (
                          <label className="flex min-h-[34px] cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                            <input
                              type="checkbox"
                              checked={draft.isAwayFromHome}
                              onChange={(e) =>
                                updateDraft(draft.draftId, (d) => ({
                                  ...d,
                                  isAwayFromHome: e.target.checked,
                                  kind: e.target.checked ? 'trip' : 'shift',
                                  shiftCategory: e.target.checked ? 'travel' : 'day',
                                }))
                              }
                              className="h-4 w-4 rounded border-slate-400 accent-amber-500"
                            />
                            <span>Away from home</span>
                          </label>
                        )}
                      </div>

                      {/* Dates & Times */}
                      {draft.isAnnualLeave ? (
                        <div className="mt-2.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                          <label className="block">
                            <span className="mb-1 block text-xs text-slate-500 dark:text-slate-400">
                              Leave date
                            </span>
                            <input
                              type="date"
                              value={draft.startDate}
                              onChange={(e) => {
                                const nextDate = e.target.value;
                                updateDraft(draft.draftId, (d) => ({
                                  ...d,
                                  startDate: nextDate,
                                  endDate: nextDate,
                                }));
                              }}
                              className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs tabular-nums text-slate-900 focus:border-emerald-500 focus:outline-none dark:border-slate-700 dark:bg-[#0E1729] dark:text-slate-100"
                            />
                          </label>
                          <div className="flex items-end pb-2 text-xs text-emerald-700 dark:text-emerald-300">
                            Adds to Calendar & Time Off ({parsedLeaveHours ?? knownLeaveDayHours.hours ?? '—'}h)
                          </div>
                        </div>
                      ) : !draft.isOff ? (
                        <div className="mt-2.5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                          <label className="block">
                            <span className="mb-1 block text-xs text-slate-500 dark:text-slate-400">
                              Start date
                            </span>
                            <input
                              type="date"
                              value={draft.startDate}
                              onChange={(e) => {
                                const nextStart = e.target.value;
                                updateDraft(draft.draftId, (d) => ({
                                  ...d,
                                  startDate: nextStart,
                                  endDate:
                                    !d.endDate || d.endDate < nextStart
                                      ? d.endTime && d.startTime && d.endTime <= d.startTime
                                        ? addDays(nextStart, 1)
                                        : nextStart
                                      : d.endDate,
                                }));
                              }}
                              className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs tabular-nums text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-[#0E1729] dark:text-slate-100"
                            />
                          </label>

                          <label className="block">
                            <span className="mb-1 block text-xs text-slate-500 dark:text-slate-400">
                              Start time
                            </span>
                            <input
                              type="time"
                              value={draft.startTime}
                              onChange={(e) => {
                                const nextStartTime = e.target.value;
                                updateDraft(draft.draftId, (d) => ({
                                  ...d,
                                  startTime: nextStartTime,
                                  endDate:
                                    d.startDate &&
                                    nextStartTime &&
                                    d.endTime &&
                                    d.endDate === d.startDate &&
                                    d.endTime <= nextStartTime
                                      ? addDays(d.startDate, 1)
                                      : d.endDate,
                                }));
                              }}
                              className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs tabular-nums text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-[#0E1729] dark:text-slate-100"
                            />
                          </label>

                          <label className="block">
                            <span className="mb-1 block text-xs text-slate-500 dark:text-slate-400">
                              End date
                            </span>
                            <input
                              type="date"
                              value={draft.endDate}
                              onChange={(e) =>
                                updateDraft(draft.draftId, (d) => ({
                                  ...d,
                                  endDate: e.target.value,
                                }))
                              }
                              className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs tabular-nums text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-[#0E1729] dark:text-slate-100"
                            />
                          </label>

                          <label className="block">
                            <span className="mb-1 block text-xs text-slate-500 dark:text-slate-400">
                              End time
                            </span>
                            <input
                              type="time"
                              value={draft.endTime}
                              onChange={(e) => {
                                const nextEndTime = e.target.value;
                                updateDraft(draft.draftId, (d) => ({
                                  ...d,
                                  endTime: nextEndTime,
                                  endDate:
                                    d.startDate &&
                                    d.startTime &&
                                    nextEndTime &&
                                    d.endDate === d.startDate &&
                                    nextEndTime <= d.startTime
                                      ? addDays(d.startDate, 1)
                                      : d.endDate,
                                }));
                              }}
                              className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs tabular-nums text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-[#0E1729] dark:text-slate-100"
                            />
                          </label>
                        </div>
                      ) : null}

                      {/* Converted home time preview + category + Teach code action */}
                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                        {!draft.isOff && !draft.isAnnualLeave ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <select
                              aria-label="Shift type"
                              value={draft.isAwayFromHome ? 'travel' : draft.shiftCategory}
                              disabled={draft.isAwayFromHome}
                              onChange={(e) =>
                                updateDraft(draft.draftId, (d) => ({
                                  ...d,
                                  shiftCategory: e.target.value as ShiftCategory,
                                }))
                              }
                              className="min-h-[34px] rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-700 focus:border-amber-500 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-[#0E1729] dark:text-slate-200"
                            >
                              {CATEGORY_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>

                            {showHomeTimeConversion && (
                              <span className="inline-flex items-center gap-1 text-xs tabular-nums text-teal-700 dark:text-teal-300">
                                <Globe className="h-3.5 w-3.5" />
                                <span>
                                  Home ({homeTz}):{' '}
                                  {formatUtcInHomeDateTime(range.startUtcMs, homeTz)} →{' '}
                                  {formatUtcInHomeDateTime(range.endUtcMs, homeTz)}
                                </span>
                              </span>
                            )}
                          </div>
                        ) : draft.isAnnualLeave ? (
                          <span className="text-xs text-emerald-700 dark:text-emerald-300">
                            Will sync to Calendar and Time Off.
                          </span>
                        ) : (
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            Off days are left open on your calendar.
                          </span>
                        )}

                        <button
                          type="button"
                          onClick={() =>
                            isTeachingThis ? setTeachingDraftId(null) : openInlineTeach(draft)
                          }
                          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl bg-sky-500/15 px-3 text-xs font-medium text-sky-800 transition hover:bg-sky-500/25 dark:text-sky-300"
                        >
                          <BookOpen className="h-3.5 w-3.5" />
                          <span>
                            {draft.rawCode ? `Teach code "${draft.rawCode}"` : 'Teach as roster code'}
                          </span>
                        </button>
                      </div>

                      {/* Inline "Teach code" mini-editor */}
                      {isTeachingThis && (
                        <form
                          onSubmit={handleSaveInlineTeach}
                          className="mt-3 space-y-2.5 rounded-xl border border-sky-500/30 bg-sky-500/[0.07] p-3"
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-semibold text-sky-900 dark:text-sky-200">
                              Save roster code & apply to all matching rows
                            </span>
                            <button
                              type="button"
                              onClick={() => setTeachingDraftId(null)}
                              className="text-xs text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
                            >
                              Cancel
                            </button>
                          </div>

                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            <input
                              type="text"
                              value={teachCode}
                              onChange={(e) => setTeachCode(e.target.value.toUpperCase())}
                              placeholder="Code (e.g. E1)"
                              maxLength={24}
                              className="min-h-[38px] rounded-xl border border-slate-200 bg-white px-3 text-xs font-medium text-slate-900 dark:border-slate-700 dark:bg-[#0E1729] dark:text-slate-100"
                            />
                            <input
                              type="text"
                              value={teachLabel}
                              onChange={(e) => setTeachLabel(e.target.value)}
                              placeholder="Meaning (e.g. Early)"
                              maxLength={60}
                              className="min-h-[38px] rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-900 dark:border-slate-700 dark:bg-[#0E1729] dark:text-slate-100"
                            />
                          </div>

                          <div className="flex flex-wrap items-center gap-3">
                            <label className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300">
                              <input
                                type="checkbox"
                                checked={teachIsAnnualLeave}
                                onChange={(e) => {
                                  setTeachIsAnnualLeave(e.target.checked);
                                  if (e.target.checked) {
                                    setTeachIsOff(false);
                                    setTeachIsAway(false);
                                    setTeachColor('emerald');
                                  }
                                }}
                                className="h-4 w-4 accent-emerald-500"
                              />
                              <span>Annual leave</span>
                            </label>
                            <label className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300">
                              <input
                                type="checkbox"
                                checked={teachIsOff}
                                onChange={(e) => {
                                  setTeachIsOff(e.target.checked);
                                  if (e.target.checked) {
                                    setTeachIsAway(false);
                                    setTeachIsAnnualLeave(false);
                                  }
                                }}
                                className="h-4 w-4 accent-amber-500"
                              />
                              <span>Day off</span>
                            </label>
                            {!teachIsOff && !teachIsAnnualLeave && (
                              <label className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300">
                                <input
                                  type="checkbox"
                                  checked={teachIsAway}
                                  onChange={(e) => setTeachIsAway(e.target.checked)}
                                  className="h-4 w-4 accent-amber-500"
                                />
                                <span>Away from home</span>
                              </label>
                            )}
                          </div>

                          {!teachIsOff && !teachIsAnnualLeave && (
                            <div className="grid grid-cols-3 gap-2">
                              <input
                                type="time"
                                value={teachStartTime}
                                onChange={(e) => setTeachStartTime(e.target.value)}
                                className="min-h-[38px] rounded-xl border border-slate-200 bg-white px-2 text-xs tabular-nums text-slate-900 dark:border-slate-700 dark:bg-[#0E1729] dark:text-slate-100"
                              />
                              <input
                                type="time"
                                value={teachEndTime}
                                onChange={(e) => setTeachEndTime(e.target.value)}
                                className="min-h-[38px] rounded-xl border border-slate-200 bg-white px-2 text-xs tabular-nums text-slate-900 dark:border-slate-700 dark:bg-[#0E1729] dark:text-slate-100"
                              />
                              <select
                                value={teachIsAway ? 'travel' : teachCategory}
                                disabled={teachIsAway}
                                onChange={(e) => setTeachCategory(e.target.value as ShiftCategory)}
                                className="min-h-[38px] rounded-xl border border-slate-200 bg-white px-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-[#0E1729] dark:text-slate-100"
                              >
                                {CATEGORY_OPTIONS.map((opt) => (
                                  <option key={opt.value} value={opt.value}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}

                          <div className="flex flex-wrap items-center gap-1.5">
                            {SHIFT_COLORS.map((c) => {
                              const active = teachColor === c.id;
                              return (
                                <button
                                  key={c.id}
                                  type="button"
                                  onClick={() => setTeachColor(c.id)}
                                  className={`flex min-h-[28px] items-center gap-1 rounded-lg border px-2 text-[11px] font-medium transition ${
                                    active
                                      ? `${c.cellBg} ${c.cellBorder} ${c.codeText} ring-1 ring-current`
                                      : 'border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-[#0E1729] dark:text-slate-300'
                                  }`}
                                >
                                  <span className={`h-2 w-2 rounded-full ${c.dot}`} />
                                  <span>{c.label}</span>
                                </button>
                              );
                            })}
                          </div>

                          {teachError && (
                            <p className="text-xs text-rose-600 dark:text-rose-400">{teachError}</p>
                          )}

                          <button
                            type="submit"
                            disabled={savingTeach}
                            className="flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl bg-sky-600 px-3 text-xs font-semibold text-white transition hover:bg-sky-500 disabled:opacity-50"
                          >
                            {savingTeach ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Check className="h-3.5 w-3.5" />
                            )}
                            <span>Save code & apply to preview</span>
                          </button>
                        </form>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Sticky confirmation footer when preview has items */}
        {tab !== 'codes' && drafts.length > 0 && (
          <div className="border-t border-slate-200/80 bg-white/95 px-5 py-3.5 dark:border-slate-800/80 dark:bg-[#111C31]/95">
            {saveError && (
              <div className="mb-2.5 flex items-start gap-2 rounded-xl bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{saveError}</span>
              </div>
            )}

            {!saveError && previewStats.selectedInvalidCount > 0 && (
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-200">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    {previewStats.selectedInvalidCount} selected{' '}
                    {previewStats.selectedInvalidCount === 1 ? 'shift needs' : 'shifts need'} a
                    valid date and start/end time before saving.
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleShowFlaggedRows}
                    className="rounded-lg bg-rose-500/20 px-2.5 py-1 text-xs font-semibold text-rose-900 transition hover:bg-rose-500/30 dark:text-rose-100"
                  >
                    Show flagged
                  </button>
                  <button
                    type="button"
                    onClick={handleUncheckInvalidRows}
                    className="rounded-lg bg-slate-900/10 px-2.5 py-1 text-xs font-semibold text-slate-900 transition hover:bg-slate-900/20 dark:bg-white/15 dark:text-white dark:hover:bg-white/25"
                  >
                    Skip incomplete
                  </button>
                </div>
              </div>
            )}

            {!saveError &&
              previewStats.selectedInvalidCount === 0 &&
              previewStats.selectedActionableCount === 0 && (
                <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>
                      {previewStats.unselectedInvalidCount > 0
                        ? `${previewStats.unselectedInvalidCount} ${
                            previewStats.unselectedInvalidCount === 1 ? 'row is' : 'rows are'
                          } missing start/end times. Fill in times or tap "Teach code" above so ShiftLife knows when ${
                            previewStats.unselectedInvalidCount === 1 ? 'it runs' : 'they run'
                          }.`
                        : previewStats.unchangedCount > 0 &&
                            previewStats.newCount === 0 &&
                            previewStats.updatedCount === 0
                          ? 'All detected shifts are already saved and up to date on your schedule.'
                          : previewStats.offCount > 0 && previewStats.offCount === drafts.length
                            ? 'All detected rows are marked as days off, so there are no working shifts to save.'
                            : 'Tick at least one shift above to save it to your schedule.'}
                    </span>
                  </div>
                  {previewStats.unselectedInvalidCount > 0 && (
                    <button
                      type="button"
                      onClick={handleShowFlaggedRows}
                      className="rounded-lg bg-amber-500/20 px-2.5 py-1 text-xs font-semibold text-amber-950 transition hover:bg-amber-500/30 dark:text-amber-100"
                    >
                      Show rows needing times
                    </button>
                  )}
                </div>
              )}

            {!saveError &&
              previewStats.selectedInvalidCount === 0 &&
              previewStats.selectedActionableCount > 0 &&
              previewStats.unselectedInvalidCount > 0 && (
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-700 dark:text-amber-300">
                  <span>
                    {previewStats.unselectedInvalidCount} incomplete{' '}
                    {previewStats.unselectedInvalidCount === 1 ? 'row' : 'rows'} (missing times)
                    unchecked — you can save the {previewStats.selectedActionableCount} ready{' '}
                    {previewStats.selectedActionableCount === 1 ? 'shift' : 'shifts'} now or teach
                    their codes above.
                  </span>
                  <button
                    type="button"
                    onClick={handleShowFlaggedRows}
                    className="font-semibold underline underline-offset-2 hover:text-amber-900 dark:hover:text-amber-100"
                  >
                    Review
                  </button>
                </div>
              )}

            {previewStats.selectedUncertainCount > 0 &&
              !saveError &&
              previewStats.selectedInvalidCount === 0 &&
              previewStats.selectedActionableCount > 0 && (
                <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
                  <span>
                    {previewStats.selectedUncertainCount} selected{' '}
                    {previewStats.selectedUncertainCount === 1 ? 'item is' : 'items are'} flagged as
                    uncertain — approve or skip before saving.
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleApproveAllUncertain}
                      className="rounded-lg bg-amber-500 px-2.5 py-1 text-xs font-semibold text-slate-950 hover:bg-amber-400"
                    >
                      Approve flagged
                    </button>
                    <button
                      type="button"
                      onClick={handleSkipUncertainRows}
                      className="rounded-lg bg-slate-900/10 px-2.5 py-1 text-xs font-semibold text-slate-900 hover:bg-slate-900/20 dark:bg-white/15 dark:text-white"
                    >
                      Skip uncertain
                    </button>
                  </div>
                </div>
              )}

            <div className="flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[46px] rounded-xl px-4 text-sm font-medium text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmSave}
                disabled={
                  savingImport ||
                  previewStats.selectedActionableCount === 0 ||
                  previewStats.selectedInvalidCount > 0 ||
                  previewStats.selectedUncertainCount > 0 ||
                  needsLeaveHoursAnswer
                }
                className="flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-xl bg-amber-500 px-5 text-sm font-semibold text-slate-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {savingImport ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Saving to your schedule…</span>
                  </>
                ) : (
                  <>
                    <Check className="h-4 w-4" />
                    <span>
                      {previewStats.selectedShiftCount > 0 && previewStats.selectedNewLeaveCount > 0
                        ? `Confirm & save ${previewStats.selectedShiftCount} ${
                            previewStats.selectedShiftCount === 1 ? 'shift' : 'shifts'
                          } & ${previewStats.selectedNewLeaveCount} leave ${
                            previewStats.selectedNewLeaveCount === 1 ? 'day' : 'days'
                          }`
                        : previewStats.selectedNewLeaveCount > 0
                          ? `Confirm & save ${previewStats.selectedNewLeaveCount} leave ${
                              previewStats.selectedNewLeaveCount === 1 ? 'day' : 'days'
                            }`
                          : `Confirm & save ${previewStats.selectedActionableCount} ${
                              previewStats.selectedActionableCount === 1 ? 'shift' : 'shifts'
                            }`}
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
