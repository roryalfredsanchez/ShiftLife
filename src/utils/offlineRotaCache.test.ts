import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearOfflineRotaCache,
  loadOfflineRotaSnapshot,
  saveOfflineRotaSnapshot,
} from './offlineRotaCache';

function installMemoryLocalStorage() {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    get length() {
      return store.size;
    },
  };
  Object.defineProperty(globalThis, 'localStorage', {
    value: mockStorage,
    configurable: true,
    writable: true,
  });
}

describe('ShiftLife Offline Rota Cache — Shared Device & Sign-Out Isolation', () => {
  beforeEach(() => {
    installMemoryLocalStorage();
    clearOfflineRotaCache();
  });

  it('prevents a second account from loading the previous account’s offline rota and clears cleanly on sign-out', () => {
    saveOfflineRotaSnapshot({
      uid: 'alice_uid_001',
      displayName: 'Alice Mercer',
      shiftTypes: [
        {
          id: 'st_night',
          ownerId: 'alice_uid_001',
          name: 'Night',
          code: 'N',
          isOff: false,
          startTime: '22:00',
          endTime: '06:00',
          unpaidBreakMinutes: 30,
          color: 'indigo',
        },
      ],
      rotaConfig: {
        ownerId: 'alice_uid_001',
        patternName: '4 On 4 Off',
        cycleStartDate: '2026-03-01',
        cycleDays: ['st_night'],
        timeZone: 'Europe/London',
      },
      dayOverrides: [
        {
          id: '2026-03-05',
          ownerId: 'alice_uid_001',
          date: '2026-03-05',
          overrideType: 'sickness',
          shiftTypeId: '',
          customLabel: 'Sick',
          startTime: '',
          endTime: '',
          unpaidBreakMinutes: 0,
          note: 'Private medical note',
        },
      ],
      manualShifts: [],
    });

    // Alice can load her own offline snapshot
    const aliceSnap = loadOfflineRotaSnapshot('alice_uid_001');
    expect(aliceSnap).not.toBeNull();
    expect(aliceSnap!.displayName).toBe('Alice Mercer');
    expect(aliceSnap!.dayOverrides).toHaveLength(1);

    // Bob (or Charlie) on the same browser MUST NOT receive Alice's cached rota or sickness overrides
    expect(loadOfflineRotaSnapshot('bob_uid_002')).toBeNull();
    expect(loadOfflineRotaSnapshot('charlie_uid_003')).toBeNull();

    // Sign-out / account deletion clears the cache completely (even offline)
    clearOfflineRotaCache();
    expect(loadOfflineRotaSnapshot()).toBeNull();
    expect(loadOfflineRotaSnapshot('alice_uid_001')).toBeNull();
  });
});
