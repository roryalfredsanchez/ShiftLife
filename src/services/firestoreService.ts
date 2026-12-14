import { deleteUser, reauthenticateWithPopup, type User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from '../firebase';
import type {
  AvailabilityStatus,
  Budget,
  CurrencyCode,
  DayOverride,
  DayOverrideType,
  EventKind,
  Goal,
  Habit,
  LifeTask,
  ManualShift,
  MoneyEntry,
  MoneyEntryType,
  PartnerAvailability,
  PartnerInvite,
  PartnerShift,
  Partnership,
  PrivateEvent,
  PrivateNote,
  PrivateShiftDetail,
  Recurrence,
  RotaConfig,
  SharedEvent,
  ShiftCategory,
  ShiftColor,
  ShiftKind,
  ShiftType,
  SleepLog,
  SleepType,
  TaskPriority,
  ThemePreference,
  UserAccount,
  WellbeingCheckin,
  WellbeingMood,
} from '../types';
import {
  calculateHabitStreak,
  clampNum,
  clampStr,
  computeEstimatedShiftPay,
  computeHoursBetween,
  generateInviteCode,
  makePairId,
  makeSafeId,
} from '../utils/format';
import { clearOfflineRotaCache } from '../utils/offlineRotaCache';
import { DEFAULT_TIME_ZONE } from '../utils/rotaEngine';

// ============================================================================
// USER ACCOUNT & AVAILABILITY BOOTSTRAP
// ============================================================================

export async function ensureUserInitialized(firebaseUser: User): Promise<UserAccount> {
  const uid = firebaseUser.uid;
  const userRef = doc(db, 'users', uid);
  const availRef = doc(db, 'users', uid, 'partnerAvailability', 'current');
  const displayName = clampStr(firebaseUser.displayName || 'ShiftLife Member', 80) || 'ShiftLife Member';
  const email = clampStr(firebaseUser.email || '', 254);

  try {
    const existingSnap = await getDoc(userRef);
    const availSnap = await getDoc(availRef);

    if (existingSnap.exists()) {
      const account = existingSnap.data() as UserAccount;
      if (!availSnap.exists()) {
        await setDoc(availRef, {
          ownerId: uid,
          displayName: account.displayName,
          status: 'free' as AvailabilityStatus,
          statusUntil: '',
          label: '',
          updatedAt: serverTimestamp(),
        });
      }
      return account;
    }

    const batch = writeBatch(db);
    const newAccount: Omit<UserAccount, 'createdAt' | 'updatedAt'> & {
      createdAt: ReturnType<typeof serverTimestamp>;
      updatedAt: ReturnType<typeof serverTimestamp>;
    } = {
      uid,
      displayName,
      email,
      themePreference: 'dark',
      currency: 'GBP',
      defaultHourlyRate: 0,
      overtimeMultiplier: 1.5,
      workPattern: 'Flexible Schedule',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    batch.set(userRef, newAccount);
    batch.set(availRef, {
      ownerId: uid,
      displayName,
      status: 'free' as AvailabilityStatus,
      statusUntil: '',
      label: '',
      updatedAt: serverTimestamp(),
    });
    await batch.commit();

    return {
      uid,
      displayName,
      email,
      themePreference: 'dark',
      currency: 'GBP',
      defaultHourlyRate: 0,
      overtimeMultiplier: 1.5,
      workPattern: 'Flexible Schedule',
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}`);
  }
}

export async function updateUserAccount(
  uid: string,
  updates: {
    displayName: string;
    themePreference: ThemePreference;
    currency: CurrencyCode;
    defaultHourlyRate: number;
    overtimeMultiplier: number;
    workPattern: string;
  }
): Promise<void> {
  const path = `users/${uid}`;
  const cleanName = clampStr(updates.displayName, 80) || 'ShiftLife Member';
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'users', uid), {
      displayName: cleanName,
      themePreference: updates.themePreference,
      currency: updates.currency,
      defaultHourlyRate: clampNum(updates.defaultHourlyRate, 0, 10000),
      overtimeMultiplier: clampNum(updates.overtimeMultiplier, 1, 5),
      workPattern: clampStr(updates.workPattern, 60) || 'Flexible Schedule',
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'users', uid, 'partnerAvailability', 'current'), {
      displayName: cleanName,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updatePartnerAvailability(
  uid: string,
  displayName: string,
  status: AvailabilityStatus,
  statusUntil: string,
  label: string
): Promise<void> {
  const path = `users/${uid}/partnerAvailability/current`;
  const ref = doc(db, 'users', uid, 'partnerAvailability', 'current');
  try {
    const snap = await getDoc(ref);
    const payload = {
      displayName: clampStr(displayName, 80) || 'ShiftLife Member',
      status,
      statusUntil: clampStr(statusUntil, 40),
      label: clampStr(label, 120),
      updatedAt: serverTimestamp(),
    };
    if (snap.exists()) {
      await updateDoc(ref, payload);
    } else {
      await setDoc(ref, {
        ownerId: uid,
        ...payload,
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// ============================================================================
// SHIFTS & TRIPS (ATOMIC SPLIT: PARTNER TIMING + PRIVATE PAY/NOTES)
// ============================================================================

export interface ShiftFormInput {
  id?: string;
  title: string;
  kind: ShiftKind;
  shiftCategory: ShiftCategory;
  startAt: string;
  endAt: string;
  location: string;
  // Strictly private fields stored in privateShiftDetails/{shiftId}
  hourlyRate: number;
  overtimeHours: number;
  overtimeMultiplier: number;
  shiftAllowance: number;
  privateNotes: string;
}

export async function saveShiftWithPrivateDetails(
  uid: string,
  input: ShiftFormInput
): Promise<string> {
  const isUpdate = Boolean(input.id);
  const shiftId = input.id || makeSafeId('shf');
  const partnerRef = doc(db, 'users', uid, 'partnerShifts', shiftId);
  const privateRef = doc(db, 'users', uid, 'privateShiftDetails', shiftId);

  const totalHours = computeHoursBetween(input.startAt, input.endAt);
  const hourlyRate = clampNum(input.hourlyRate, 0, 10000);
  const overtimeHours = clampNum(input.overtimeHours, 0, 72);
  const overtimeMultiplier = clampNum(input.overtimeMultiplier, 1, 5);
  const shiftAllowance = clampNum(input.shiftAllowance, 0, 50000);
  const estimatedPay = clampNum(
    computeEstimatedShiftPay(totalHours, hourlyRate, overtimeHours, overtimeMultiplier, shiftAllowance),
    0,
    500000
  );

  try {
    const batch = writeBatch(db);
    if (isUpdate) {
      batch.update(partnerRef, {
        title: clampStr(input.title, 100) || 'Shift',
        kind: input.kind,
        shiftCategory: input.shiftCategory,
        startAt: clampStr(input.startAt, 40),
        endAt: clampStr(input.endAt, 40),
        location: clampStr(input.location, 100),
        updatedAt: serverTimestamp(),
      });

      const privateSnap = await getDoc(privateRef);
      if (privateSnap.exists()) {
        batch.update(privateRef, {
          hourlyRate,
          overtimeHours,
          overtimeMultiplier,
          shiftAllowance,
          estimatedPay,
          privateNotes: clampStr(input.privateNotes, 1000),
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(privateRef, {
          ownerId: uid,
          shiftId,
          hourlyRate,
          overtimeHours,
          overtimeMultiplier,
          shiftAllowance,
          estimatedPay,
          privateNotes: clampStr(input.privateNotes, 1000),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } else {
      batch.set(partnerRef, {
        ownerId: uid,
        title: clampStr(input.title, 100) || 'Shift',
        kind: input.kind,
        shiftCategory: input.shiftCategory,
        startAt: clampStr(input.startAt, 40),
        endAt: clampStr(input.endAt, 40),
        location: clampStr(input.location, 100),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batch.set(privateRef, {
        ownerId: uid,
        shiftId,
        hourlyRate,
        overtimeHours,
        overtimeMultiplier,
        shiftAllowance,
        estimatedPay,
        privateNotes: clampStr(input.privateNotes, 1000),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
    return shiftId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/partnerShifts/${shiftId}`);
  }
}

export async function deleteShiftWithPrivateDetails(uid: string, shiftId: string): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'users', uid, 'partnerShifts', shiftId));
    batch.delete(doc(db, 'users', uid, 'privateShiftDetails', shiftId));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/partnerShifts/${shiftId}`);
  }
}

// ============================================================================
// EVENTS & REMINDERS (PRIVATE BY DEFAULT; ATOMIC MOVE TO/FROM SHARED)
// ============================================================================

export interface EventFormInput {
  title: string;
  kind: EventKind;
  startAt: string;
  endAt: string;
  location: string;
  note: string;
  isShared: boolean;
}

export async function createEventOrReminder(uid: string, input: EventFormInput): Promise<string> {
  const eventId = makeSafeId('evt');
  const colName = input.isShared ? 'sharedEvents' : 'privateEvents';
  const ref = doc(db, 'users', uid, colName, eventId);

  try {
    if (input.isShared) {
      await setDoc(ref, {
        ownerId: uid,
        title: clampStr(input.title, 120) || 'Shared Event',
        kind: input.kind,
        startAt: clampStr(input.startAt, 40),
        endAt: clampStr(input.endAt, 40),
        location: clampStr(input.location, 100),
        sharedNote: clampStr(input.note, 400),
        completed: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerId: uid,
        title: clampStr(input.title, 120) || 'Private Event',
        kind: input.kind,
        startAt: clampStr(input.startAt, 40),
        endAt: clampStr(input.endAt, 40),
        location: clampStr(input.location, 100),
        notes: clampStr(input.note, 1000),
        completed: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return eventId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `users/${uid}/${colName}/${eventId}`);
  }
}

export async function toggleEventCompleted(
  uid: string,
  eventId: string,
  isShared: boolean,
  completed: boolean
): Promise<void> {
  const colName = isShared ? 'sharedEvents' : 'privateEvents';
  try {
    await updateDoc(doc(db, 'users', uid, colName, eventId), {
      completed,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}/${colName}/${eventId}`);
  }
}

