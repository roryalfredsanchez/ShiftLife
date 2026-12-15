import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  Home,
  Moon,
  Plane,
  Settings,
  Sun,
  User as UserIcon,
  Users,
} from 'lucide-react';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { ensureUserInitialized, updateUserViewPreferences } from './services/firestoreService';
import type {
  CombinedCalendarViewStyle,
  CoupleIdea,
  DayOverride,
  ExercisePlan,
  Goal,
  Habit,
  HomeTileConfig,
  HouseholdNote,
  LeaveAllowanceConfig,
  LeaveRequest,
  LifeProject,
  LifeTask,
  ManualShift,
  NavSection,
  OvertimeLog,
  PartnerAvailability,
  PartnerInvite,
  PartnerShift,
  Partnership,
  PrivateEvent,
  PrivateShoppingItem,
  RosterCode,
  RotaConfig,
  RotaPattern,
  ScheduleSubTab,
  SevenDayViewStyle,
  SharedEvent,
  SharedTrip,
  ShiftType,
  ShoppingItem,
  SleepLog,
  ThemePreference,
  TimeOffSubTab,
  TogetherSubTab,
  Trip,
  UserAccount,
  WellbeingCheckin,
  YouSubTab,
} from './types';
import { SignInScreen } from './components/SignInScreen';
import { DashboardView } from './components/DashboardView';
import { ShiftCalendarView } from './components/ShiftCalendarView';
import { HoursAndLeaveView } from './components/HoursAndLeaveView';
import { ShiftSetupView } from './components/ShiftSetupView';
import { TimeOffView } from './components/TimeOffView';
import { TogetherView } from './components/TogetherView';
import { WellbeingView } from './components/WellbeingView';
import { LifeView } from './components/LifeView';
import { InsightsView } from './components/InsightsView';
import { AccountModal } from './components/AccountModal';
import { QuickAddIrregularModal } from './components/QuickAddIrregularModal';
import { RepeatingPatternModal } from './components/RepeatingPatternModal';
import { RosterImportModal } from './components/RosterImportModal';
import { ImportedFilesPanel } from './components/ImportedFilesPanel';
import { ScheduleRemindersPanel } from './components/ScheduleRemindersPanel';
import { OfflineIndicator } from './components/OfflineIndicator';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import {
  clearOfflineRotaCache,
  loadOfflineRotaSnapshot,
  saveOfflineRotaSnapshot,
} from './utils/offlineRotaCache';
import { DEFAULT_TIME_ZONE, indexOverrides } from './utils/rotaEngine';
import {
  decodeHomeLayout,
  DEFAULT_COMBINED_CALENDAR_VIEW_STYLE,
  DEFAULT_SEVEN_DAY_VIEW_STYLE,
  encodeHomeLayout,
  getDefaultHomeLayout,
  loadCachedViewPrefs,
  resolveCombinedCalendarViewStyle,
  resolveSevenDayViewStyle,
  saveCachedViewPrefs,
} from './utils/homeLayout';

