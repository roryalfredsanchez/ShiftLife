import React, { useEffect, useMemo, useState } from 'react';
import {
  Copy,
  Check,
  Link2,
  Unlink,
  ShieldCheck,
  Lock,
  Eye,
  Clock,
  XCircle,
} from 'lucide-react';
import type {
  DayOverride,
  ManualShift,
  PartnerAvailability,
  PartnerInvite,
  PartnerShift,
  Partnership,
  RotaConfig,
  SharedEvent,
  ShiftType,
  UserAccount,
} from '../types';
import {
  acceptPartnerInviteAtomically,
  createPartnerInvite,
  lookupPartnerInvite,
  revokePartnerInvite,
  unlinkPartnershipImmediately,
} from '../services/firestoreService';
import {
  DEFAULT_TIME_ZONE,
  findUpcomingTogetherWindows,
  formatMinutesAsHours,
  generateRotaRange,
  getIsoDateInTimeZone,
} from '../utils/rotaEngine';
import { getShiftColorStyle } from '../utils/shiftColors';
import { formatShortDate, formatTimeRange } from '../utils/format';

interface Props {
  uid: string;
  account: UserAccount;
  partnership: Partnership | null;
  extraPartnerships?: Partnership[];
  partnerDisplayName: string | null;
  partnerAvailability: PartnerAvailability | null;
  myRotaConfig: RotaConfig | null;
  myShiftTypes: ShiftType[];
  myDayOverrides: DayOverride[];
  myManualShifts: ManualShift[];
  myShifts: PartnerShift[];
  partnerRotaConfig: RotaConfig | null;
  partnerShiftTypes: ShiftType[];
  partnerManualShifts: ManualShift[];
  partnerShifts: PartnerShift[];
  mySharedEvents: SharedEvent[];
  partnerSharedEvents: SharedEvent[];
  myInvites: PartnerInvite[];
  initialInviteCode: string | null;
  onClearInitialInvite: () => void;
}

const STATUS_DISPLAY: Record<string, string> = {
  working: 'Working',
  sleeping: 'Sleeping',
  away: 'Away',
  free: 'Free',
};