export async function moveEventPrivacy(
  uid: string,
  event: PrivateEvent | SharedEvent,
  currentlyShared: boolean
): Promise<void> {
  const batch = writeBatch(db);
  const privateRef = doc(db, 'users', uid, 'privateEvents', event.id);
  const sharedRef = doc(db, 'users', uid, 'sharedEvents', event.id);

  try {
    if (currentlyShared) {
      const sh = event as SharedEvent;
      batch.delete(sharedRef);
      batch.set(privateRef, {
        ownerId: uid,
        title: clampStr(sh.title, 120),
        kind: sh.kind,
        startAt: clampStr(sh.startAt, 40),
        endAt: clampStr(sh.endAt, 40),
        location: clampStr(sh.location, 100),
        notes: clampStr(sh.sharedNote, 1000),
        completed: sh.completed,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const pr = event as PrivateEvent;
      batch.delete(privateRef);
      batch.set(sharedRef, {
        ownerId: uid,
        title: clampStr(pr.title, 120),
        kind: pr.kind,
        startAt: clampStr(pr.startAt, 40),
        endAt: clampStr(pr.endAt, 40),
        location: clampStr(pr.location, 100),
        sharedNote: clampStr(pr.notes, 400),
        completed: pr.completed,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/events/${event.id}`);
  }
}

export async function deleteEventOrReminder(
  uid: string,
  eventId: string,
  isShared: boolean
): Promise<void> {
  const colName = isShared ? 'sharedEvents' : 'privateEvents';
  try {
    await deleteDoc(doc(db, 'users', uid, colName, eventId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/${colName}/${eventId}`);
  }
}

// ============================================================================
// WELLBEING (STRICTLY PRIVATE: SLEEP LOGS & ENERGY/FATIGUE CHECK-INS)
// ============================================================================

export async function createSleepLog(
  uid: string,
  input: {
    date: string;
    bedtime: string;
    wakeTime: string;
    durationHours: number;
    quality: number;
    sleepType: SleepType;
    notes: string;
  }
): Promise<void> {
  const id = makeSafeId('slp');
  try {
    await setDoc(doc(db, 'users', uid, 'sleepLogs', id), {
      ownerId: uid,
      date: input.date,
      bedtime: clampStr(input.bedtime, 10),
      wakeTime: clampStr(input.wakeTime, 10),
      durationHours: clampNum(input.durationHours, 0.25, 24),
      quality: clampNum(Math.round(input.quality), 1, 5),
      sleepType: input.sleepType,
      notes: clampStr(input.notes, 600),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `users/${uid}/sleepLogs/${id}`);
  }
}

export async function deleteSleepLog(uid: string, id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', uid, 'sleepLogs', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/sleepLogs/${id}`);
  }
}

export async function createWellbeingCheckin(
  uid: string,
  input: {
    date: string;
    energyLevel: number;
    fatigueLevel: number;
    mood: WellbeingMood;
    caffeineCutoffOk: boolean;
    notes: string;
  }
): Promise<void> {
  const id = makeSafeId('wbc');
  try {
    await setDoc(doc(db, 'users', uid, 'wellbeingCheckins', id), {
      ownerId: uid,
      date: input.date,
      energyLevel: clampNum(Math.round(input.energyLevel), 1, 5),
      fatigueLevel: clampNum(Math.round(input.fatigueLevel), 1, 5),
      mood: input.mood,
      caffeineCutoffOk: Boolean(input.caffeineCutoffOk),
      notes: clampStr(input.notes, 600),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `users/${uid}/wellbeingCheckins/${id}`);
  }
}

export async function deleteWellbeingCheckin(uid: string, id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', uid, 'wellbeingCheckins', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/wellbeingCheckins/${id}`);
  }
}

// ============================================================================
// MY MONEY (STRICTLY PRIVATE: PAY, OVERTIME, BILLS, EXPENSES, BUDGETS)
// ============================================================================

export async function createMoneyEntry(
  uid: string,
  input: {
    type: MoneyEntryType;
    title: string;
    category: string;
    amount: number;
    date: string;
    dueDate: string;
    isPaid: boolean;
    recurring: Recurrence;
    notes: string;
  }
): Promise<void> {
  const id = makeSafeId('mon');
  try {
    await setDoc(doc(db, 'users', uid, 'moneyEntries', id), {
      ownerId: uid,
      type: input.type,
      title: clampStr(input.title, 120) || 'Entry',
      category: clampStr(input.category, 50) || 'General',
      amount: clampNum(input.amount, 0, 10000000),
      date: input.date,
      dueDate: clampStr(input.dueDate, 10),
      isPaid: Boolean(input.isPaid),
      recurring: input.recurring,
      notes: clampStr(input.notes, 600),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `users/${uid}/moneyEntries/${id}`);
  }
}

export async function toggleMoneyEntryPaid(
  uid: string,
  id: string,
  isPaid: boolean
): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', uid, 'moneyEntries', id), {
      isPaid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}/moneyEntries/${id}`);
  }
}

export async function deleteMoneyEntry(uid: string, id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', uid, 'moneyEntries', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/moneyEntries/${id}`);
  }
}

export async function createBudget(
  uid: string,
  category: string,
  monthlyLimit: number
): Promise<void> {
  const id = makeSafeId('bud');
  try {
    await setDoc(doc(db, 'users', uid, 'budgets', id), {
      ownerId: uid,
      category: clampStr(category, 50) || 'General',
      monthlyLimit: clampNum(monthlyLimit, 1, 10000000),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `users/${uid}/budgets/${id}`);
  }
}

export async function deleteBudget(uid: string, id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', uid, 'budgets', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/budgets/${id}`);
  }
}

// ============================================================================
// MY LIFE (STRICTLY PRIVATE: TASKS, HABITS, GOALS, NOTES)
// ============================================================================

export async function createLifeTask(
  uid: string,
  input: { title: string; priority: TaskPriority; dueDate: string; notes: string }
): Promise<void> {
  const id = makeSafeId('tsk');
  try {
    await setDoc(doc(db, 'users', uid, 'lifeTasks', id), {
      ownerId: uid,
      title: clampStr(input.title, 140) || 'Task',
      priority: input.priority,
      dueDate: clampStr(input.dueDate, 10),
      completed: false,
      notes: clampStr(input.notes, 600),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `users/${uid}/lifeTasks/${id}`);
  }
}

export async function toggleLifeTask(uid: string, id: string, completed: boolean): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', uid, 'lifeTasks', id), {
      completed,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}/lifeTasks/${id}`);
  }
}

export async function deleteLifeTask(uid: string, id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', uid, 'lifeTasks', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/lifeTasks/${id}`);
  }
}

