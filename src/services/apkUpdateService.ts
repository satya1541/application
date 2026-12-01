import { AppState, AppStateStatus, Linking, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import * as Updates from 'expo-updates';
import { APP_CONFIG } from '@/config/version';

const APP_VERSION_URL = 'https://ext.sevennova.in/api/app-version';
const APK_SNOOZE_STORAGE_KEY = '@shorty_apk_update_snooze_v1';
const AUTO_CHECK_COOLDOWN_MS = 15 * 60 * 1000;
const DEFAULT_SNOOZE_HOURS = 24;
const REQUEST_TIMEOUT_MS = 8000;

export interface RemoteApkReleaseInfo {
  latestVersion: string;
  minSupportedVersion: string;
  displayVersion: string;
  releaseTag: string;
  downloadUrl: string;
  forceUpdate: boolean;
  isActive: boolean;
  releaseNotes: string[];
  publishedAt: string | null;
  checksumSha256?: string;
}

export interface ApkUpdateState {
  isChecking: boolean;
  currentNativeVersion: string;
  channel: string;
  availableRelease: RemoteApkReleaseInfo | null;
  isModalVisible: boolean;
  isForceUpdate: boolean;
  downloadError: string | null;
  lastCheckedAt: Date | null;
}

interface SnoozeRecord {
  version: string;
  snoozedUntil: number;
}

type ApkUpdateListener = (state: ApkUpdateState) => void;

const listeners = new Set<ApkUpdateListener>();
let lastAutoCheckTimestamp = 0;
let initialized = false;

/**
 * Compares numeric dot-separated version strings (e.g. "6.0" vs "5.0" or "6.0.1 (Preview)").
 * Returns 1 when a > b, -1 when a < b, and 0 when equal.
 */
export function compareNativeVersions(a: string, b: string): number {
  const parseParts = (raw: string): number[] => {
    const cleaned = raw.trim().replace(/^v/i, '').split(/[\s\-+]/)[0] || '';
    if (!/^\d+(?:\.\d+)*$/.test(cleaned)) {
      return [];
    }
    return cleaned.split('.').map((part) => Number.parseInt(part, 10) || 0);
  };

  const partsA = parseParts(a);
  const partsB = parseParts(b);
  if (partsA.length === 0 || partsB.length === 0) {
    return 0;
  }

  const maxLen = Math.max(partsA.length, partsB.length);
  for (let i = 0; i < maxLen; i += 1) {
    const numA = partsA[i] ?? 0;
    const numB = partsB[i] ?? 0;
    if (numA > numB) return 1;
    if (numA < numB) return -1;
  }

  return 0;
}

/**
 * Reads the compiled native binary runtime version (unaffected by OTA bundles when
 * expo.runtimeVersion uses policy "appVersion").
 */
export function getCurrentNativeBuildVersion(): string {
  const runtime = typeof Updates.runtimeVersion === 'string' ? Updates.runtimeVersion.trim() : '';
  if (runtime && /^\d+(?:\.\d+)*$/.test(runtime.replace(/^v/i, ''))) {
    return runtime.replace(/^v/i, '');
  }

  const configVersion = Constants.expoConfig?.version?.trim() || '';
  if (configVersion && /^\d+(?:\.\d+)*$/.test(configVersion.replace(/^v/i, ''))) {
    return configVersion.replace(/^v/i, '');
  }

  return APP_CONFIG.baseVersion;
}

function getCurrentChannel(): string {
  return (typeof Updates.channel === 'string' && Updates.channel.trim()) || APP_CONFIG.channel || 'preview';
}

function isSafeHttpsUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed.toLowerCase().startsWith('https://')) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' && parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