function formatWindowDate(iso: string, todayIso: string): string {
  if (iso === todayIso) return 'Today';
  const [y, m, d] = iso.split('-').map(Number);
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

export const TogetherView: React.FC<Props> = ({
  uid,
  account,
  partnership,
  extraPartnerships = [],
  partnerDisplayName,
  partnerAvailability,
  myRotaConfig,
  myShiftTypes,
  myDayOverrides,
  myManualShifts,
  myShifts,
  partnerRotaConfig,
  partnerShiftTypes,
  partnerManualShifts,
  partnerShifts,
  mySharedEvents,
  partnerSharedEvents,
  myInvites,
  initialInviteCode,
  onClearInitialInvite,
}) => {
  const [creatingInvite, setCreatingInvite] = useState(false);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [codeInput, setCodeInput] = useState(initialInviteCode || '');
  const [lookedUpInvite, setLookedUpInvite] = useState<PartnerInvite | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookingUp, setLookingUp] = useState(false);
  const [accepting, setAccepting] = useState(false);
  const [confirmUnlink, setConfirmUnlink] = useState(false);
  const [unlinking, setUnlinking] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (initialInviteCode && !partnership) {
      setCodeInput(initialInviteCode);
      void runLookup(initialInviteCode);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialInviteCode, partnership]);

  const runLookup = async (raw: string) => {
    setLookupError(null);
    setLookedUpInvite(null);
    const cleaned = raw.trim().toUpperCase();
    if (!cleaned) return;
    setLookingUp(true);
    try {
      const invite = await lookupPartnerInvite(cleaned);
      if (!invite) {
        setLookupError(
          'Invitation code not found or no longer active. Ask your partner for a fresh code.'
        );
      } else if (invite.status !== 'pending') {
        setLookupError(`This invitation is no longer active (${invite.status}).`);
      } else if (invite.inviterUid === uid) {
        setLookupError('This is your own invitation code. Share it with your partner instead.');
      } else if (invite.expiresAt && invite.expiresAt.toMillis() < Date.now()) {
        setLookupError('This invitation code has expired. Ask your partner for a new one.');
      } else {
        setLookedUpInvite(invite);
      }
    } catch (err) {
      setLookupError(err instanceof Error ? err.message : 'Unable to verify code.');
    } finally {
      setLookingUp(false);
    }
  };

  const handleGenerateInvite = async () => {
    setCreatingInvite(true);
    try {
      await createPartnerInvite(uid, account.displayName);
    } finally {
      setCreatingInvite(false);
    }
  };

  const handleCopy = async (text: string, id: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedCode(id);
    setTimeout(() => setCopiedCode(null), 2000);
  };

  const handleAcceptInvite = async () => {
    if (!lookedUpInvite) return;
    setAccepting(true);
    setLookupError(null);
    try {
      await acceptPartnerInviteAtomically(uid, account.displayName, lookedUpInvite);
      setLookedUpInvite(null);
      setCodeInput('');
      onClearInitialInvite();
    } catch (err) {
      setLookupError(err instanceof Error ? err.message : 'Unable to link partner.');
    } finally {
      setAccepting(false);
    }
  };

  const handleUnlink = async () => {
    if (!partnership) return;
    setUnlinking(true);
    try {
      await unlinkPartnershipImmediately(partnership.pairId);
      setConfirmUnlink(false);
    } finally {
      setUnlinking(false);
    }
  };

  const timeZone = myRotaConfig?.timeZone || DEFAULT_TIME_ZONE;
  const todayIso = useMemo(() => getIsoDateInTimeZone(nowMs, timeZone), [nowMs, timeZone]);

  const pendingInvites = useMemo(
    () => myInvites.filter((i) => i.status === 'pending'),
    [myInvites]
  );

  // Partner's next 7 days from their read-only repeating pattern + manual shifts
  const partnerNext7Days = useMemo(() => {
    if (!partnership) return [];
    const partnerHasSchedule =
      Boolean(partnerRotaConfig && partnerRotaConfig.cycleDays.length > 0) ||
      partnerManualShifts.length > 0;
    if (!partnerHasSchedule) return [];
    return generateRotaRange(
      todayIso,
      7,
      partnerRotaConfig,
      partnerShiftTypes,
      [],
      partnerManualShifts
    );
  }, [partnership, todayIso, partnerRotaConfig, partnerShiftTypes, partnerManualShifts]);

  const upcomingPartnerShifts = useMemo(() => {
    return partnerShifts
      .filter((s) => new Date(s.endAt).getTime() >= nowMs)
      .sort((a, b) => a.startAt.localeCompare(b.startAt));
  }, [partnerShifts, nowMs]);

  const mergedSharedEvents = useMemo(() => {
    const mine = mySharedEvents.map((e) => ({ ...e, ownerLabel: 'You' }));
    const theirs = partnerSharedEvents.map((e) => ({
      ...e,
      ownerLabel: partnerDisplayName || 'Partner',
    }));
    return [...mine, ...theirs].sort((a, b) => a.startAt.localeCompare(b.startAt));
  }, [mySharedEvents, partnerSharedEvents, partnerDisplayName]);

  const mutualFreeWindows = useMemo(() => {
    if (!partnership) return [];
    return findUpcomingTogetherWindows(
      nowMs,
      {
        rotaConfig: myRotaConfig,
        shiftTypes: myShiftTypes,
        dayOverrides: myDayOverrides,
        manualShifts: myManualShifts,
        partnerShifts: myShifts,
      },
      {
        rotaConfig: partnerRotaConfig,
        shiftTypes: partnerShiftTypes,
        manualShifts: partnerManualShifts,
        partnerShifts,
      },
      14,
      90
    );
  }, [
    partnership,
    nowMs,
    myRotaConfig,
    myShiftTypes,
    myDayOverrides,
    myManualShifts,
    myShifts,
    partnerRotaConfig,
    partnerShiftTypes,
    partnerManualShifts,
    partnerShifts,
  ]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-slate-50">
            Together
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            See when you&apos;re both free and share read-only shift times with one linked partner.
          </p>
        </div>

        {partnership && (
          <button
            type="button"
            onClick={() => setConfirmUnlink(true)}
            className="min-h-[44px] px-4 py-2 rounded-2xl border border-rose-300 dark:border-rose-500/40 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
          >
            <Unlink className="w-4 h-4" />
            <span>Unlink partner</span>
          </button>
        )}
      </div>

      {/* UNLINKED STATE: Invite or Accept */}
      {!partnership && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Card 1: Create Invitation */}
          <div className="rounded-3xl border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-[#111726] p-6 space-y-5">
            <div className="space-y-1">
              <h2 className="text-lg font-bold text-slate-900 dark:text-slate-50">
                Invite your partner
              </h2>
              <p className="text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
                Create a private one-time code and send it to your partner. Sharing only starts
                once they accept.
              </p>
            </div>

            <button
              type="button"
              disabled={creatingInvite}
              onClick={() => void handleGenerateInvite()}
              className="w-full min-h-[48px] rounded-2xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
            >
              <Link2 className="w-4 h-4" />
              <span>{creatingInvite ? 'Creating code...' : 'Create invitation code'}</span>
            </button>

            {pendingInvites.length > 0 && (
              <div className="space-y-3 pt-3 border-t border-slate-200/70 dark:border-white/[0.07]">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Active invitations
                </p>
                {pendingInvites.map((inv) => {
                  const shareUrl = `${window.location.origin}/?invite=${encodeURIComponent(
                    inv.inviteCode
                  )}`;
                  return (
                    <div
                      key={inv.inviteCode}
                      className="rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-slate-50 dark:bg-white/[0.03] p-3.5 space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono-tabular text-sm font-bold text-slate-900 dark:text-slate-100">
                          {inv.inviteCode}
                        </span>
                        <button
                          type="button"
                          onClick={() => void revokePartnerInvite(inv.inviteCode)}
                          className="text-xs font-medium text-rose-600 dark:text-rose-400 hover:underline inline-flex items-center gap-1 cursor-pointer min-h-[36px] px-2"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Revoke</span>
                        </button>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleCopy(inv.inviteCode, `code-${inv.inviteCode}`)}
                          className="flex-1 min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0D1220] text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          {copiedCode === `code-${inv.inviteCode}` ? (
                            <Check className="w-3.5 h-3.5 text-amber-500" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {copiedCode === `code-${inv.inviteCode}` ? 'Copied code' : 'Copy code'}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleCopy(shareUrl, `link-${inv.inviteCode}`)}
                          className="flex-1 min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0D1220] text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          {copiedCode === `link-${inv.inviteCode}` ? (
                            <Check className="w-3.5 h-3.5 text-amber-500" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {copiedCode === `link-${inv.inviteCode}` ? 'Copied link' : 'Copy link'}
                          </span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Card 2: Accept Invitation */}
          <div className="rounded-3xl border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-[#111726] p-6 space-y-5">
            <div className="space-y-1">
              <h2 className="text-lg font-bold text-slate-900 dark:text-slate-50">
                Accept a partner invitation
              </h2>
              <p className="text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
                Enter your partner&apos;s code to see who invited you before linking.
              </p>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void runLookup(codeInput);
              }}
              className="flex flex-col sm:flex-row gap-2.5"
            >
              <input
                value={codeInput}
                onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
                placeholder="SHFT-XXXX-XXXX-XXXX"
                maxLength={32}
                className="flex-1 min-h-[48px] rounded-2xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B0F1A] px-3.5 font-mono-tabular text-sm text-slate-900 dark:text-slate-100 uppercase"
              />
              <button
                type="submit"
                disabled={lookingUp || !codeInput.trim()}
                className="min-h-[48px] px-5 rounded-2xl border border-slate-200 dark:border-white/[0.12] bg-slate-900 dark:bg-white/[0.08] text-white text-sm font-semibold hover:opacity-90 cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                {lookingUp ? 'Checking...' : 'Check code'}
              </button>
            </form>

            {lookupError && (
              <p className="text-sm text-rose-600 dark:text-rose-400" role="alert">
                {lookupError}
              </p>
            )}

            {lookedUpInvite && (
              <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 space-y-3">
                <p className="text-sm font-bold text-slate-900 dark:text-slate-50">
                  {lookedUpInvite.inviterDisplayName} invited you to link on ShiftLife
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  You&apos;ll see each other&apos;s shift times, live availability, and shared
                  events (read-only). Pay, leave, sickness, sleep, notes, and private tasks stay
                  locked.
                </p>
                <button
                  type="button"
                  disabled={accepting}
                  onClick={() => void handleAcceptInvite()}
                  className="w-full min-h-[46px] rounded-2xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-bold cursor-pointer disabled:opacity-60"
                >
                  {accepting ? 'Linking...' : 'Accept invitation and link'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* LINKED STATE: Live Partner Control View */}
      {partnership && (
        <div className="space-y-5">
          {extraPartnerships.length > 0 && (
            <div
              role="alert"
              className="rounded-2xl border border-rose-500/45 bg-rose-500/10 p-4 space-y-2.5"
            >
              <p className="text-sm font-bold text-rose-900 dark:text-rose-200">
                Additional active partner {extraPartnerships.length === 1 ? 'link' : 'links'} detected
              </p>
              <p className="text-xs text-rose-800 dark:text-rose-300">
                Unlink any extra connection below to revoke read-only schedule access immediately.
              </p>
              <div className="space-y-2">
                {extraPartnerships.map((extra) => {
                  const otherName =
                    extra.userA === uid ? extra.userBDisplayName : extra.userADisplayName;
                  return (
                    <div
                      key={extra.pairId}
                      className="flex items-center justify-between gap-2 rounded-xl bg-white/70 dark:bg-black/20 px-3 py-2"
                    >
                      <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {otherName}
                      </span>
                      <button
                        type="button"
                        onClick={() => void unlinkPartnershipImmediately(extra.pairId)}
                        className="min-h-[36px] px-3 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold cursor-pointer"
                      >
                        Unlink now
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Partner live status + Mutual Free Windows */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-5 rounded-3xl border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-[#111726] p-6 space-y-4">
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>Linked partner · Read-only</span>
                <span className="font-semibold text-amber-600 dark:text-amber-400">Active</span>
              </div>
              <div>
                <h2 className="text-2xl font-extrabold tracking-tight text-slate-900 dark:text-slate-50">
                  {partnerDisplayName}
                </h2>
                <p className="mt-1.5 text-base font-semibold text-slate-800 dark:text-slate-200">
                  Status: {STATUS_DISPLAY[partnerAvailability?.status || 'free']}
                </p>
                {partnerAvailability?.label && (
                  <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                    {partnerAvailability.label}
                  </p>
                )}
              </div>
            </div>

            <div className="lg:col-span-7 rounded-3xl border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-[#111726] p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Clock className="w-4 h-4 text-amber-500" />
                  <h2 className="text-base font-bold text-slate-900 dark:text-slate-50">
                    Next time together
                  </h2>
                </div>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  07:00 – 22:00 overlap
                </span>
              </div>

              {mutualFreeWindows.length === 0 ? (
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  No 90+ minute overlapping free time found in the next 14 days.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {mutualFreeWindows.slice(0, 6).map((w, idx) => (
                    <div
                      key={`${w.date}-${w.startTimeLabel}-${idx}`}
                      className={`rounded-2xl border px-4 py-3 flex items-center justify-between gap-2 ${
                        idx === 0
                          ? 'border-amber-500/40 bg-amber-500/10'
                          : 'border-slate-200/80 dark:border-white/[0.07] bg-slate-50 dark:bg-white/[0.03]'
                      }`}
                    >
                      <div>
                        <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                          {w.isNow ? 'Right now · Today' : formatWindowDate(w.date, todayIso)}
                        </p>
                        <p className="font-mono-tabular text-sm font-bold text-slate-900 dark:text-slate-50 mt-0.5">
                          {w.isFullDayOff
                            ? 'Both off all day'
                            : `${w.startTimeLabel} – ${w.endTimeLabel}`}
                        </p>
                      </div>
                      <span className="font-mono-tabular text-xs font-semibold text-amber-600 dark:text-amber-400 shrink-0">
                        {formatMinutesAsHours(w.durationMinutes)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Partner Upcoming Shifts (Read-Only) + Shared Events */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="space-y-3">
              <div className="flex items-center justify-between px-1">
                <h2 className="text-base font-bold text-slate-900 dark:text-slate-50">
                  {partnerDisplayName}&apos;s next 7 days
                </h2>
                <span className="text-xs text-slate-500 dark:text-slate-400">Read-only</span>
              </div>

              {partnerNext7Days.length > 0 ? (
                <div className="rounded-3xl border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-[#111726] divide-y divide-slate-100 dark:divide-white/[0.06] overflow-hidden">
                  {partnerNext7Days.map((day) => {
                    const style = getShiftColorStyle(day.color);
                    return (
                      <div
                        key={day.date}
                        className="px-4 py-3.5 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                            {formatWindowDate(day.date, todayIso)}
                          </p>
                          {day.shifts.length > 0 ? (
                            <div className="mt-1 space-y-1">
                              {day.shifts.map((sh) => {
                                const shStyle = getShiftColorStyle(sh.color);
                                return (
                                  <div
                                    key={sh.id}
                                    className="flex items-center gap-2 flex-wrap"
                                  >
                                    <span
                                      className={`inline-flex items-center gap-1.5 text-xs font-bold px-2 py-0.5 rounded-lg border ${shStyle.cellBg} ${shStyle.cellBorder} ${shStyle.codeText}`}
                                    >
                                      <span className={`w-1.5 h-1.5 rounded-full ${shStyle.dot}`} />
                                      <span>{sh.label}</span>
                                    </span>
                                    <span className="font-mono-tabular text-xs text-slate-600 dark:text-slate-300">
                                      {sh.startTime}–{sh.endTime}
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          ) : (
                            <div className="mt-1">
                              <span
                                className={`inline-flex items-center gap-1.5 text-xs font-semibold px-2 py-0.5 rounded-lg border ${style.cellBg} ${style.cellBorder} ${style.codeText}`}
                              >
                                <span className={`w-1.5 h-1.5 rounded-full ${style.dot}`} />
                                <span>{day.label}</span>
                              </span>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : upcomingPartnerShifts.length > 0 ? (
                <div className="rounded-3xl border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-[#111726] divide-y divide-slate-100 dark:divide-white/[0.06] overflow-hidden">
                  {upcomingPartnerShifts.map((s) => (
                    <div key={s.id} className="p-4 space-y-1">
                      <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-semibold text-amber-600 dark:text-amber-400 capitalize">
                          {s.shiftCategory.replace('_', ' ')}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{formatShortDate(s.startAt)}</span>
                      </div>
                      <p className="text-base font-bold text-slate-900 dark:text-slate-50">
                        {s.title}
                      </p>
                      <p className="font-mono-tabular text-sm text-slate-600 dark:text-slate-300">
                        {formatTimeRange(s.startAt, s.endAt)}
                      </p>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="rounded-3xl border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-[#111726] p-6 text-sm text-slate-500 dark:text-slate-400">
                  {partnerDisplayName} hasn&apos;t added upcoming shifts yet.
                </div>
              )}
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between px-1">
                <h2 className="text-base font-bold text-slate-900 dark:text-slate-50">
                  Shared events &amp; reminders
                </h2>
                <span className="text-xs text-slate-500 dark:text-slate-400">Marked Shared</span>
              </div>
              {mergedSharedEvents.length === 0 ? (
                <div className="rounded-3xl border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-[#111726] p-6 text-sm text-slate-500 dark:text-slate-400">
                  No shared events yet. Only events explicitly marked Shared appear here.
                </div>
              ) : (
                <div className="rounded-3xl border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-[#111726] divide-y divide-slate-100 dark:divide-white/[0.06] overflow-hidden">
                  {mergedSharedEvents.map((ev) => (
                    <div key={`${ev.ownerId}-${ev.id}`} className="p-4 space-y-1">
                      <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-semibold text-amber-600 dark:text-amber-400">
                          From {ev.ownerLabel}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{formatShortDate(ev.startAt)}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-tabular">
                          {formatTimeRange(ev.startAt, ev.endAt || undefined)}
                        </span>
                      </div>
                      <p className="text-base font-bold text-slate-900 dark:text-slate-50">
                        {ev.title}
                      </p>
                      {(ev.location || ev.sharedNote) && (
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {[ev.location, ev.sharedNote].filter(Boolean).join(' · ')}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Database-enforced Privacy Boundary Summary */}
      <div className="rounded-3xl border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-[#111726] p-5 sm:p-6">
        <div className="flex items-center gap-2 mb-4">
          <ShieldCheck className="w-5 h-5 text-amber-500 shrink-0" />
          <h2 className="text-base font-bold text-slate-900 dark:text-slate-50">
            Privacy rules enforced in the database
          </h2>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-sm">
          <div className="space-y-1.5">
            <p className="font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
              <Eye className="w-4 h-4 text-slate-500 dark:text-slate-400" />
              <span>Linked partner can read (read-only)</span>
            </p>
            <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
              Your shift times, availability (Working, Sleeping, Away, Free), and events you
              explicitly mark Shared. They can never edit your schedule.
            </p>
          </div>
          <div className="space-y-1.5">
            <p className="font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
              <Lock className="w-4 h-4 text-amber-500" />
              <span>Always private</span>
            </p>
            <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
              Pay, overtime money, budgets, bills, sleep logs, fatigue ratings, sickness and leave
              notes, private tasks, habits, goals, and your email address.
            </p>
          </div>
        </div>
      </div>

      {/* Confirm Unlink Modal */}
      {confirmUnlink && partnership && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-3xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#111726] p-6 space-y-4">
            <h3 className="text-lg font-bold text-slate-900 dark:text-slate-50">
              Unlink from {partnerDisplayName}?
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              Access stops immediately. Neither of you will see the other&apos;s shift times,
              availability, or shared events unless you link again with a new invite.
            </p>
            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setConfirmUnlink(false)}
                className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 dark:border-white/[0.1] text-sm font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={unlinking}
                onClick={() => void handleUnlink()}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
              >
                {unlinking ? 'Unlinking...' : 'Unlink now'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