export async function createHabit(
  uid: string,
  title: string,
  targetPerWeek: number
): Promise<void> {
  const id = makeSafeId('hab');
  try {
    await setDoc(doc(db, 'users', uid, 'habits', id), {
      ownerId: uid,
      title: clampStr(title, 100) || 'Habit',
      targetPerWeek: clampNum(Math.round(targetPerWeek), 1, 7),
      completedDates: [],
      streakCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `users/${uid}/habits/${id}`);
  }
}

export async function toggleHabitForDate(
  uid: string,
  habit: Habit,
  dateStr: string
): Promise<void> {
  const exists = habit.completedDates.includes(dateStr);
  const nextDates = exists
    ? habit.completedDates.filter((d) => d !== dateStr)
    : [dateStr, ...habit.completedDates].sort().reverse().slice(0, 60);
  const streakCount = calculateHabitStreak(nextDates);

  try {
    await updateDoc(doc(db, 'users', uid, 'habits', habit.id), {
      completedDates: nextDates,
      streakCount,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}/habits/${habit.id}`);
  }
}

export async function deleteHabit(uid: string, id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', uid, 'habits', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/habits/${id}`);
  }
}

export async function createGoal(
  uid: string,
  input: {
    title: string;
    category: string;
    targetValue: number;
    currentValue: number;
    unit: string;
    targetDate: string;
    notes: string;
  }
): Promise<void> {
  const id = makeSafeId('gol');
  try {
    await setDoc(doc(db, 'users', uid, 'goals', id), {
      ownerId: uid,
      title: clampStr(input.title, 120) || 'Goal',
      category: clampStr(input.category, 50) || 'Personal',
      targetValue: clampNum(input.targetValue, 1, 100000000),
      currentValue: clampNum(input.currentValue, 0, 100000000),
      unit: clampStr(input.unit, 30) || 'units',
      targetDate: clampStr(input.targetDate, 10),
      notes: clampStr(input.notes, 600),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `users/${uid}/goals/${id}`);
  }
}

export async function updateGoalProgress(
  uid: string,
  id: string,
  currentValue: number
): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', uid, 'goals', id), {
      currentValue: clampNum(currentValue, 0, 100000000),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}/goals/${id}`);
  }
}

export async function deleteGoal(uid: string, id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', uid, 'goals', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/goals/${id}`);
  }
}