function normalizeReleasePayload(payload: unknown): RemoteApkReleaseInfo | null {
  if (!payload || typeof payload !== 'object') {
    return null;
  }

  const root = payload as Record<string, unknown>;
  const channelKey = getCurrentChannel();
  const channelsObj =
    root.channels && typeof root.channels === 'object' ? (root.channels as Record<string, unknown>) : undefined;
  const candidateRaw =
    (channelsObj?.[channelKey] && typeof channelsObj[channelKey] === 'object'
      ? (channelsObj[channelKey] as Record<string, unknown>)
      : undefined) ||
    (root.android && typeof root.android === 'object' ? (root.android as Record<string, unknown>) : root);

  const pickString = (...keys: string[]): string => {
    for (const key of keys) {
      const value = candidateRaw[key];
      if (typeof value === 'string' && value.trim().length > 0) {
        return value.trim();
      }
    }
    return '';
  };

  const pickBoolean = (fallback: boolean, ...keys: string[]): boolean => {
    for (const key of keys) {
      const value = candidateRaw[key];
      if (typeof value === 'boolean') {
        return value;
      }
    }
    return fallback;
  };

  const latestVersion = pickString('latestVersion', 'latest_version', 'version');
  const downloadUrl = pickString('downloadUrl', 'download_url', 'apkUrl', 'apk_url');
  if (!latestVersion || !isSafeHttpsUrl(downloadUrl)) {
    return null;
  }

  const rawNotes = candidateRaw.releaseNotes ?? candidateRaw.release_notes;
  const releaseNotes = Array.isArray(rawNotes)
    ? rawNotes.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : [];

  const rawChecksum = pickString('checksumSha256', 'checksum_sha256', 'sha256');
  const checksumSha256 = /^[a-f0-9]{64}$/i.test(rawChecksum) ? rawChecksum.toLowerCase() : undefined;

  return {
    latestVersion,
    minSupportedVersion: pickString('minSupportedVersion', 'min_supported_version') || '1.0',
    displayVersion: pickString('displayVersion', 'display_version') || latestVersion,
    releaseTag: pickString('releaseTag', 'release_tag') || `v${latestVersion}`,
    downloadUrl,
    forceUpdate: pickBoolean(false, 'forceUpdate', 'force_update'),
    isActive: pickBoolean(true, 'isActive', 'is_active', 'enabled'),
    releaseNotes,
    publishedAt: pickString('publishedAt', 'published_at') || null,
    ...(checksumSha256 ? { checksumSha256 } : {}),
  };
}

let currentState: ApkUpdateState = {
  isChecking: false,
  currentNativeVersion: getCurrentNativeBuildVersion(),
  channel: getCurrentChannel(),
  availableRelease: null,
  isModalVisible: false,
  isForceUpdate: false,
  downloadError: null,
  lastCheckedAt: null,
};

function notifyListeners(): void {
  const snapshot: ApkUpdateState = { ...currentState };
  listeners.forEach((listener) => listener(snapshot));
}

