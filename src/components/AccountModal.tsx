import React, { useState } from 'react';
import {
  Download,
  Info,
  LayoutGrid,
  Lock,
  LogOut,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type {
  CombinedCalendarViewStyle,
  SevenDayViewStyle,
  ThemePreference,
  UserAccount,
} from '../types';
import {
  deleteAccountAndAllData,
  exportAllUserData,
  updateUserAccount,
  updateUserViewPreferences,
} from '../services/firestoreService';
import {
  COMBINED_CALENDAR_VIEW_OPTIONS,
  SEVEN_DAY_VIEW_OPTIONS,
} from '../utils/homeLayout';
import { PWAInstallButton } from './PWAInstallButton';
import { SharedBadge } from './SharedBadge';

export const APP_VERSION = '2.0';

interface Props {
  account: UserAccount;
  sevenDayViewStyle: SevenDayViewStyle;
  combinedCalendarViewStyle: CombinedCalendarViewStyle;
  onChangeSevenDayViewStyle: (style: SevenDayViewStyle) => void;
  onChangeCombinedCalendarViewStyle: (style: CombinedCalendarViewStyle) => void;
  onResetHomeLayout: () => Promise<void> | void;
  onClose: () => void;
  onSignOut: () => void;
  onThemePreferenceChanged: (pref: ThemePreference) => void;
}

type SettingsTab = 'general' | 'app_info';

export const AccountModal: React.FC<Props> = ({
  account,
  sevenDayViewStyle,
  combinedCalendarViewStyle,
  onChangeSevenDayViewStyle,
  onChangeCombinedCalendarViewStyle,
  onResetHomeLayout,
  onClose,
  onSignOut,
  onThemePreferenceChanged,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTab>('general');
  const [displayName, setDisplayName] = useState(account.displayName);
  const [workPattern, setWorkPattern] = useState(account.workPattern);
  const [themePreference, setThemePreference] = useState<ThemePreference>(
    account.themePreference
  );
  const [selectedSevenDay, setSelectedSevenDay] =
    useState<SevenDayViewStyle>(sevenDayViewStyle);
  const [selectedCombined, setSelectedCombined] =
    useState<CombinedCalendarViewStyle>(combinedCalendarViewStyle);

  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [resettingHome, setResettingHome] = useState(false);
  const [homeResetNotice, setHomeResetNotice] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [deleteStep, setDeleteStep] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg(null);
    try {
      await updateUserAccount(account.uid, {
        displayName,
        workPattern,
        themePreference,
        currency: account.currency,
        defaultHourlyRate: account.defaultHourlyRate,
        overtimeMultiplier: account.overtimeMultiplier,
      });
      await updateUserViewPreferences(account.uid, {
        sevenDayViewStyle: selectedSevenDay,
        combinedCalendarViewStyle: selectedCombined,
      });
      onThemePreferenceChanged(themePreference);
      onChangeSevenDayViewStyle(selectedSevenDay);
      onChangeCombinedCalendarViewStyle(selectedCombined);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2000);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleResetHome = async () => {
    setResettingHome(true);
    setErrorMsg(null);
    try {
      await onResetHomeLayout();
      setHomeResetNotice(true);
      setTimeout(() => setHomeResetNotice(false), 2200);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to reset Home layout.');
    } finally {
      setResettingHome(false);
    }
  };

  const handleExportJson = async () => {
    setExporting(true);
    setErrorMsg(null);
    try {
      const payload = await exportAllUserData(account.uid);
      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `shiftlife-export-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to export data.');
    } finally {
      setExporting(false);
    }
  };

  const handleDeleteAccount = async () => {
    if (deleteConfirmText.trim().toUpperCase() !== 'DELETE') return;
    setDeleting(true);
    setErrorMsg(null);
    try {
      await deleteAccountAndAllData(account.uid);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to delete account right now.'
      );
      setDeleting(false);
    }
  };

  const activeSevenDayMeta = SEVEN_DAY_VIEW_OPTIONS.find((o) => o.id === selectedSevenDay);
  const activeCombinedMeta = COMBINED_CALENDAR_VIEW_OPTIONS.find((o) => o.id === selectedCombined);

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm p-0 sm:p-4">
      <div className="w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#111726] p-6 space-y-5">
        <div className="flex items-center justify-between pb-3 border-b border-slate-200/70 dark:border-white/[0.07]">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-slate-50">
              Settings
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">{account.email}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 2-Tab Switcher: General | App info */}
        <div
          role="tablist"
          aria-label="Settings tabs"
          className="grid grid-cols-2 p-1 rounded-2xl bg-slate-100 dark:bg-[#0B0F1A] border border-slate-200/80 dark:border-white/[0.06]"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'general'}
            onClick={() => setActiveTab('general')}
            className={`min-h-[40px] rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
              activeTab === 'general'
                ? 'bg-white dark:bg-[#1B2942] text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            General
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'app_info'}
            onClick={() => setActiveTab('app_info')}
            className={`min-h-[40px] rounded-xl text-xs font-semibold transition-colors cursor-pointer inline-flex items-center justify-center gap-1.5 ${
              activeTab === 'app_info'
                ? 'bg-white dark:bg-[#1B2942] text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Info className="w-3.5 h-3.5" />
            <span>Privacy &amp; info</span>
          </button>
        </div>

        {activeTab === 'general' ? (
          <div className="space-y-6">
            {/* Profile & Preferences */}
            <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Display name
                </label>
                <input
                  required
                  maxLength={80}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B0F1A] px-3.5 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Schedule label
                  </label>
                  <input
                    maxLength={60}
                    value={workPattern}
                    onChange={(e) => setWorkPattern(e.target.value)}
                    placeholder="e.g. 4 on 4 off, Rota"
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B0F1A] px-3.5 text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Theme
                  </label>
                  <select
                    value={themePreference}
                    onChange={(e) => setThemePreference(e.target.value as ThemePreference)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B0F1A] px-3 text-sm text-slate-900 dark:text-slate-100"
                  >
                    <option value="dark">Dark</option>
                    <option value="light">Light</option>
                    <option value="system">System</option>
                  </select>
                </div>
              </div>

              {/* Per-user Calendar & View Templates (All 7 each) */}
              <div className="pt-3 border-t border-slate-200/70 dark:border-white/[0.07] space-y-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
                  <LayoutGrid className="w-4 h-4 text-teal-500" />
                  <span>Compact view templates (saved for your account)</span>
                </div>

                <div>
                  <label
                    htmlFor="settings-seven-day-view"
                    className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
                  >
                    7-Day View template
                  </label>
                  <select
                    id="settings-seven-day-view"
                    value={selectedSevenDay}
                    onChange={(e) => {
                      const next = e.target.value as SevenDayViewStyle;
                      setSelectedSevenDay(next);
                      onChangeSevenDayViewStyle(next);
                    }}
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B0F1A] px-3 text-sm text-slate-900 dark:text-slate-100"
                  >
                    {SEVEN_DAY_VIEW_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.num}. {opt.label}
                      </option>
                    ))}
                  </select>
                  {activeSevenDayMeta && (
                    <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                      {activeSevenDayMeta.shortDesc}
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="settings-combined-view"
                    className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
                  >
                    Combined Calendar template
                  </label>
                  <select
                    id="settings-combined-view"
                    value={selectedCombined}
                    onChange={(e) => {
                      const next = e.target.value as CombinedCalendarViewStyle;
                      setSelectedCombined(next);
                      onChangeCombinedCalendarViewStyle(next);
                    }}
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B0F1A] px-3 text-sm text-slate-900 dark:text-slate-100"
                  >
                    {COMBINED_CALENDAR_VIEW_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.num}. {opt.label}
                      </option>
                    ))}
                  </select>
                  {activeCombinedMeta && (
                    <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                      {activeCombinedMeta.shortDesc}
                    </p>
                  )}
                </div>

                <div className="flex items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    disabled={resettingHome}
                    onClick={() => void handleResetHome()}
                    className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 dark:border-white/[0.1] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.05] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>{resettingHome ? 'Resetting...' : 'Reset Home screen tiles'}</span>
                  </button>
                  {homeResetNotice && (
                    <span className="text-xs font-medium text-teal-600 dark:text-teal-400">
                      Home reset
                    </span>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 pt-1">
                <span className="text-xs text-amber-600 dark:text-amber-400 font-medium">
                  {savedNotice ? 'Saved' : ''}
                </span>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[44px] px-5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-bold cursor-pointer disabled:opacity-60"
                >
                  {saving ? 'Saving...' : 'Save'}
                </button>
              </div>
            </form>

            {/* Data Export & Sign Out */}
            <div className="pt-4 border-t border-slate-200/70 dark:border-white/[0.07] space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
                <ShieldCheck className="w-4 h-4 text-amber-500" />
                <span>Account &amp; data</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  disabled={exporting}
                  onClick={() => void handleExportJson()}
                  className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-white/[0.1] text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/[0.05] text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  <Download className="w-4 h-4" />
                  <span>{exporting ? 'Exporting...' : 'Export data (JSON)'}</span>
                </button>

                <button
                  type="button"
                  onClick={onSignOut}
                  className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-white/[0.1] text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/[0.05] text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Sign out</span>
                </button>
              </div>
            </div>

            {/* Account Deletion */}
            <div className="pt-4 border-t border-slate-200/70 dark:border-white/[0.07] space-y-3">
              {!deleteStep ? (
                <button
                  type="button"
                  onClick={() => setDeleteStep(true)}
                  className="min-h-[44px] px-4 rounded-xl border border-rose-300 dark:border-rose-500/40 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>Delete account and all data</span>
                </button>
              ) : (
                <div className="rounded-2xl border border-rose-500/40 bg-rose-50 dark:bg-rose-500/10 p-4 space-y-3">
                  <p className="text-sm font-semibold text-rose-950 dark:text-rose-200">
                    Permanently delete your ShiftLife account?
                  </p>
                  <p className="text-xs text-rose-900/80 dark:text-rose-300/80 leading-relaxed">
                    Unlinks any partner and permanently deletes all shifts, leave, trips, tasks,
                    reminders, and any archived earlier records. Type <strong>DELETE</strong> to
                    confirm.
                  </p>
                  <input
                    value={deleteConfirmText}
                    onChange={(e) => setDeleteConfirmText(e.target.value)}
                    placeholder="Type DELETE"
                    className="w-full min-h-[44px] rounded-xl border border-rose-300 dark:border-rose-500/40 bg-white dark:bg-[#0B0F1A] px-3.5 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                  />
                  <div className="flex items-center gap-2 justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        setDeleteStep(false);
                        setDeleteConfirmText('');
                      }}
                      className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-white/[0.1] text-sm font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={deleting || deleteConfirmText.trim().toUpperCase() !== 'DELETE'}
                      onClick={() => void handleDeleteAccount()}
                      className="min-h-[44px] px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-semibold cursor-pointer disabled:opacity-50"
                    >
                      {deleting ? 'Deleting...' : 'Confirm delete'}
                    </button>
                  </div>
                </div>
              )}

              {errorMsg && (
                <p className="text-xs text-rose-600 dark:text-rose-400" role="alert">
                  {errorMsg}
                </p>
              )}
            </div>
          </div>
        ) : (
          /* APP INFO & CONSOLIDATED PRIVACY TAB */
          <div className="space-y-4">
            <div className="rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-slate-50 dark:bg-[#0B0F1A] p-4 flex items-center justify-between gap-3">
              <div>
                <p className="font-display text-base font-bold text-slate-900 dark:text-white">
                  ShiftLife
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Shifts, Time Off &amp; Together
                </p>
              </div>
              <span className="rounded-xl bg-amber-500/15 px-3 py-1.5 text-xs font-bold tabular-nums text-amber-700 dark:text-amber-300">
                v{APP_VERSION}
              </span>
            </div>

            <PWAInstallButton />

            <div className="space-y-3 pt-1">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Privacy &amp; your data
              </h3>

              <div className="rounded-2xl border border-slate-200/80 dark:border-white/[0.07] bg-slate-50/70 dark:bg-[#0B0F1A]/80 p-3.5 space-y-1.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                  <Lock className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                  <span>Private to your account</span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  Your shifts, overtime hours, minimum rest setting, leave allowance and requests,
                  private repeating commitments, private tasks, private reminders, private trips,
                  and learned roster codes belong only to your account. Nobody else can read or edit
                  them.
                </p>
              </div>

              <div className="rounded-2xl border border-slate-200/80 dark:border-white/[0.07] bg-slate-50/70 dark:bg-[#0B0F1A]/80 p-3.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                    <Users className="w-3.5 h-3.5 text-teal-500 shrink-0" />
                    <span>Shared only when you link a partner</span>
                  </div>
                  <SharedBadge />
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  When linked, your partner sees only your shift availability, optional sleep time
                  after night shifts, shared groceries, shared reminders, shared plans, and any
                  repeating commitments, trips, or leave dates you mark as shared. Unlinking revokes
                  access immediately.
                </p>
              </div>

              <div className="rounded-2xl border border-teal-500/25 bg-teal-500/[0.06] dark:bg-teal-500/[0.08] p-3.5 space-y-1.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                  <ShieldCheck className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
                  <span>What the developer can view: Nothing</span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  There is no admin dashboard, no analytics or ad tracking, and no developer access
                  to your personal schedule or records. Uploaded roster photos are read in memory
                  and discarded immediately—never saved. Per-user database rules protect every
                  record, and you can export or delete everything anytime.
                </p>
              </div>

              <div className="rounded-2xl border border-slate-200/80 dark:border-white/[0.07] bg-slate-50/70 dark:bg-[#0B0F1A]/80 p-3.5 space-y-1">
                <p className="text-xs font-semibold text-slate-900 dark:text-white">
                  Archived earlier data
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  Any records from hidden older sections stay privately stored in your account (not
                  deleted) and remain included in Export and Delete account.
                </p>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