export async function createPrivateNote(
  uid: string,
  title: string,
  body: string
): Promise<void> {
  const id = makeSafeId('not');
  try {
    await setDoc(doc(db, 'users', uid, 'notes', id), {
      ownerId: uid,
      title: clampStr(title, 120) || 'Untitled Note',
      body: clampStr(body, 4000),
      pinned: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `users/${uid}/notes/${id}`);
  }
}

export async function togglePinNote(uid: string, id: string, pinned: boolean): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', uid, 'notes', id), {
      pinned,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}/notes/${id}`);
  }
}

export async function deletePrivateNote(uid: string, id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', uid, 'notes', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/notes/${id}`);
  }
}

// ============================================================================
// PARTNER INVITATIONS & ATOMIC PARTNERSHIP LINK / INSTANT UNLINK
// ============================================================================

export async function createPartnerInvite(
  uid: string,
  displayName: string
): Promise<string> {
  const inviteCode = generateInviteCode();
  const expiresAt = Timestamp.fromMillis(Date.now() + 7 * 24 * 60 * 60 * 1000);
  try {
    await setDoc(doc(db, 'partnerInvites', inviteCode), {
      inviteCode,
      inviterUid: uid,
      inviterDisplayName: clampStr(displayName, 80) || 'ShiftLife Member',
      status: 'pending',
      acceptedByUid: '',
      createdAt: serverTimestamp(),
      expiresAt,
      updatedAt: serverTimestamp(),
    });
    return inviteCode;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `partnerInvites/${inviteCode}`);
  }
}

