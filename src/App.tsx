import React, { useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import {
  CalendarDays,
  Clock,
  Home,
  LogOut,
  Moon,
  SlidersHorizontal,
  Sun,
  UserCog,
  Users,
} from 'lucide-react';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { ensureUserInitialized } from './services/firestoreService';
import type {
  DayOverride,
  LeaveAllowanceConfig,
  ManualShift,
  NavSection,
  OvertimeLog,
  PartnerAvailability,
  PartnerInvite,
  PartnerShift,
  Partnership,
  RosterCode,
  RotaConfig,
  RotaPattern,
  SharedEvent,
  ShiftType,
  ThemePreference,
  UserAccount,
} from './types';
import { SignInScreen } from './components/SignInScreen';
import { DashboardView } from './components/DashboardView';
import { ShiftCalendarView } from './components/ShiftCalendarView';
import { HoursAndLeaveView } from './components/HoursAndLeaveView';
import { ShiftSetupView } from './components/ShiftSetupView';
import { TogetherView } from './components/TogetherView';
import { AccountModal } from './components/AccountModal';
import { QuickAddIrregularModal } from './components/QuickAddIrregularModal';
import { RepeatingPatternModal } from './components/RepeatingPatternModal';
import { RosterImportModal } from './components/RosterImportModal';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import {
  clearOfflineRotaCache,
  loadOfflineRotaSnapshot,
  saveOfflineRotaSnapshot,
} from './utils/offlineRotaCache';

const NAV_ITEMS: Array<{
  id: NavSection;
  label: string;
  shortLabel: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'dashboard', label: 'Home', shortLabel: 'Home', icon: Home },
  { id: 'calendar', label: 'Calendar', shortLabel: 'Calendar', icon: CalendarDays },
  { id: 'hours', label: 'Hours', shortLabel: 'Hours', icon: Clock },
  { id: 'setup', label: 'Setup', shortLabel: 'Setup', icon: SlidersHorizontal },
  { id: 'together', label: 'Together', shortLabel: 'Together', icon: Users },
];