async function readSnoozeRecord(): Promise<SnoozeRecord | null> {
  try {
    const raw = await AsyncStorage.getItem(APK_SNOOZE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SnoozeRecord>;
    if (typeof parsed.version === 'string' && typeof parsed.snoozedUntil === 'number') {
      return { version: parsed.version, snoozedUntil: parsed.snoozedUntil };
    }
    return null;
  } catch {
    return null;
  }
}

async function isVersionSnoozed(version: string): Promise<boolean> {
  const record = await readSnoozeRecord();
  if (!record || record.version !== version) {
    return false;
  }
  return record.snoozedUntil > Date.now();
}

export function subscribeToApkUpdates(listener: ApkUpdateListener): () => void {
  listeners.add(listener);
  listener({ ...currentState });
  return () => {
    listeners.delete(listener);
  };
}

export function getApkUpdateState(): ApkUpdateState {
  return { ...currentState };
}

/**
 * Checks ext.sevennova.in for a newer Android APK build and surfaces the upgrade prompt
 * only when the compiled native runtime version is older than remote latestVersion.
 */
export async function checkForNativeApkUpdate(options?: {
  force?: boolean;
  openModalIfAvailable?: boolean;
}): Promise<RemoteApkReleaseInfo | null> {
  if (Platform.OS === 'web') {
    return null;
  }

  const force = Boolean(options?.force);
  const openModalIfAvailable = options?.openModalIfAvailable !== false;
  const now = Date.now();

  if (!force && now - lastAutoCheckTimestamp < AUTO_CHECK_COOLDOWN_MS) {
    return currentState.availableRelease;
  }

  if (currentState.isChecking) {
    return currentState.availableRelease;
  }

  const currentNative = getCurrentNativeBuildVersion();
  const channel = getCurrentChannel();
  lastAutoCheckTimestamp = now;

  currentState.isChecking = true;
  currentState.currentNativeVersion = currentNative;
  currentState.channel = channel;
  currentState.downloadError = null;
  notifyListeners();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const queryUrl = `${APP_VERSION_URL}?platform=${encodeURIComponent(Platform.OS)}&channel=${encodeURIComponent(
      channel
    )}&current=${encodeURIComponent(currentNative)}`;

    const response = await fetch(queryUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });

    if (!response.ok) {
      currentState.isChecking = false;
      currentState.lastCheckedAt = new Date();
      notifyListeners();
      return null;
    }

    const json = (await response.json()) as unknown;
    const release = normalizeReleasePayload(json);

    currentState.isChecking = false;
    currentState.lastCheckedAt = new Date();

    if (!release || !release.isActive || compareNativeVersions(release.latestVersion, currentNative) <= 0) {
      currentState.availableRelease = null;
      currentState.isForceUpdate = false;
      currentState.isModalVisible = false;
      notifyListeners();
      return null;
    }

    const isForceUpdate =
      release.forceUpdate || compareNativeVersions(release.minSupportedVersion, currentNative) > 0;
    const snoozed = !force && !isForceUpdate ? await isVersionSnoozed(release.latestVersion) : false;

    currentState.availableRelease = release;
    currentState.isForceUpdate = isForceUpdate;
    currentState.isModalVisible = openModalIfAvailable && (!snoozed || force || isForceUpdate);
    notifyListeners();
    return release;
  } catch {
    currentState.isChecking = false;
    currentState.lastCheckedAt = new Date();
    notifyListeners();
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function openApkUpdateModal(): void {
  if (!currentState.availableRelease) {
    return;
  }
  currentState.downloadError = null;
  currentState.isModalVisible = true;
  notifyListeners();
}

export async function dismissApkUpdateModal(snoozeHours = DEFAULT_SNOOZE_HOURS): Promise<void> {
  if (currentState.isForceUpdate) {
    return;
  }

  const version = currentState.availableRelease?.latestVersion;
  currentState.isModalVisible = false;
  currentState.downloadError = null;
  notifyListeners();

  if (version) {
    const snoozeMs = Math.max(1, snoozeHours) * 60 * 60 * 1000;
    const record: SnoozeRecord = {
      version,
      snoozedUntil: Date.now() + snoozeMs,
    };
    await AsyncStorage.setItem(APK_SNOOZE_STORAGE_KEY, JSON.stringify(record)).catch(() => {});
  }
}

export async function openApkDownloadUrl(): Promise<boolean> {
  const release = currentState.availableRelease;
  if (!release || !isSafeHttpsUrl(release.downloadUrl)) {
    currentState.downloadError = 'Download link is invalid or unavailable.';
    notifyListeners();
    return false;
  }

  try {
    await Linking.openURL(release.downloadUrl);
    currentState.downloadError = null;
    notifyListeners();
    return true;
  } catch (err: any) {
    currentState.downloadError = err?.message || 'Unable to open your browser to download the APK.';
    notifyListeners();
    return false;
  }
}

/**
 * Starts delayed startup and foreground resume checks for new native APK releases.
 */
export function initApkUpdateManager(): () => void {
  if (initialized || Platform.OS === 'web') {
    return () => {};
  }
  initialized = true;

  if (__DEV__) {
    return () => {
      initialized = false;
    };
  }

  const startupTimer = setTimeout(() => {
    checkForNativeApkUpdate({ force: false, openModalIfAvailable: true }).catch(() => {});
  }, 3500);

  const subscription = AppState.addEventListener('change', (nextState: AppStateStatus) => {
    if (nextState === 'active') {
      checkForNativeApkUpdate({ force: false, openModalIfAvailable: true }).catch(() => {});
    }
  });

  return () => {
    clearTimeout(startupTimer);
    subscription.remove();
    initialized = false;
  };
}