export async function lookupPartnerInvite(rawCode: string): Promise<PartnerInvite | null> {
  const code = rawCode.trim().toUpperCase();
  if (!/^[A-Z0-9-]{8,32}$/.test(code)) return null;
  try {
    const snap = await getDoc(doc(db, 'partnerInvites', code));
    if (!snap.exists()) return null;
    return snap.data() as PartnerInvite;
  } catch (error) {
    // Tightened security rules deny reads on expired, revoked, or already-accepted invites
    // to prevent metadata disclosure to unrelated users. Return null without leaking existence.
    const fbCode = (error as { code?: string })?.code;
    if (fbCode === 'permission-denied') {
      return null;
    }
    handleFirestoreError(error, OperationType.GET, `partnerInvites/${code}`);
  }
}

export async function revokePartnerInvite(inviteCode: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'partnerInvites', inviteCode), {
      status: 'revoked',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `partnerInvites/${inviteCode}`);
  }
}

export async function acceptPartnerInviteAtomically(
  acceptorUid: string,
  acceptorDisplayName: string,
  invite: PartnerInvite
): Promise<string> {
  if (invite.inviterUid === acceptorUid) {
    throw new Error('You cannot link with your own invitation code.');
  }
  const pid = makePairId(invite.inviterUid, acceptorUid);
  const inviterIsA = invite.inviterUid < acceptorUid;
  const userA = inviterIsA ? invite.inviterUid : acceptorUid;
  const userB = inviterIsA ? acceptorUid : invite.inviterUid;
  const userADisplayName = inviterIsA
    ? clampStr(invite.inviterDisplayName, 80)
    : clampStr(acceptorDisplayName, 80) || 'Partner';
  const userBDisplayName = inviterIsA
    ? clampStr(acceptorDisplayName, 80) || 'Partner'
    : clampStr(invite.inviterDisplayName, 80);

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'partnerInvites', invite.inviteCode), {
      status: 'accepted',
      acceptedByUid: acceptorUid,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'partnerships', pid), {
      pairId: pid,
      userA,
      userB,
      members: [userA, userB],
      userADisplayName,
      userBDisplayName,
      inviteCode: invite.inviteCode,
      status: 'active',
      linkedAt: serverTimestamp(),
    });
    await batch.commit();
    return pid;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `partnerships/${pid}`);
  }
}

export async function unlinkPartnershipImmediately(pairId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'partnerships', pairId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `partnerships/${pairId}`);
  }
}

// ============================================================================
// V1 SHIFT TYPES, REPEATING ROTA CONFIG & SINGLE-DAY OVERRIDES
// ============================================================================

export interface ShiftTypeFormInput {
  id?: string;
  name: string;
  code: string;
  isOff: boolean;
  startTime: string;
  endTime: string;
  unpaidBreakMinutes: number;
  color: ShiftColor;
}

