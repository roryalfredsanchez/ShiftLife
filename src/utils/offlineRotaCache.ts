import type { DayOverride, ManualShift, RotaConfig, ShiftType } from '../types';

const OFFLINE_CACHE_KEY = 'shiftlife_offline_rota_v1';

export interface OfflineRotaSnapshot {
  uid: string;
  displayName: string;
  shiftTypes: ShiftType[];
  rotaConfig: RotaConfig | null;
  dayOverrides: DayOverride[];
  manualShifts: ManualShift[];
  savedAt: string;
}

export function saveOfflineRotaSnapshot(snapshot: Omit<OfflineRotaSnapshot, 'savedAt'>): void {
  try {
    const cleanTypes: ShiftType[] = snapshot.shiftTypes.map((st) => ({
      id: st.id,
      ownerId: st.ownerId,
      name: st.name,
      code: st.code,
      isOff: st.isOff,
      startTime: st.startTime,
      endTime: st.endTime,
      unpaidBreakMinutes: st.unpaidBreakMinutes,
      color: st.color,
    }));

    const cleanConfig: RotaConfig | null = snapshot.rotaConfig
      ? {
          ownerId: snapshot.rotaConfig.ownerId,
          patternName: snapshot.rotaConfig.patternName,
          cycleStartDate: snapshot.rotaConfig.cycleStartDate,
          cycleDays: [...snapshot.rotaConfig.cycleDays],
          timeZone: snapshot.rotaConfig.timeZone,
        }
      : null;

    const cleanOverrides: DayOverride[] = snapshot.dayOverrides.map((ov) => ({
      id: ov.id,
      ownerId: ov.ownerId,
      date: ov.date,
      overrideType: ov.overrideType,
      shiftTypeId: ov.shiftTypeId,
      customLabel: ov.customLabel,
      startTime: ov.startTime,
      endTime: ov.endTime,
      unpaidBreakMinutes: ov.unpaidBreakMinutes,
      note: ov.note,
    }));

    const cleanManualShifts: ManualShift[] = snapshot.manualShifts.map((ms) => ({
      id: ms.id,
      ownerId: ms.ownerId,
      date: ms.date,
      title: ms.title,
      code: ms.code,
      startTime: ms.startTime,
      endTime: ms.endTime,
      unpaidBreakMinutes: ms.unpaidBreakMinutes,
      color: ms.color,
    }));

    const payload: OfflineRotaSnapshot = {
      uid: snapshot.uid,
      displayName: snapshot.displayName,
      shiftTypes: cleanTypes,
      rotaConfig: cleanConfig,
      dayOverrides: cleanOverrides,
      manualShifts: cleanManualShifts,
      savedAt: new Date().toISOString(),
    };
    localStorage.setItem(OFFLINE_CACHE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function loadOfflineRotaSnapshot(expectedUid?: string | null): OfflineRotaSnapshot | null {
  try {
    const raw = localStorage.getItem(OFFLINE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<OfflineRotaSnapshot>;
    if (!parsed || typeof parsed.uid !== 'string') return null;
    if (expectedUid && parsed.uid !== expectedUid) return null;
    return {
      uid: parsed.uid,
      displayName: parsed.displayName || 'ShiftLife Member',
      shiftTypes: Array.isArray(parsed.shiftTypes) ? parsed.shiftTypes : [],
      rotaConfig: parsed.rotaConfig ?? null,
      dayOverrides: Array.isArray(parsed.dayOverrides) ? parsed.dayOverrides : [],
      manualShifts: Array.isArray(parsed.manualShifts) ? parsed.manualShifts : [],
      savedAt: parsed.savedAt || new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function clearOfflineRotaCache(): void {
  try {
    localStorage.removeItem(OFFLINE_CACHE_KEY);
  } catch {
    // Ignore
  }
}