const NAV_ITEMS: Array<{
  id: NavSection;
  label: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'dashboard', label: 'Home', icon: Home },
  { id: 'schedule', label: 'Schedule', icon: CalendarDays },
  { id: 'time_off', label: 'Time Off', icon: Plane },
  { id: 'together', label: 'Together', icon: Users },
  { id: 'you', label: 'You', icon: UserIcon },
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
  const [scheduleSubTab, setScheduleSubTab] = useState<ScheduleSubTab>('calendar');
  const [timeOffSubTab, setTimeOffSubTab] = useState<TimeOffSubTab>('leave');
  const [togetherSubTab, setTogetherSubTab] = useState<TogetherSubTab>('plans');
  const [youSubTab, setYouSubTab] = useState<YouSubTab>('wellbeing');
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

  // Per-user compact view templates & customisable Home layout
  const [sevenDayViewStyle, setSevenDayViewStyle] = useState<SevenDayViewStyle>(
    DEFAULT_SEVEN_DAY_VIEW_STYLE
  );
  const [combinedCalendarViewStyle, setCombinedCalendarViewStyle] =
    useState<CombinedCalendarViewStyle>(DEFAULT_COMBINED_CALENDAR_VIEW_STYLE);
  const [homeLayout, setHomeLayout] = useState<HomeTileConfig[]>(() => getDefaultHomeLayout());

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
  const [privateEvents, setPrivateEvents] = useState<PrivateEvent[]>([]);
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

  // V4 Private My Wellbeing state (Tier A — owner-only, NEVER shared with partner)
  const [sleepLogs, setSleepLogs] = useState<SleepLog[]>([]);
  const [wellbeingCheckins, setWellbeingCheckins] = useState<WellbeingCheckin[]>([]);
  const [exercisePlans, setExercisePlans] = useState<ExercisePlan[]>([]);

  // Private Time Off (v2.0) & My Life state (Tier A — owner-only by default; Money data preserved in Firestore but hidden)
  const [leaveRequests, setLeaveRequests] = useState<LeaveRequest[]>([]);
  const [trips, setTrips] = useState<Trip[]>([]);
  const [lifeTasks, setLifeTasks] = useState<LifeTask[]>([]);
  const [habits, setHabits] = useState<Habit[]>([]);
  const [goals, setGoals] = useState<Goal[]>([]);
  const [privateShoppingItems, setPrivateShoppingItems] = useState<PrivateShoppingItem[]>([]);
  const [projects, setProjects] = useState<LifeProject[]>([]);

  // Collaborative Opt-In Shared Hub state (scoped strictly to active partnership)
  const [shoppingItems, setShoppingItems] = useState<ShoppingItem[]>([]);
  const [coupleIdeas, setCoupleIdeas] = useState<CoupleIdea[]>([]);
  const [householdNotes, setHouseholdNotes] = useState<HouseholdNote[]>([]);
  const [sharedTrips, setSharedTrips] = useState<SharedTrip[]>([]);

  useEffect(() => {
    const apply = () => {
      const isDark = resolveDark(themePref);
      setDarkMode(isDark);
      document.documentElement.classList.toggle('dark', isDark);
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', isDark ? '#070D19' : '#F3F6FB');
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
    setSleepLogs([]);
    setWellbeingCheckins([]);
    setExercisePlans([]);
    setLeaveRequests([]);
    setTrips([]);
    setLifeTasks([]);
    setHabits([]);
    setGoals([]);
    setPrivateShoppingItems([]);
    setProjects([]);
    setShoppingItems([]);
    setCoupleIdeas([]);
    setHouseholdNotes([]);
    setSharedTrips([]);
    setShifts([]);
    setRosterCodes([]);
    setLeaveAllowance(null);
    setOvertimeLogs([]);
    setSharedEvents([]);
    setPrivateEvents([]);
    setMyInvites([]);
    setAcceptedInvites([]);
    setShowAccountModal(false);
    setShowPatternBuilder(false);
    setEditingPattern(null);
    setQuickAddState({ open: false });
    setRosterImportModal({ open: false });
    setSevenDayViewStyle(DEFAULT_SEVEN_DAY_VIEW_STYLE);
    setCombinedCalendarViewStyle(DEFAULT_COMBINED_CALENDAR_VIEW_STYLE);
    setHomeLayout(getDefaultHomeLayout());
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

  const prevUidRef = useRef<string | null>(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      if (!user) {
        prevUidRef.current = null;
        const persistedOffline = !navigator.onLine ? loadOfflineRotaSnapshot() : null;
        if (persistedOffline) {
          setOfflineSnapshot(persistedOffline);
          resetSensitiveState(true);
        } else {
          resetSensitiveState(false);
        }
      } else {
        // Prevent any cross-account state bleed if Firebase switches directly from User A to User B
        if (prevUidRef.current && prevUidRef.current !== user.uid) {
          resetSensitiveState(false);
        }
        prevUidRef.current = user.uid;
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
          limit(150)
        ),
        (snap) => {
          setPrivateEvents(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as PrivateEvent));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/privateEvents`)
      )
    );

    // v2.0 Private Time Off subscriptions (v1 Money collections stay intact in Firestore, hidden from UI)
    unsubs.push(
      onSnapshot(
        query(collection(db, `users/${uid}/leaveRequests`), where('ownerId', '==', uid), limit(150)),
        (snap) => {
          setLeaveRequests(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as LeaveRequest));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/leaveRequests`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, `users/${uid}/trips`), where('ownerId', '==', uid), limit(100)),
        (snap) => {
          setTrips(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Trip));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/trips`)
      )
    );

    // V5 Strictly Private My Life subscriptions
    unsubs.push(
      onSnapshot(
        query(collection(db, `users/${uid}/lifeTasks`), where('ownerId', '==', uid), limit(300)),
        (snap) => {
          setLifeTasks(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as LifeTask));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/lifeTasks`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, `users/${uid}/habits`), where('ownerId', '==', uid), limit(100)),
        (snap) => {
          setHabits(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Habit));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/habits`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, `users/${uid}/goals`), where('ownerId', '==', uid), limit(100)),
        (snap) => {
          setGoals(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Goal));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/goals`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(
          collection(db, `users/${uid}/privateShoppingItems`),
          where('ownerId', '==', uid),
          limit(300)
        ),
        (snap) => {
          setPrivateShoppingItems(
            snap.docs.map((d) => ({ id: d.id, ...d.data() }) as PrivateShoppingItem)
          );
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/privateShoppingItems`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, `users/${uid}/projects`), where('ownerId', '==', uid), limit(100)),
        (snap) => {
          setProjects(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as LifeProject));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/projects`)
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
        query(collection(db, `users/${uid}/sleepLogs`), where('ownerId', '==', uid), limit(180)),
        (snap) => {
          setSleepLogs(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as SleepLog));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/sleepLogs`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(
          collection(db, `users/${uid}/wellbeingCheckins`),
          where('ownerId', '==', uid),
          limit(180)
        ),
        (snap) => {
          setWellbeingCheckins(
            snap.docs.map((d) => ({ id: d.id, ...d.data() }) as WellbeingCheckin)
          );
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/wellbeingCheckins`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(
          collection(db, `users/${uid}/exercisePlans`),
          where('ownerId', '==', uid),
          limit(180)
        ),
        (snap) => {
          setExercisePlans(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as ExercisePlan));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/exercisePlans`)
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

  // Collaborative Shared Home Hub subscriptions (strictly gated on active partnership)
  const activePairId = partnership?.pairId ?? null;
  useEffect(() => {
    if (!authReady || !uid || !activePairId) {
      setShoppingItems([]);
      setCoupleIdeas([]);
      setHouseholdNotes([]);
      setSharedTrips([]);
      return;
    }

    const unsubs: Array<() => void> = [];

    unsubs.push(
      onSnapshot(
        query(
          collection(db, `partnerships/${activePairId}/shoppingItems`),
          where('pairId', '==', activePairId),
          limit(250)
        ),
        (snap) => {
          setShoppingItems(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as ShoppingItem));
        },
        () => setShoppingItems([])
      )
    );

    unsubs.push(
      onSnapshot(
        query(
          collection(db, `partnerships/${activePairId}/coupleIdeas`),
          where('pairId', '==', activePairId),
          limit(150)
        ),
        (snap) => {
          setCoupleIdeas(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as CoupleIdea));
        },
        () => setCoupleIdeas([])
      )
    );

    unsubs.push(
      onSnapshot(
        query(
          collection(db, `partnerships/${activePairId}/householdNotes`),
          where('pairId', '==', activePairId),
          limit(150)
        ),
        (snap) => {
          setHouseholdNotes(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as HouseholdNote));
        },
        () => setHouseholdNotes([])
      )
    );

    unsubs.push(
      onSnapshot(
        query(
          collection(db, `partnerships/${activePairId}/sharedTrips`),
          where('pairId', '==', activePairId),
          limit(100)
        ),
        (snap) => {
          setSharedTrips(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as SharedTrip));
        },
        () => setSharedTrips([])
      )
    );

    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [authReady, uid, activePairId]);

  const overridesByDate = useMemo(() => indexOverrides(dayOverrides), [dayOverrides]);
  const homeTimeZone =
    myAvailability?.homeTimeZone ||
    rotaConfig?.timeZone ||
    rotaPatterns[0]?.timeZone ||
    DEFAULT_TIME_ZONE;

  const navigateTo = (nextSection: NavSection, nextSubTab?: string) => {
    setSection(nextSection);
    if (nextSection === 'schedule' && (nextSubTab === 'calendar' || nextSubTab === 'hours' || nextSubTab === 'setup')) {
      setScheduleSubTab(nextSubTab);
    } else if (nextSection === 'time_off' && (nextSubTab === 'leave' || nextSubTab === 'suggestions' || nextSubTab === 'trips')) {
      setTimeOffSubTab(nextSubTab);
    } else if (nextSection === 'together' && (nextSubTab === 'plans' || nextSubTab === 'groceries')) {
      setTogetherSubTab(nextSubTab);
    } else if (nextSection === 'you' && (nextSubTab === 'wellbeing' || nextSubTab === 'life' || nextSubTab === 'insights')) {
      setYouSubTab(nextSubTab);
    }
  };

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
    setSection('schedule');
    setScheduleSubTab('calendar');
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

  const hasAccountDoc = Boolean(account);
  const accountSevenDayPref = account?.sevenDayViewStyle;
  const accountCombinedPref = account?.combinedCalendarViewStyle;
  const accountHomeLayoutKey = Array.isArray(account?.homeLayout)
    ? account.homeLayout.join('|')
    : '';
  const extraPartnerships = useMemo(() => partnerships.slice(1), [partnerships]);

  // Hydrate per-user view preferences & Home layout from Firestore account (with offline local cache fallback)
  useEffect(() => {
    if (!effectiveUid) return;
    if (hasAccountDoc) {
      const nextSeven = resolveSevenDayViewStyle(accountSevenDayPref);
      const nextCombined = resolveCombinedCalendarViewStyle(accountCombinedPref);
      const rawLayout = accountHomeLayoutKey ? accountHomeLayoutKey.split('|') : undefined;
      const nextLayout = decodeHomeLayout(rawLayout);
      const nextEncoded = encodeHomeLayout(nextLayout);
      const nextEncodedKey = nextEncoded.join('|');
      setSevenDayViewStyle((prev) => (prev === nextSeven ? prev : nextSeven));
      setCombinedCalendarViewStyle((prev) => (prev === nextCombined ? prev : nextCombined));
      setHomeLayout((prev) =>
        encodeHomeLayout(prev).join('|') === nextEncodedKey ? prev : nextLayout
      );
      saveCachedViewPrefs(effectiveUid, {
        sevenDayViewStyle: nextSeven,
        combinedCalendarViewStyle: nextCombined,
        homeLayout: nextEncoded,
      });
      return;
    }
    const cached = loadCachedViewPrefs(effectiveUid);
    if (cached) {
      const cachedDecoded = decodeHomeLayout(cached.homeLayout);
      const cachedKey = encodeHomeLayout(cachedDecoded).join('|');
      setSevenDayViewStyle((prev) =>
        prev === cached.sevenDayViewStyle ? prev : cached.sevenDayViewStyle
      );
      setCombinedCalendarViewStyle((prev) =>
        prev === cached.combinedCalendarViewStyle ? prev : cached.combinedCalendarViewStyle
      );
      setHomeLayout((prev) => (encodeHomeLayout(prev).join('|') === cachedKey ? prev : cachedDecoded));
    }
  }, [
    effectiveUid,
    hasAccountDoc,
    accountSevenDayPref,
    accountCombinedPref,
    accountHomeLayoutKey,
  ]);

  const handleChangeSevenDayViewStyle = (style: SevenDayViewStyle) => {
    const resolved = resolveSevenDayViewStyle(style);
    setSevenDayViewStyle(resolved);
    if (effectiveUid) {
      saveCachedViewPrefs(effectiveUid, {
        sevenDayViewStyle: resolved,
        combinedCalendarViewStyle,
        homeLayout: encodeHomeLayout(homeLayout),
      });
    }
    if (uid && isOnline && !offlineFallbackActive) {
      void updateUserViewPreferences(uid, { sevenDayViewStyle: resolved });
    }
  };

  const handleChangeCombinedCalendarViewStyle = (style: CombinedCalendarViewStyle) => {
    const resolved = resolveCombinedCalendarViewStyle(style);
    setCombinedCalendarViewStyle(resolved);
    if (effectiveUid) {
      saveCachedViewPrefs(effectiveUid, {
        sevenDayViewStyle,
        combinedCalendarViewStyle: resolved,
        homeLayout: encodeHomeLayout(homeLayout),
      });
    }
    if (uid && isOnline && !offlineFallbackActive) {
      void updateUserViewPreferences(uid, { combinedCalendarViewStyle: resolved });
    }
  };

  const handleSaveHomeLayout = async (tiles: HomeTileConfig[]) => {
    const normalized = decodeHomeLayout(encodeHomeLayout(tiles));
    setHomeLayout(normalized);
    if (effectiveUid) {
      saveCachedViewPrefs(effectiveUid, {
        sevenDayViewStyle,
        combinedCalendarViewStyle,
        homeLayout: encodeHomeLayout(normalized),
      });
    }
    if (uid && isOnline && !offlineFallbackActive) {
      await updateUserViewPreferences(uid, { homeLayout: normalized });
    }
  };

  const handleResetHomeLayout = async () => {
    await handleSaveHomeLayout(getDefaultHomeLayout());
  };

  if (
    !offlineFallbackActive &&
    (!authReady || (firebaseUser && !account && initializingAccount && isOnline))
  ) {
    return (
      <div className="min-h-screen shiftlife-canvas flex items-center justify-center p-6">
        <div className="flex flex-col items-center gap-3">
          <img src="/icon.svg" alt="ShiftLife" className="w-10 h-10 rounded-2xl shadow-md" />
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
    <div className="min-h-screen shiftlife-canvas text-[#0F172A] dark:text-[#F1F4F8] flex flex-col">
      {/* Minimalist Top Header (Desktop 3-Zone 5-Tab Bar + Mobile 2-Icon Bar) */}
      <header className="sticky top-0 z-30 pt-safe bg-[#F3F6FB]/95 dark:bg-[#070D19]/95 backdrop-blur-md border-b border-slate-900/[0.08] dark:border-white/[0.08]">
        <div className="max-w-5xl mx-auto h-[56px] px-4 sm:px-6 flex items-center justify-between gap-4">
          {/* Left: Brand */}
          <button
            type="button"
            onClick={() => navigateTo('dashboard')}
            className="tap-press flex items-center gap-2.5 min-h-[44px] cursor-pointer shrink-0"
          >
            <img src="/icon.svg" alt="ShiftLife" className="w-7 h-7 rounded-xl shadow-xs" />
            <span className="font-display text-base font-bold tracking-tight whitespace-nowrap text-[#0F172A] dark:text-[#F1F4F8]">
              ShiftLife
            </span>
          </button>

          {/* Center: 5 Primary Tabs (Desktop) */}
          <nav aria-label="Primary sections" className="hidden lg:flex items-center gap-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigateTo(item.id)}
                  className={`tap-press min-h-[40px] px-3.5 rounded-xl text-sm font-medium inline-flex items-center gap-2 cursor-pointer whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 font-semibold'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-900/[0.04] dark:hover:bg-white/[0.05]'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Right: Theme + Settings */}
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={handleToggleTheme}
              aria-label={darkMode ? 'Switch to light theme' : 'Switch to dark theme'}
              className="tap-press min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-900/[0.05] dark:hover:bg-white/[0.06] cursor-pointer"
            >
              {darkMode ? (
                <Sun className="w-[19px] h-[19px]" strokeWidth={1.75} />
              ) : (
                <Moon className="w-[19px] h-[19px]" strokeWidth={1.75} />
              )}
            </button>
            {account && (
              <button
                type="button"
                onClick={() => setShowAccountModal(true)}
                aria-label="Settings and app info"
                className="tap-press min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-900/[0.05] dark:hover:bg-white/[0.06] cursor-pointer"
              >
                <Settings className="w-[19px] h-[19px]" strokeWidth={1.75} />
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content Viewport */}
      <main className="flex-1 w-full max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 pt-5 pb-24 lg:py-8">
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

        {/* TAB 1: HOME */}
        {section === 'dashboard' && (
          <DashboardView
            uid={effectiveUid}
            displayName={effectiveDisplayName}
            myAvailability={myAvailability}
            shiftTypes={shiftTypes}
            rotaConfig={rotaConfig}
            rotaPatterns={rotaPatterns}
            dayOverrides={dayOverrides}
            manualShifts={manualShifts}
            myPartnerShifts={shifts}
            rosterCodes={rosterCodes}
            overtimeLogs={overtimeLogs}
            privateEvents={privateEvents}
            sharedEvents={sharedEvents}
            partnerSharedEvents={partnerSharedEvents}
            leaveAllowance={leaveAllowance}
            leaveRequests={leaveRequests}
            trips={trips}
            sharedTrips={sharedTrips}
            sleepLogs={sleepLogs}
            lifeTasks={lifeTasks}
            shoppingItems={shoppingItems}
            privateShoppingItems={privateShoppingItems}
            partnership={partnership}
            partnerDisplayName={partnerDisplayName}
            partnerAvailability={partnerAvailability}
            partnerShiftTypes={partnerShiftTypes}
            partnerRotaConfig={partnerRotaConfig}
            partnerRotaPatterns={partnerRotaPatterns}
            partnerManualShifts={partnerManualShifts}
            partnerShifts={partnerShifts}
            sevenDayViewStyle={sevenDayViewStyle}
            homeLayout={homeLayout}
            onChangeSevenDayViewStyle={handleChangeSevenDayViewStyle}
            onSaveHomeLayout={handleSaveHomeLayout}
            isOnline={isOnline && !offlineFallbackActive}
            offlineSavedAt={offlineSavedAt}
            onNavigate={navigateTo}
            onInspectDate={handleInspectDate}
            onOpenQuickAdd={handleOpenQuickAdd}
            onOpenPatternBuilder={() => {
              setEditingPattern(null);
              setShowPatternBuilder(true);
            }}
            onOpenRosterImport={handleOpenRosterImport}
          />
        )}

        {/* TAB 2: SCHEDULE (Calendar · Hours · Setup) */}
        {section === 'schedule' && (
          <div className="space-y-5">
            <div
              role="tablist"
              aria-label="Schedule sections"
              className="grid grid-cols-3 p-1 rounded-2xl bg-slate-200/70 dark:bg-[#111B2E] border border-slate-200/80 dark:border-white/[0.06]"
            >
              {(
                [
                  { id: 'calendar', label: 'Calendar' },
                  { id: 'hours', label: 'Hours' },
                  { id: 'setup', label: 'Setup' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={scheduleSubTab === tab.id}
                  onClick={() => setScheduleSubTab(tab.id)}
                  className={`min-h-[42px] rounded-xl text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                    scheduleSubTab === tab.id
                      ? 'bg-white dark:bg-[#1B2942] text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {scheduleSubTab === 'calendar' && (
              <div className="space-y-5">
                <ShiftCalendarView
                  uid={effectiveUid}
                  shiftTypes={shiftTypes}
                  rotaConfig={rotaConfig}
                  rotaPatterns={rotaPatterns}
                  dayOverrides={dayOverrides}
                  manualShifts={manualShifts}
                  myPartnerShifts={shifts}
                  overtimeLogs={overtimeLogs}
                  rosterCodes={rosterCodes}
                  privateEvents={privateEvents}
                  sharedEvents={sharedEvents}
                  partnerSharedEvents={partnerSharedEvents}
                  leaveAllowance={leaveAllowance}
                  homeTimeZone={homeTimeZone}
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

                <ScheduleRemindersPanel
                  uid={effectiveUid}
                  homeTimeZone={homeTimeZone}
                  shiftTypes={shiftTypes}
                  rotaConfig={rotaConfig}
                  rotaPatterns={rotaPatterns}
                  dayOverrides={dayOverrides}
                  manualShifts={manualShifts}
                  myPartnerShifts={shifts}
                  privateEvents={privateEvents}
                  sharedEvents={sharedEvents}
                  partnerSharedEvents={partnerSharedEvents}
                  partnership={partnership}
                  partnerDisplayName={partnerDisplayName}
                  isOnline={isOnline && !offlineFallbackActive}
                  onInspectDate={handleInspectDate}
                  onToast={(msg) => setImportToast(msg)}
                />

                <ImportedFilesPanel
                  uid={effectiveUid}
                  myPartnerShifts={shifts}
                  homeTimeZone={homeTimeZone}
                  isOnline={isOnline && !offlineFallbackActive}
                  onOpenRosterImport={handleOpenRosterImport}
                  onToast={(msg) => setImportToast(msg)}
                />
              </div>
            )}

            {scheduleSubTab === 'hours' && (
              <HoursAndLeaveView
                uid={effectiveUid}
                homeTimeZone={homeTimeZone}
                shiftTypes={shiftTypes}
                rotaConfig={rotaConfig}
                rotaPatterns={rotaPatterns}
                dayOverrides={dayOverrides}
                manualShifts={manualShifts}
                partnerShifts={shifts}
                overtimeLogs={overtimeLogs}
                isOnline={isOnline && !offlineFallbackActive}
              />
            )}

            {scheduleSubTab === 'setup' && (
              <ShiftSetupView
                uid={effectiveUid}
                shiftTypes={shiftTypes}
                rotaConfig={rotaConfig}
                rotaPatterns={rotaPatterns}
                dayOverrides={dayOverrides}
                manualShifts={manualShifts}
                rosterCodes={rosterCodes}
                myPartnerShifts={shifts}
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
          </div>
        )}

        {/* TAB 3: TIME OFF (Leave · Best Dates · Trips) */}
        {section === 'time_off' && (
          <div className="space-y-5">
            <div
              role="tablist"
              aria-label="Time Off sections"
              className="grid grid-cols-3 p-1 rounded-2xl bg-slate-200/70 dark:bg-[#111B2E] border border-slate-200/80 dark:border-white/[0.06]"
            >
              {(
                [
                  { id: 'leave', label: 'Leave' },
                  { id: 'suggestions', label: 'Best Dates' },
                  { id: 'trips', label: 'Trips' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={timeOffSubTab === tab.id}
                  onClick={() => setTimeOffSubTab(tab.id)}
                  className={`min-h-[42px] rounded-xl text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                    timeOffSubTab === tab.id
                      ? 'bg-white dark:bg-[#1B2942] text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <TimeOffView
              uid={effectiveUid}
              myDisplayName={effectiveDisplayName}
              subTab={timeOffSubTab}
              onChangeSubTab={setTimeOffSubTab}
              homeTimeZone={homeTimeZone}
              shiftTypes={shiftTypes}
              rotaConfig={rotaConfig}
              rotaPatterns={rotaPatterns}
              dayOverrides={dayOverrides}
              manualShifts={manualShifts}
              myPartnerShifts={shifts}
              myAvailability={myAvailability}
              leaveAllowance={leaveAllowance}
              leaveRequests={leaveRequests}
              trips={trips}
              sharedTrips={sharedTrips}
              partnership={partnership}
              partnerDisplayName={partnerDisplayName}
              partnerAvailability={partnerAvailability}
              partnerShiftTypes={partnerShiftTypes}
              partnerRotaConfig={partnerRotaConfig}
              partnerRotaPatterns={partnerRotaPatterns}
              partnerManualShifts={partnerManualShifts}
              partnerShifts={partnerShifts}
              isOnline={isOnline && !offlineFallbackActive}
              onInspectDate={handleInspectDate}
              onToast={(msg) => setImportToast(msg)}
            />
          </div>
        )}

        {/* TAB 4: TOGETHER (Plans · Groceries) */}
        {section === 'together' && account && (
          <div className="space-y-5">
            <div
              role="tablist"
              aria-label="Together sections"
              className="grid grid-cols-2 p-1 rounded-2xl bg-slate-200/70 dark:bg-[#111B2E] border border-slate-200/80 dark:border-white/[0.06]"
            >
              {(
                [
                  { id: 'plans', label: 'Plans' },
                  {
                    id: 'groceries',
                    label: `Groceries${
                      shoppingItems.filter((i) => !i.checked).length > 0
                        ? ` (${shoppingItems.filter((i) => !i.checked).length})`
                        : ''
                    }`,
                  },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={togetherSubTab === tab.id}
                  onClick={() => setTogetherSubTab(tab.id)}
                  className={`min-h-[42px] rounded-xl text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                    togetherSubTab === tab.id
                      ? 'bg-white dark:bg-[#1B2942] text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <TogetherView
              uid={effectiveUid}
              subTab={togetherSubTab}
              isOnline={isOnline && !offlineFallbackActive}
              onChangeSubTab={setTogetherSubTab}
              account={account}
              myAvailability={myAvailability}
              partnership={partnership}
              extraPartnerships={extraPartnerships}
              partnerDisplayName={partnerDisplayName}
              partnerAvailability={partnerAvailability}
              myRotaConfig={rotaConfig}
              myRotaPatterns={rotaPatterns}
              myShiftTypes={shiftTypes}
              myDayOverrides={dayOverrides}
              myManualShifts={manualShifts}
              myShifts={shifts}
              myRosterCodes={rosterCodes}
              myPrivateEvents={privateEvents}
              myOvertimeLogs={overtimeLogs}
              partnerRotaConfig={partnerRotaConfig}
              partnerRotaPatterns={partnerRotaPatterns}
              partnerShiftTypes={partnerShiftTypes}
              partnerManualShifts={partnerManualShifts}
              partnerShifts={partnerShifts}
              mySharedEvents={sharedEvents}
              partnerSharedEvents={partnerSharedEvents}
              myInvites={myInvites}
              acceptedInvites={acceptedInvites}
              privateEventsCount={privateEvents.length}
              overtimeLogsCount={overtimeLogs.length}
              wellbeingLogsCount={
                sleepLogs.length + wellbeingCheckins.length + exercisePlans.length
              }
              privateLifeCount={
                lifeTasks.length +
                habits.length +
                goals.length +
                privateShoppingItems.length +
                projects.length
              }
              shoppingItems={shoppingItems}
              coupleIdeas={coupleIdeas}
              householdNotes={householdNotes}
              initialInviteCode={pendingInviteCode}
              onClearInitialInvite={handleClearInitialInvite}
              onOpenRosterImport={handleOpenRosterImport}
              combinedCalendarViewStyle={combinedCalendarViewStyle}
              onChangeCombinedCalendarViewStyle={handleChangeCombinedCalendarViewStyle}
            />
          </div>
        )}

        {section === 'together' && !account && (
          <div className="rounded-3xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#111726] p-6 text-sm text-slate-600 dark:text-slate-300">
            Partner linking and live groceries require an internet connection. Your Home screen and
            Schedule remain available offline.
          </div>
        )}

        {/* TAB 5: YOU (Wellbeing · Life · Insights) */}
        {section === 'you' && (
          <div className="space-y-5">
            <div
              role="tablist"
              aria-label="You sections"
              className="grid grid-cols-3 p-1 rounded-2xl bg-slate-200/70 dark:bg-[#111B2E] border border-slate-200/80 dark:border-white/[0.06]"
            >
              {(
                [
                  { id: 'wellbeing', label: 'Wellbeing' },
                  { id: 'life', label: 'Life' },
                  { id: 'insights', label: 'Insights' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={youSubTab === tab.id}
                  onClick={() => setYouSubTab(tab.id)}
                  className={`min-h-[42px] rounded-xl text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                    youSubTab === tab.id
                      ? 'bg-white dark:bg-[#1B2942] text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {youSubTab === 'wellbeing' && (
              <WellbeingView
                uid={effectiveUid}
                homeTimeZone={homeTimeZone}
                sleepLogs={sleepLogs}
                wellbeingCheckins={wellbeingCheckins}
                exercisePlans={exercisePlans}
                rotaConfig={rotaConfig}
                rotaPatterns={rotaPatterns}
                shiftTypes={shiftTypes}
                dayOverrides={overridesByDate}
                manualShifts={manualShifts}
                partnerShifts={shifts}
                onToast={(msg) => setImportToast(msg)}
              />
            )}

            {youSubTab === 'life' && account && (
              <LifeView
                uid={effectiveUid}
                account={account}
                homeTimeZone={homeTimeZone}
                tasks={lifeTasks}
                habits={habits}
                goals={goals}
                privateShoppingItems={privateShoppingItems}
                sharedShoppingItems={shoppingItems}
                projects={projects}
                partnership={partnership}
                partnerDisplayName={partnerDisplayName || 'Partner'}
                onToast={(msg) => setImportToast(msg)}
              />
            )}

            {youSubTab === 'life' && !account && (
              <div className="rounded-3xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#111726] p-6 text-sm text-slate-600 dark:text-slate-300">
                Reconnect to sync your tasks, habits, lists, and projects.
              </div>
            )}

            {youSubTab === 'insights' && (
              <InsightsView
                uid={effectiveUid}
                isOnline={isOnline && !offlineFallbackActive}
                aiAssistantEnabled={Boolean(account?.aiAssistantEnabled)}
                homeTimeZone={homeTimeZone}
                myAvailability={myAvailability}
                shiftTypes={shiftTypes}
                rotaConfig={rotaConfig}
                rotaPatterns={rotaPatterns}
                dayOverrides={dayOverrides}
                manualShifts={manualShifts}
                myPartnerShifts={shifts}
                overtimeLogs={overtimeLogs}
                sleepLogs={sleepLogs}
                wellbeingCheckins={wellbeingCheckins}
                exercisePlans={exercisePlans}
                privateEvents={privateEvents}
                sharedEvents={sharedEvents}
                lifeTasks={lifeTasks}
                habits={habits}
                goals={goals}
                projects={projects}
                partnership={partnership}
                partnerDisplayName={partnerDisplayName}
                partnerAvailability={partnerAvailability}
                partnerShiftTypes={partnerShiftTypes}
                partnerRotaConfig={partnerRotaConfig}
                partnerRotaPatterns={partnerRotaPatterns}
                partnerManualShifts={partnerManualShifts}
                partnerShifts={partnerShifts}
                partnerSharedEvents={partnerSharedEvents}
                coupleIdeas={coupleIdeas}
                onNavigate={navigateTo}
                onInspectDate={handleInspectDate}
              />
            )}
          </div>
        )}
      </main>

      {/* Mobile 5-Tab Bottom Navigation Bar */}
      <nav
        aria-label="Bottom navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 border-t border-slate-900/[0.08] dark:border-white/[0.08] bg-[#F3F6FB]/95 dark:bg-[#0A1120]/95 backdrop-blur-md pb-safe"
      >
        <div className="grid grid-cols-5 h-[58px] max-w-lg mx-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateTo(item.id)}
                className={`tap-press relative min-h-[44px] flex flex-col items-center justify-center gap-1 cursor-pointer transition-colors ${
                  active
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute top-0 left-1/2 -translate-x-1/2 w-7 h-[2.5px] rounded-full bg-amber-500 dark:bg-amber-400"
                  />
                )}
                <Icon className="w-[20px] h-[20px] shrink-0" />
                <span
                  className={`text-[11px] leading-none whitespace-nowrap ${
                    active ? 'font-semibold' : 'font-medium'
                  }`}
                >
                  {item.label}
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
          homeTimeZone={homeTimeZone}
          existingPartnerShifts={shifts}
          rosterCodes={rosterCodes}
          dayOverrides={dayOverrides}
          leaveAllowance={leaveAllowance}
          leaveRequests={leaveRequests}
          shiftTypes={shiftTypes}
          rotaConfig={rotaConfig}
          rotaPatterns={rotaPatterns}
          initialTab={rosterImportModal.initialTab}
          onClose={() => setRosterImportModal({ open: false })}
          onSaved={(msg) => setImportToast(msg)}
        />
      )}

      {/* Account, Export & Delete Modal */}
      {showAccountModal && account && (
        <AccountModal
          account={account}
          sevenDayViewStyle={sevenDayViewStyle}
          combinedCalendarViewStyle={combinedCalendarViewStyle}
          onChangeSevenDayViewStyle={handleChangeSevenDayViewStyle}
          onChangeCombinedCalendarViewStyle={handleChangeCombinedCalendarViewStyle}
          onResetHomeLayout={handleResetHomeLayout}
          onClose={() => setShowAccountModal(false)}
          onSignOut={handleSignOut}
          onThemePreferenceChanged={(pref) => setThemePref(pref)}
        />
      )}

      <OfflineIndicator />
    </div>
  );
}