export async function saveShiftType(uid: string, input: ShiftTypeFormInput): Promise<string> {
  const isUpdate = Boolean(input.id);
  const typeId = input.id || makeSafeId('st');
  const ref = doc(db, 'users', uid, 'shiftTypes', typeId);
  const cleanName = clampStr(input.name, 40) || (input.isOff ? 'Off' : 'Shift');
  const cleanCode =
    clampStr(input.code.toUpperCase(), 6) ||
    cleanName.replace(/[^a-zA-Z0-9]/g, '').slice(0, 3).toUpperCase() ||
    'SHF';
  const startTime = input.isOff ? '' : clampStr(input.startTime, 5);
  const endTime = input.isOff ? '' : clampStr(input.endTime, 5);
  const unpaidBreakMinutes = input.isOff ? 0 : clampNum(Math.round(input.unpaidBreakMinutes), 0, 240);

  try {
    if (isUpdate) {
      await updateDoc(ref, {
        name: cleanName,
        code: cleanCode,
        isOff: Boolean(input.isOff),
        startTime,
        endTime,
        unpaidBreakMinutes,
        color: input.color,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerId: uid,
        name: cleanName,
        code: cleanCode,
        isOff: Boolean(input.isOff),
        startTime,
        endTime,
        unpaidBreakMinutes,
        color: input.color,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return typeId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/shiftTypes/${typeId}`);
  }
}

export async function deleteShiftType(uid: string, typeId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', uid, 'shiftTypes', typeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/shiftTypes/${typeId}`);
  }
}

export async function saveRotaConfig(
  uid: string,
  input: {
    patternName: string;
    cycleStartDate: string;
    cycleDays: string[];
    timeZone: string;
  }
): Promise<void> {
  const ref = doc(db, 'users', uid, 'rotaConfig', 'active');
  const cleanDays = input.cycleDays.filter((id) => /^[a-zA-Z0-9_-]{1,128}$/.test(id)).slice(0, 84);
  if (cleanDays.length === 0) {
    throw new Error('Repeating pattern must include at least 1 day.');
  }
  const payload = {
    patternName: clampStr(input.patternName, 80) || 'My Shift Pattern',
    cycleStartDate: clampStr(input.cycleStartDate, 10),
    cycleDays: cleanDays,
    timeZone: clampStr(input.timeZone, 60) || DEFAULT_TIME_ZONE,
    updatedAt: serverTimestamp(),
  };

  try {
    const existingSnap = await getDoc(ref);
    if (existingSnap.exists()) {
      await updateDoc(ref, payload);
    } else {
      await setDoc(ref, {
        ownerId: uid,
        ...payload,
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/rotaConfig/active`);
  }
}

export async function deleteRotaConfig(uid: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', uid, 'rotaConfig', 'active'));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/rotaConfig/active`);
  }
}

export interface EditablePatternShiftTypeInput {
  id: string;
  isExisting: boolean;
  name: string;
  code: string;
  isOff: boolean;
  startTime: string;
  endTime: string;
  unpaidBreakMinutes: number;
  color: ShiftColor;
}

/**
 * Atomically saves a user's customised shift types and repeating pattern config.
 * Never touches or deletes existing manualShifts.
 */
export async function savePatternWithShiftTypes(
  uid: string,
  input: {
    patternName: string;
    cycleStartDate: string;
    timeZone: string;
    shiftTypes: EditablePatternShiftTypeInput[];
    cycleDays: string[];
  }
): Promise<void> {
  const usedIds = new Set(input.cycleDays);
  const relevantTypes = input.shiftTypes.filter((st) => usedIds.has(st.id));

  if (relevantTypes.length === 0 || input.cycleDays.length === 0) {
    throw new Error('Add at least one day to your repeating pattern before saving.');
  }

  try {
    const batch = writeBatch(db);
    const resolvedIdMap = new Map<string, string>();

    for (const st of relevantTypes) {
      const cleanName = clampStr(st.name, 40) || (st.isOff ? 'Off' : 'Shift');
      const cleanCode =
        clampStr(st.code.toUpperCase(), 6) ||
        cleanName.replace(/[^a-zA-Z0-9]/g, '').slice(0, 3).toUpperCase() ||
        'SHF';
      const startTime = st.isOff ? '' : clampStr(st.startTime, 5);
      const endTime = st.isOff ? '' : clampStr(st.endTime, 5);
      const unpaidBreakMinutes = st.isOff
        ? 0
        : clampNum(Math.round(st.unpaidBreakMinutes), 0, 240);

      const finalId = st.isExisting ? st.id : makeSafeId('st');
      resolvedIdMap.set(st.id, finalId);
      const stRef = doc(db, 'users', uid, 'shiftTypes', finalId);

      if (st.isExisting) {
        batch.update(stRef, {
          name: cleanName,
          code: cleanCode,
          isOff: Boolean(st.isOff),
          startTime,
          endTime,
          unpaidBreakMinutes,
          color: st.color,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(stRef, {
          ownerId: uid,
          name: cleanName,
          code: cleanCode,
          isOff: Boolean(st.isOff),
          startTime,
          endTime,
          unpaidBreakMinutes,
          color: st.color,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }

    const finalCycleDays = input.cycleDays
      .map((draftId) => resolvedIdMap.get(draftId) ?? draftId)
      .filter((id) => /^[a-zA-Z0-9_-]{1,128}$/.test(id))
      .slice(0, 84);

    if (finalCycleDays.length === 0) {
      throw new Error('Repeating pattern must include at least 1 valid shift day.');
    }

    const rotaRef = doc(db, 'users', uid, 'rotaConfig', 'active');
    const existingRota = await getDoc(rotaRef);
    const rotaPayload = {
      patternName: clampStr(input.patternName, 80) || 'My Shift Pattern',
      cycleStartDate: clampStr(input.cycleStartDate, 10),
      cycleDays: finalCycleDays,
      timeZone: clampStr(input.timeZone, 60) || DEFAULT_TIME_ZONE,
      updatedAt: serverTimestamp(),
    };

    if (existingRota.exists()) {
      batch.update(rotaRef, rotaPayload);
    } else {
      batch.set(rotaRef, {
        ownerId: uid,
        ...rotaPayload,
      });
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/rotaConfig/active`);
  }
}

export interface DayOverrideFormInput {
  date: string;
  overrideType: DayOverrideType;
  shiftTypeId: string;
  customLabel: string;
  startTime: string;
  endTime: string;
  unpaidBreakMinutes: number;
  note: string;
}

export async function saveDayOverride(uid: string, input: DayOverrideFormInput): Promise<void> {
  const dateKey = clampStr(input.date, 10);
  const ref = doc(db, 'users', uid, 'dayOverrides', dateKey);
  const isLeave = input.overrideType === 'sickness' || input.overrideType === 'annual_leave';
  const payload = {
    overrideType: input.overrideType,
    shiftTypeId: isLeave ? '' : clampStr(input.shiftTypeId, 128),
    customLabel: clampStr(input.customLabel, 60),
    startTime: isLeave ? '' : clampStr(input.startTime, 5),
    endTime: isLeave ? '' : clampStr(input.endTime, 5),
    unpaidBreakMinutes: isLeave ? 0 : clampNum(Math.round(input.unpaidBreakMinutes), 0, 240),
    note: clampStr(input.note, 400),
    updatedAt: serverTimestamp(),
  };

  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, payload);
    } else {
      await setDoc(ref, {
        ownerId: uid,
        date: dateKey,
        ...payload,
        createdAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/dayOverrides/${dateKey}`);
  }
}

export async function deleteDayOverride(uid: string, dateKey: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', uid, 'dayOverrides', dateKey));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/dayOverrides/${dateKey}`);
  }
}

export interface ManualShiftFormInput {
  id?: string;
  date: string;
  title: string;
  code: string;
  startTime: string;
  endTime: string;
  unpaidBreakMinutes: number;
  color: ShiftColor;
}

function buildCleanManualShiftFields(input: ManualShiftFormInput) {
  const title = clampStr(input.title, 60) || 'Shift';
  const code =
    clampStr(input.code.toUpperCase(), 6) ||
    title.replace(/[^a-zA-Z0-9]/g, '').slice(0, 3).toUpperCase() ||
    'SHF';
  return {
    date: clampStr(input.date, 10),
    title,
    code,
    startTime: clampStr(input.startTime, 5),
    endTime: clampStr(input.endTime, 5),
    unpaidBreakMinutes: clampNum(Math.round(input.unpaidBreakMinutes), 0, 240),
    color: input.color,
  };
}

export async function saveManualShift(uid: string, input: ManualShiftFormInput): Promise<string> {
  const isUpdate = Boolean(input.id);
  const shiftId = input.id || makeSafeId('ms');
  const ref = doc(db, 'users', uid, 'manualShifts', shiftId);
  const fields = buildCleanManualShiftFields(input);

  try {
    if (isUpdate) {
      await updateDoc(ref, {
        ...fields,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerId: uid,
        ...fields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return shiftId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/manualShifts/${shiftId}`);
  }
}

/**
 * Atomically saves multiple irregular/one-off shifts across any number of dates.
 */
export async function saveManualShiftsBatch(
  uid: string,
  items: ManualShiftFormInput[]
): Promise<string[]> {
  if (items.length === 0) return [];
  const createdIds: string[] = [];

  try {
    const chunkSize = 200;
    for (let i = 0; i < items.length; i += chunkSize) {
      const slice = items.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      for (const item of slice) {
        const shiftId = makeSafeId('ms');
        createdIds.push(shiftId);
        const fields = buildCleanManualShiftFields(item);
        batch.set(doc(db, 'users', uid, 'manualShifts', shiftId), {
          ownerId: uid,
          ...fields,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
    return createdIds;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/manualShifts/batch`);
  }
}

export async function deleteManualShift(uid: string, shiftId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', uid, 'manualShifts', shiftId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/manualShifts/${shiftId}`);
  }
}

// ============================================================================
// DATA EXPORT & FULL ACCOUNT DELETION (PRIVACY RULE 6)
// ============================================================================

const USER_SUBCOLLECTIONS = [
  'shiftTypes',
  'dayOverrides',
  'manualShifts',
  'partnerShifts',
  'privateShiftDetails',
  'privateEvents',
  'sharedEvents',
  'sleepLogs',
  'wellbeingCheckins',
  'moneyEntries',
  'budgets',
  'lifeTasks',
  'habits',
  'goals',
  'notes',
] as const;

export async function exportAllUserData(uid: string): Promise<Record<string, unknown>> {
  try {
    const accountSnap = await getDoc(doc(db, 'users', uid));
    const availSnap = await getDoc(doc(db, 'users', uid, 'partnerAvailability', 'current'));
    const rotaSnap = await getDoc(doc(db, 'users', uid, 'rotaConfig', 'active'));

    const exported: Record<string, unknown> = {
      exportedAt: new Date().toISOString(),
      app: 'ShiftLife',
      account: accountSnap.exists() ? accountSnap.data() : null,
      availability: availSnap.exists() ? availSnap.data() : null,
      rotaConfig: rotaSnap.exists() ? rotaSnap.data() : null,
    };

    for (const sub of USER_SUBCOLLECTIONS) {
      const q = query(
        collection(db, 'users', uid, sub),
        where('ownerId', '==', uid),
        limit(500)
      );
      const snap = await getDocs(q);
      exported[sub] = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    }

    const pQuery = query(
      collection(db, 'partnerships'),
      where('members', 'array-contains', uid),
      limit(10)
    );
    const pSnap = await getDocs(pQuery);
    exported.partnerships = pSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

    return exported;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `users/${uid}/export`);
  }
}

async function deleteQueryInChunks(
  buildQuery: () => ReturnType<typeof query>
): Promise<void> {
  const MAX_ITERATIONS = 50; // Safety ceiling (20,000 docs per collection)
  for (let i = 0; i < MAX_ITERATIONS; i++) {
    const snap = await getDocs(buildQuery());
    if (snap.empty) return;
    const batch = writeBatch(db);
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
    if (snap.docs.length < 400) return;
  }
}

export async function deleteAccountAndAllData(uid: string): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser || currentUser.uid !== uid) {
    throw new Error('You must be signed in to delete your account.');
  }

  // 0. Ensure fresh authentication BEFORE wiping any Firestore documents so a cancelled
  // re-authentication popup never leaves an account half-deleted with orphaned Auth credentials.
  try {
    const tokenResult = await currentUser.getIdTokenResult();
    const authTimeMs = Date.parse(tokenResult.authTime);
    const FOUR_MINUTES_MS = 4 * 60 * 1000;
    if (Number.isNaN(authTimeMs) || Date.now() - authTimeMs > FOUR_MINUTES_MS) {
      await reauthenticateWithPopup(currentUser, googleProvider);
    }
  } catch (reauthErr: unknown) {
    const code = (reauthErr as { code?: string })?.code;
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      throw new Error('Re-authentication was cancelled. Your account and data were not deleted.');
    }
    throw reauthErr;
  }

  try {
    // 1. Delete ALL active partnerships first so partner access stops immediately
    await deleteQueryInChunks(() =>
      query(collection(db, 'partnerships'), where('members', 'array-contains', uid), limit(400))
    );

    // 2. Delete ALL invites created by this user
    await deleteQueryInChunks(() =>
      query(collection(db, 'partnerInvites'), where('inviterUid', '==', uid), limit(400))
    );

    // 3. Delete ALL user subcollections in safe 400-doc chunks (handles >500 docs)
    for (const sub of USER_SUBCOLLECTIONS) {
      await deleteQueryInChunks(() =>
        query(collection(db, 'users', uid, sub), where('ownerId', '==', uid), limit(400))
      );
    }

    // 4. Delete singleton subdocs (partnerAvailability/current, rotaConfig/active) & root user document
    const availRef = doc(db, 'users', uid, 'partnerAvailability', 'current');
    const availSnap = await getDoc(availRef);
    if (availSnap.exists()) {
      await deleteDoc(availRef);
    }
    const rotaRef = doc(db, 'users', uid, 'rotaConfig', 'active');
    const rotaSnap = await getDoc(rotaRef);
    if (rotaSnap.exists()) {
      await deleteDoc(rotaRef);
    }
    await deleteDoc(doc(db, 'users', uid));
    clearOfflineRotaCache();

    // 5. Delete Firebase Auth account (with fallback re-auth if token just aged out)
    try {
      await deleteUser(currentUser);
    } catch (authErr: unknown) {
      const code = (authErr as { code?: string })?.code;
      if (code === 'auth/requires-recent-login') {
        await reauthenticateWithPopup(currentUser, googleProvider);
        await deleteUser(currentUser);
      } else {
        throw authErr;
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}`);
  }
}

// Re-export type helpers for clean imports
export type {
  Budget,
  DayOverride,
  Goal,
  Habit,
  LifeTask,
  ManualShift,
  MoneyEntry,
  PartnerAvailability,
  PartnerInvite,
  PartnerShift,
  Partnership,
  PrivateEvent,
  PrivateNote,
  PrivateShiftDetail,
  RotaConfig,
  SharedEvent,
  ShiftType,
  SleepLog,
  UserAccount,
  WellbeingCheckin,
};