function resolveDark(pref: ThemePreference): boolean {
  if (pref === 'dark') return true;
  if (pref === 'light') return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export default function App() {
  const isOnline = useOnlineStatus();

  // Hydrate offline saved rota snapshot into reactive state so explicit sign-out clears it immediately
  const [offlineSnapshot, setOfflineSnapshot] = useState(() => loadOfflineRotaSnapshot());

  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [account, setAccount] = useState<UserAccount | null>(null);
  const [initializingAccount, setInitializingAccount] = useState(false);

  const [section, setSection] = useState<NavSection>('dashboard');
  const [calendarJumpDate, setCalendarJumpDate] = useState<string | null>(null);
  const [showAccountModal, setShowAccountModal] = useState(false);
  const [showPatternBuilder, setShowPatternBuilder] = useState(false);
  const [editingPattern, setEditingPattern] = useState<RotaPattern | null>(null);
  const [quickAddState, setQuickAddState] = useState<{ open: boolean; initialDate?: string }>({
    open: false,
  });
  const [rosterImportModal, setRosterImportModal] = useState<{
    open: boolean;
    initialTab?: 'screenshot' | 'ics' | 'codes';
  }>({ open: false });
  const [importToast, setImportToast] = useState<string | null>(null);

  const [themePref, setThemePref] = useState<ThemePreference>(() => {
    const saved = localStorage.getItem('shiftlife_theme');
    if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
    return 'dark';
  });
  const [darkMode, setDarkMode] = useState<boolean>(() => resolveDark(themePref));

  const [pendingInviteCode, setPendingInviteCode] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('invite');
    return code ? code.trim().toUpperCase() : null;
  });

  // Flexible Rota live state (seeded with offline snapshot if available)
  const [shiftTypes, setShiftTypes] = useState<ShiftType[]>(
    () => offlineSnapshot?.shiftTypes ?? []
  );
  const [rotaConfig, setRotaConfig] = useState<RotaConfig | null>(
    () => offlineSnapshot?.rotaConfig ?? null
  );
  const [rotaPatterns, setRotaPatterns] = useState<RotaPattern[]>(
    () => offlineSnapshot?.rotaPatterns ?? []
  );
  const [dayOverrides, setDayOverrides] = useState<DayOverride[]>(
    () => offlineSnapshot?.dayOverrides ?? []
  );
  const [manualShifts, setManualShifts] = useState<ManualShift[]>(
    () => offlineSnapshot?.manualShifts ?? []
  );
  const [leaveAllowance, setLeaveAllowance] = useState<LeaveAllowanceConfig | null>(null);
  const [overtimeLogs, setOvertimeLogs] = useState<OvertimeLog[]>([]);
  const [offlineSavedAt, setOfflineSavedAt] = useState<string | null>(
    () => offlineSnapshot?.savedAt ?? null
  );

  // Together / Partner sharing live state (strictly read-only for linked partner)
  const [myAvailability, setMyAvailability] = useState<PartnerAvailability | null>(null);
  const [shifts, setShifts] = useState<PartnerShift[]>([]);
  const [rosterCodes, setRosterCodes] = useState<RosterCode[]>([]);
  const [sharedEvents, setSharedEvents] = useState<SharedEvent[]>([]);
  const [privateEventsCount, setPrivateEventsCount] = useState(0);
  const [myInvites, setMyInvites] = useState<PartnerInvite[]>([]);
  const [acceptedInvites, setAcceptedInvites] = useState<PartnerInvite[]>([]);
  const [partnerships, setPartnerships] = useState<Partnership[]>([]);
  const partnership = partnerships[0] ?? null;
  const [partnerAvailability, setPartnerAvailability] = useState<PartnerAvailability | null>(null);
  const [partnerShiftTypes, setPartnerShiftTypes] = useState<ShiftType[]>([]);
  const [partnerRotaConfig, setPartnerRotaConfig] = useState<RotaConfig | null>(null);
  const [partnerRotaPatterns, setPartnerRotaPatterns] = useState<RotaPattern[]>([]);
  const [partnerManualShifts, setPartnerManualShifts] = useState<ManualShift[]>([]);
  const [partnerShifts, setPartnerShifts] = useState<PartnerShift[]>([]);
  const [partnerSharedEvents, setPartnerSharedEvents] = useState<SharedEvent[]>([]);

  useEffect(() => {
    const apply = () => {
      const isDark = resolveDark(themePref);
      setDarkMode(isDark);
      document.documentElement.classList.toggle('dark', isDark);
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', isDark ? '#0B1220' : '#F4F7FA');
    };
    apply();
    localStorage.setItem('shiftlife_theme', themePref);

    if (themePref === 'system') {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      mq.addEventListener('change', apply);
      return () => mq.removeEventListener('change', apply);
    }
  }, [themePref]);

  const resetSensitiveState = (preserveOfflineCache: boolean) => {
    setAccount(null);
    setMyAvailability(null);
    setPartnerships([]);
    setPartnerAvailability(null);
    setPartnerShiftTypes([]);
    setPartnerRotaConfig(null);
    setPartnerRotaPatterns([]);
    setPartnerManualShifts([]);
    setPartnerShifts([]);
    setPartnerSharedEvents([]);
    setShifts([]);
    setRosterCodes([]);
    setLeaveAllowance(null);
    setOvertimeLogs([]);
    setSharedEvents([]);
    setPrivateEventsCount(0);
    setMyInvites([]);
    setAcceptedInvites([]);
    setShowAccountModal(false);
    setShowPatternBuilder(false);
    setEditingPattern(null);
    setQuickAddState({ open: false });
    setRosterImportModal({ open: false });
    setImportToast(null);
    if (!preserveOfflineCache) {
      setOfflineSnapshot(null);
      setShiftTypes([]);
      setRotaConfig(null);
      setRotaPatterns([]);
      setDayOverrides([]);
      setManualShifts([]);
      setOfflineSavedAt(null);
    }
  };

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      if (!user) {
        const persistedOffline = !navigator.onLine ? loadOfflineRotaSnapshot() : null;
        if (persistedOffline) {
          setOfflineSnapshot(persistedOffline);
          resetSensitiveState(true);
        } else {
          resetSensitiveState(false);
        }
      } else {
        const cachedForUser = loadOfflineRotaSnapshot(user.uid);
        if (cachedForUser) {
          setOfflineSnapshot(cachedForUser);
          setShiftTypes(cachedForUser.shiftTypes);
          setRotaConfig(cachedForUser.rotaConfig);
          setRotaPatterns(cachedForUser.rotaPatterns ?? []);
          setDayOverrides(cachedForUser.dayOverrides);
          setManualShifts(cachedForUser.manualShifts);
          setOfflineSavedAt(cachedForUser.savedAt);
        }
      }
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (!authReady || !firebaseUser) return;
    let active = true;

    const fallbackAccount: UserAccount = {
      uid: firebaseUser.uid,
      displayName: firebaseUser.displayName || offlineSnapshot?.displayName || 'ShiftLife Member',
      email: firebaseUser.email || '',
      themePreference: themePref,
      currency: 'GBP',
      defaultHourlyRate: 0,
      overtimeMultiplier: 1.5,
      workPattern: rotaConfig?.patternName || 'Flexible Schedule',
    };

    if (!navigator.onLine) {
      setAccount((prev) => prev ?? fallbackAccount);
      setInitializingAccount(false);
      return;
    }

    setInitializingAccount(true);
    ensureUserInitialized(firebaseUser)
      .then((acc) => {
        if (!active) return;
        setAccount(acc);
        setThemePref(acc.themePreference);
        if (pendingInviteCode) {
          setSection('together');
        }
      })
      .catch(() => {
        if (active) setAccount((prev) => prev ?? fallbackAccount);
      })
      .finally(() => {
        if (active) setInitializingAccount(false);
      });

    return () => {
      active = false;
    };
  }, [authReady, firebaseUser, pendingInviteCode]);

  const uid = firebaseUser?.uid ?? null;

  // Owner Firestore subscriptions (strictly gated on authReady && uid)
  useEffect(() => {
    if (!authReady || !uid) return;

    const unsubs: Array<() => void> = [];

    unsubs.push(
      onSnapshot(
        doc(db, 'users', uid),
        (snap) => {
          if (snap.exists()) {
            setAccount(snap.data() as UserAccount);
          }
        },
        (err) => handleFirestoreError(err, OperationType.GET, `users/${uid}`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, `users/${uid}/shiftTypes`), where('ownerId', '==', uid), limit(50)),
        (snap) => {
          setShiftTypes(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as ShiftType));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/shiftTypes`)
      )
    );

    unsubs.push(
      onSnapshot(
        doc(db, 'users', uid, 'rotaConfig', 'active'),
        (snap) => {
          setRotaConfig(snap.exists() ? (snap.data() as RotaConfig) : null);
        },
        (err) => handleFirestoreError(err, OperationType.GET, `users/${uid}/rotaConfig/active`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, `users/${uid}/rotaPatterns`), where('ownerId', '==', uid), limit(50)),
        (snap) => {
          setRotaPatterns(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as RotaPattern));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/rotaPatterns`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(
          collection(db, `users/${uid}/dayOverrides`),
          where('ownerId', '==', uid),
          limit(400)
        ),
        (snap) => {
          setDayOverrides(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as DayOverride));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/dayOverrides`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(
          collection(db, `users/${uid}/manualShifts`),
          where('ownerId', '==', uid),
          limit(500)
        ),
        (snap) => {
          setManualShifts(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as ManualShift));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/manualShifts`)
      )
    );

    unsubs.push(
      onSnapshot(
        doc(db, 'users', uid, 'leaveAllowance', 'current'),
        (snap) => {
          setLeaveAllowance(snap.exists() ? (snap.data() as LeaveAllowanceConfig) : null);
        },
        (err) => handleFirestoreError(err, OperationType.GET, `users/${uid}/leaveAllowance/current`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(
          collection(db, `users/${uid}/overtimeLogs`),
          where('ownerId', '==', uid),
          limit(500)
        ),
        (snap) => {
          setOvertimeLogs(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as OvertimeLog));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/overtimeLogs`)
      )
    );

    unsubs.push(
      onSnapshot(
        doc(db, 'users', uid, 'partnerAvailability', 'current'),
        (snap) => {
          setMyAvailability(snap.exists() ? (snap.data() as PartnerAvailability) : null);
        },
        (err) => handleFirestoreError(err, OperationType.GET, `users/${uid}/partnerAvailability/current`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(
          collection(db, `users/${uid}/partnerShifts`),
          where('ownerId', '==', uid),
          limit(400)
        ),
        (snap) => {
          setShifts(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as PartnerShift));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/partnerShifts`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(
          collection(db, `users/${uid}/rosterCodes`),
          where('ownerId', '==', uid),
          limit(100)
        ),
        (snap) => {
          setRosterCodes(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as RosterCode));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/rosterCodes`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(
          collection(db, `users/${uid}/sharedEvents`),
          where('ownerId', '==', uid),
          limit(100)
        ),
        (snap) => {
          setSharedEvents(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as SharedEvent));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/sharedEvents`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(
          collection(db, `users/${uid}/privateEvents`),
          where('ownerId', '==', uid),
          limit(100)
        ),
        (snap) => {
          setPrivateEventsCount(snap.docs.length);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/privateEvents`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'partnerInvites'), where('inviterUid', '==', uid), limit(20)),
        (snap) => {
          setMyInvites(snap.docs.map((d) => d.data() as PartnerInvite));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'partnerInvites')
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'partnerInvites'), where('acceptedByUid', '==', uid), limit(20)),
        (snap) => {
          setAcceptedInvites(snap.docs.map((d) => d.data() as PartnerInvite));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'partnerInvites')
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'partnerships'), where('members', 'array-contains', uid), limit(10)),
        (snap) => {
          setPartnerships(snap.docs.map((d) => d.data() as Partnership));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'partnerships')
      )
    );

    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [authReady, uid]);

  // Continuously mirror live rota & manual shifts to localStorage offline cache
  useEffect(() => {
    if (!uid) return;
    if (
      shiftTypes.length === 0 &&
      !rotaConfig &&
      rotaPatterns.length === 0 &&
      dayOverrides.length === 0 &&
      manualShifts.length === 0
    ) {
      return;
    }
    const displayName = account?.displayName || firebaseUser?.displayName || 'ShiftLife Member';
    saveOfflineRotaSnapshot({
      uid,
      displayName,
      shiftTypes,
      rotaConfig,
      rotaPatterns,
      dayOverrides,
      manualShifts,
    });
    setOfflineSavedAt(new Date().toISOString());
  }, [
    uid,
    account?.displayName,
    firebaseUser?.displayName,
    shiftTypes,
    rotaConfig,
    rotaPatterns,
    dayOverrides,
    manualShifts,
  ]);

  const partnerUid = useMemo(() => {
    if (!partnership || !uid) return null;
    return partnership.userA === uid ? partnership.userB : partnership.userA;
  }, [partnership, uid]);

  const partnerDisplayName = useMemo(() => {
    if (!partnership || !uid) return null;
    return partnership.userA === uid
      ? partnership.userBDisplayName
      : partnership.userADisplayName;
  }, [partnership, uid]);

  // Linked Partner Read-Only Subscriptions (strictly Tier B partner-readable docs)
  useEffect(() => {
    if (!authReady || !uid || !partnerUid) {
      setPartnerAvailability(null);
      setPartnerShiftTypes([]);
      setPartnerRotaConfig(null);
      setPartnerRotaPatterns([]);
      setPartnerManualShifts([]);
      setPartnerShifts([]);
      setPartnerSharedEvents([]);
      return;
    }

    const unsubs: Array<() => void> = [];

    unsubs.push(
      onSnapshot(
        doc(db, 'users', partnerUid, 'partnerAvailability', 'current'),
        (snap) => {
          setPartnerAvailability(snap.exists() ? (snap.data() as PartnerAvailability) : null);
        },
        () => setPartnerAvailability(null)
      )
    );

    unsubs.push(
      onSnapshot(
        query(
          collection(db, `users/${partnerUid}/shiftTypes`),
          where('ownerId', '==', partnerUid),
          limit(50)
        ),
        (snap) => {
          setPartnerShiftTypes(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as ShiftType));
        },
        () => setPartnerShiftTypes([])
      )
    );

    unsubs.push(
      onSnapshot(
        doc(db, 'users', partnerUid, 'rotaConfig', 'active'),
        (snap) => {
          setPartnerRotaConfig(snap.exists() ? (snap.data() as RotaConfig) : null);
        },
        () => setPartnerRotaConfig(null)
      )
    );

    unsubs.push(
      onSnapshot(
        query(
          collection(db, `users/${partnerUid}/rotaPatterns`),
          where('ownerId', '==', partnerUid),
          limit(50)
        ),
        (snap) => {
          setPartnerRotaPatterns(
            snap.docs.map((d) => ({ id: d.id, ...d.data() }) as RotaPattern)
          );
        },
        () => setPartnerRotaPatterns([])
      )
    );

    unsubs.push(
      onSnapshot(
        query(
          collection(db, `users/${partnerUid}/manualShifts`),
          where('ownerId', '==', partnerUid),
          limit(200)
        ),
        (snap) => {
          setPartnerManualShifts(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as ManualShift));
        },
        () => setPartnerManualShifts([])
      )
    );

    unsubs.push(
      onSnapshot(
        query(
          collection(db, `users/${partnerUid}/partnerShifts`),
          where('ownerId', '==', partnerUid),
          limit(400)
        ),
        (snap) => {
          setPartnerShifts(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as PartnerShift));
        },
        () => setPartnerShifts([])
      )
    );

    unsubs.push(
      onSnapshot(
        query(
          collection(db, `users/${partnerUid}/sharedEvents`),
          where('ownerId', '==', partnerUid),
          limit(100)
        ),
        (snap) => {
          setPartnerSharedEvents(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as SharedEvent));
        },
        () => setPartnerSharedEvents([])
      )
    );

    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [authReady, uid, partnerUid]);

  const handleToggleTheme = () => {
    setThemePref(darkMode ? 'light' : 'dark');
  };

  const handleSignOut = () => {
    clearOfflineRotaCache();
    resetSensitiveState(false);
    setSection('dashboard');
    void signOut(auth);
  };

  const handleInspectDate = (dateIso: string) => {
    setCalendarJumpDate(dateIso);
    setSection('calendar');
  };

  const handleOpenQuickAdd = (initialDate?: string) => {
    setQuickAddState({ open: true, initialDate });
  };

  const handleOpenRosterImport = (initialTab: 'screenshot' | 'ics' | 'codes' = 'screenshot') => {
    setRosterImportModal({ open: true, initialTab });
  };

  const handleClearInitialInvite = () => {
    setPendingInviteCode(null);
    const url = new URL(window.location.href);
    url.searchParams.delete('invite');
    window.history.replaceState({}, '', url.pathname);
  };

  const offlineFallbackActive =
    !isOnline &&
    !firebaseUser &&
    Boolean(
      offlineSnapshot &&
        (offlineSnapshot.rotaConfig ||
          (offlineSnapshot.rotaPatterns?.length ?? 0) > 0 ||
          offlineSnapshot.manualShifts.length > 0)
    );

  const effectiveUid = uid ?? (offlineFallbackActive ? offlineSnapshot!.uid : null);
  const effectiveDisplayName =
    account?.displayName ||
    firebaseUser?.displayName ||
    offlineSnapshot?.displayName ||
    'ShiftLife Member';

  if (
    !offlineFallbackActive &&
    (!authReady || (firebaseUser && !account && initializingAccount && isOnline))
  ) {
    return (
      <div className="min-h-screen bg-[#F4F7FA] dark:bg-[#0B1220] flex items-center justify-center p-6">
        <div className="flex flex-col items-center gap-3">
          <img src="/icon.svg" alt="ShiftLife" className="w-9 h-9 rounded-xl" />
          <p className="text-sm text-slate-500 dark:text-slate-400">Loading ShiftLife...</p>
        </div>
      </div>
    );
  }

  if (!effectiveUid) {
    return (
      <>
        <SignInScreen
          darkMode={darkMode}
          onToggleTheme={handleToggleTheme}
          pendingInviteCode={pendingInviteCode}
        />
        <OfflineIndicator />
      </>
    );
  }

  return (
    <div className="min-h-screen bg-[#F4F7FA] dark:bg-[#0B1220] text-[#0F172A] dark:text-[#F1F4F8] flex">
      {/* Desktop Sidebar Navigation */}
      <aside className="hidden lg:flex lg:flex-col lg:w-60 lg:fixed lg:inset-y-0 border-r border-slate-900/[0.07] dark:border-white/[0.06] bg-[#EEF2F7]/70 dark:bg-[#0E1729] px-4 py-6 justify-between">
        <div className="space-y-8">
          <div className="px-3 flex items-center gap-2.5">
            <img src="/icon.svg" alt="ShiftLife" className="w-7 h-7 rounded-lg" />
            <span className="text-base font-semibold tracking-tight whitespace-nowrap text-[#0F172A] dark:text-[#F1F4F8]">
              ShiftLife
            </span>
          </div>

          <nav aria-label="Primary sections" className="space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  className={`tap-press w-full min-h-[44px] px-3 py-2.5 rounded-xl text-sm font-medium flex items-center gap-3 cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-slate-900/[0.07] dark:bg-white/[0.08] text-[#0F172A] dark:text-[#F1F4F8] font-semibold'
                      : 'text-slate-600 dark:text-slate-400 hover:text-[#0F172A] dark:hover:text-[#F1F4F8] hover:bg-slate-900/[0.04] dark:hover:bg-white/[0.04]'
                  }`}
                >
                  <Icon className="w-[18px] h-[18px] shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="space-y-2.5 pt-4 border-t border-slate-900/[0.07] dark:border-white/[0.06]">
          <PWAInstallButton />

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleToggleTheme}
              aria-label={darkMode ? 'Switch to light theme' : 'Switch to dark theme'}
              className="tap-press min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-400 hover:bg-slate-900/[0.05] dark:hover:bg-white/[0.06] hover:text-[#0F172A] dark:hover:text-[#F1F4F8] cursor-pointer shrink-0"
            >
              {darkMode ? <Sun className="w-[18px] h-[18px]" strokeWidth={1.75} /> : <Moon className="w-[18px] h-[18px]" strokeWidth={1.75} />}
            </button>

            {account && (
              <button
                type="button"
                onClick={() => setShowAccountModal(true)}
                className="tap-press flex-1 min-h-[44px] px-2.5 rounded-xl text-left flex items-center gap-2 hover:bg-slate-900/[0.05] dark:hover:bg-white/[0.06] cursor-pointer min-w-0"
              >
                <UserCog className="w-[18px] h-[18px] text-slate-500 dark:text-slate-400 shrink-0" strokeWidth={1.75} />
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300 truncate">
                  {effectiveDisplayName}
                </span>
              </button>
            )}

            {firebaseUser && (
              <button
                type="button"
                onClick={handleSignOut}
                aria-label="Sign out"
                title="Sign out"
                className="tap-press min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer shrink-0"
              >
                <LogOut className="w-[18px] h-[18px]" strokeWidth={1.75} />
              </button>
            )}
          </div>
        </div>
      </aside>

      {/* Main Responsive Viewport (iPhone-first, expands cleanly on desktop) */}
      <div className="flex-1 lg:pl-60 flex flex-col min-w-0">
        {/* Compact iPhone Top App Bar (52px — keeps aggregate sticky height under 15%) */}
        <header className="lg:hidden sticky top-0 z-30 h-[52px] pt-safe px-4 bg-[#F4F7FA]/90 dark:bg-[#0B1220]/90 backdrop-blur-md border-b border-slate-900/[0.06] dark:border-white/[0.06] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <img src="/icon.svg" alt="ShiftLife" className="w-6 h-6 rounded-md" />
            <span className="text-[15px] font-semibold tracking-tight whitespace-nowrap text-[#0F172A] dark:text-[#F1F4F8]">
              ShiftLife
            </span>
          </div>

          <div className="flex items-center gap-0.5">
            <PWAInstallButton compact />
            <button
              type="button"
              onClick={handleToggleTheme}
              aria-label={darkMode ? 'Switch to light theme' : 'Switch to dark theme'}
              className="tap-press min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-900/[0.05] dark:hover:bg-white/[0.06] cursor-pointer"
            >
              {darkMode ? <Sun className="w-[19px] h-[19px]" strokeWidth={1.75} /> : <Moon className="w-[19px] h-[19px]" strokeWidth={1.75} />}
            </button>
            {account && (
              <button
                type="button"
                onClick={() => setShowAccountModal(true)}
                aria-label="Account and privacy settings"
                className="tap-press min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-900/[0.05] dark:hover:bg-white/[0.06] cursor-pointer"
              >
                <UserCog className="w-[19px] h-[19px]" strokeWidth={1.75} />
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 w-full max-w-4xl mx-auto px-4 sm:px-6 lg:px-10 pt-5 pb-24 lg:py-10">
          {importToast && (
            <div
              role="status"
              className="mb-5 flex items-center justify-between gap-3 rounded-2xl border border-teal-500/30 bg-teal-500/12 px-4 py-3 text-sm text-teal-900 dark:text-teal-200"
            >
              <span>{importToast}</span>
              <button
                type="button"
                onClick={() => setImportToast(null)}
                className="text-xs font-medium opacity-75 hover:opacity-100 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          {section === 'dashboard' && (
            <DashboardView
              displayName={effectiveDisplayName}
              myAvailability={myAvailability}
              shiftTypes={shiftTypes}
              rotaConfig={rotaConfig}
              rotaPatterns={rotaPatterns}
              dayOverrides={dayOverrides}
              manualShifts={manualShifts}
              myPartnerShifts={shifts}
              partnership={partnership}
              partnerDisplayName={partnerDisplayName}
              partnerAvailability={partnerAvailability}
              partnerShiftTypes={partnerShiftTypes}
              partnerRotaConfig={partnerRotaConfig}
              partnerRotaPatterns={partnerRotaPatterns}
              partnerManualShifts={partnerManualShifts}
              partnerShifts={partnerShifts}
              isOnline={isOnline && !offlineFallbackActive}
              offlineSavedAt={offlineSavedAt}
              onNavigate={setSection}
              onInspectDate={handleInspectDate}
              onOpenQuickAdd={handleOpenQuickAdd}
              onOpenPatternBuilder={() => {
                setEditingPattern(null);
                setShowPatternBuilder(true);
              }}
              onOpenRosterImport={handleOpenRosterImport}
            />
          )}

          {section === 'calendar' && (
            <ShiftCalendarView
              uid={effectiveUid}
              shiftTypes={shiftTypes}
              rotaConfig={rotaConfig}
              rotaPatterns={rotaPatterns}
              dayOverrides={dayOverrides}
              manualShifts={manualShifts}
              myPartnerShifts={shifts}
              homeTimeZone={myAvailability?.homeTimeZone || rotaConfig?.timeZone}
              hasPartner={Boolean(partnership)}
              partnerDisplayName={partnerDisplayName}
              myAvailability={myAvailability}
              partnerAvailability={partnerAvailability}
              partnerRotaConfig={partnerRotaConfig}
              partnerRotaPatterns={partnerRotaPatterns}
              partnerShiftTypes={partnerShiftTypes}
              partnerManualShifts={partnerManualShifts}
              partnerShifts={partnerShifts}
              isOnline={isOnline && !offlineFallbackActive}
              initialSelectedDate={calendarJumpDate}
              onClearInitialSelectedDate={() => setCalendarJumpDate(null)}
              onOpenQuickAdd={handleOpenQuickAdd}
              onOpenRosterImport={handleOpenRosterImport}
            />
          )}

          {section === 'hours' && (
            <HoursAndLeaveView
              uid={effectiveUid}
              shiftTypes={shiftTypes}
              rotaConfig={rotaConfig}
              rotaPatterns={rotaPatterns}
              dayOverrides={dayOverrides}
              manualShifts={manualShifts}
              partnerShifts={shifts}
              leaveAllowance={leaveAllowance}
              overtimeLogs={overtimeLogs}
              isOnline={isOnline && !offlineFallbackActive}
              onInspectDate={handleInspectDate}
            />
          )}

          {section === 'setup' && (
            <ShiftSetupView
              uid={effectiveUid}
              shiftTypes={shiftTypes}
              rotaConfig={rotaConfig}
              rotaPatterns={rotaPatterns}
              dayOverrides={dayOverrides}
              manualShifts={manualShifts}
              isOnline={isOnline && !offlineFallbackActive}
              onInspectDate={handleInspectDate}
              onOpenPatternBuilder={() => {
                setEditingPattern(null);
                setShowPatternBuilder(true);
              }}
              onEditPattern={(pattern) => {
                setEditingPattern(pattern);
                setShowPatternBuilder(true);
              }}
              onOpenRosterImport={handleOpenRosterImport}
            />
          )}

          {section === 'together' && account && (
            <TogetherView
              uid={effectiveUid}
              account={account}
              myAvailability={myAvailability}
              partnership={partnership}
              extraPartnerships={partnerships.slice(1)}
              partnerDisplayName={partnerDisplayName}
              partnerAvailability={partnerAvailability}
              myRotaConfig={rotaConfig}
              myRotaPatterns={rotaPatterns}
              myShiftTypes={shiftTypes}
              myDayOverrides={dayOverrides}
              myManualShifts={manualShifts}
              myShifts={shifts}
              partnerRotaConfig={partnerRotaConfig}
              partnerRotaPatterns={partnerRotaPatterns}
              partnerShiftTypes={partnerShiftTypes}
              partnerManualShifts={partnerManualShifts}
              partnerShifts={partnerShifts}
              mySharedEvents={sharedEvents}
              partnerSharedEvents={partnerSharedEvents}
              myInvites={myInvites}
              acceptedInvites={acceptedInvites}
              privateEventsCount={privateEventsCount}
              overtimeLogsCount={overtimeLogs.length}
              initialInviteCode={pendingInviteCode}
              onClearInitialInvite={handleClearInitialInvite}
              onOpenRosterImport={handleOpenRosterImport}
            />
          )}

          {section === 'together' && !account && (
            <div className="rounded-3xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#111726] p-6 text-sm text-slate-600 dark:text-slate-300">
              Partner linking and shared schedules require an active internet connection. Your
              personal Home screen and Calendar remain available offline.
            </div>
          )}
        </main>
      </div>

      {/* iPhone-First Fixed Bottom Navigation Bar */}
      <nav
        aria-label="Bottom navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 border-t border-slate-900/[0.07] dark:border-white/[0.07] bg-[#F4F7FA]/95 dark:bg-[#0B1220]/95 backdrop-blur-md pb-safe"
      >
        <div className="grid grid-cols-5 h-[58px] max-w-lg mx-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`tap-press relative min-h-[44px] flex flex-col items-center justify-center gap-1 cursor-pointer ${
                  active
                    ? 'text-[#0F172A] dark:text-[#F1F4F8]'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute top-0 left-1/2 -translate-x-1/2 w-6 h-[2px] rounded-full bg-[#0F172A] dark:bg-[#F1F4F8]"
                  />
                )}
                <Icon className="w-[20px] h-[20px] shrink-0" />
                <span className={`text-[11px] leading-none whitespace-nowrap ${active ? 'font-semibold' : 'font-medium'}`}>
                  {item.shortLabel}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Editable Repeating Pattern Builder Modal */}
      {showPatternBuilder && (
        <RepeatingPatternModal
          uid={effectiveUid}
          shiftTypes={shiftTypes}
          rotaConfig={rotaConfig}
          rotaPatterns={rotaPatterns}
          editingPattern={editingPattern}
          dayOverrides={dayOverrides}
          manualShifts={manualShifts}
          isOnline={isOnline && !offlineFallbackActive}
          onClose={() => {
            setShowPatternBuilder(false);
            setEditingPattern(null);
          }}
          onInspectDate={handleInspectDate}
        />
      )}

      {/* Quick Add Irregular / Multi-Day Shifts Modal */}
      {quickAddState.open && (
        <QuickAddIrregularModal
          uid={effectiveUid}
          shiftTypes={shiftTypes}
          rotaConfig={rotaConfig}
          rotaPatterns={rotaPatterns}
          dayOverrides={dayOverrides}
          manualShifts={manualShifts}
          isOnline={isOnline && !offlineFallbackActive}
          initialDate={quickAddState.initialDate}
          onClose={() => setQuickAddState({ open: false })}
        />
      )}

      {/* Unified Roster Import Modal (Screenshot via Gemini + .ics + Learned Roster Codes) */}
      {rosterImportModal.open && firebaseUser && (
        <RosterImportModal
          uid={firebaseUser.uid}
          homeTimeZone={myAvailability?.homeTimeZone || rotaConfig?.timeZone || 'Europe/London'}
          existingPartnerShifts={shifts}
          rosterCodes={rosterCodes}
          initialTab={rosterImportModal.initialTab}
          onClose={() => setRosterImportModal({ open: false })}
          onSaved={(msg) => setImportToast(msg)}
        />
      )}

      {/* Account, Export & Delete Modal */}
      {showAccountModal && account && (
        <AccountModal
          account={account}
          onClose={() => setShowAccountModal(false)}
          onSignOut={handleSignOut}
          onThemePreferenceChanged={(pref) => setThemePref(pref)}
        />
      )}

      <OfflineIndicator />
    </div>
  );
}
