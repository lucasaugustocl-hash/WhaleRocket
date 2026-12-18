export type GlassMode = "high" | "balanced" | "solid";
export type AutoCleanSchedule = "off" | "startup" | "weekly";

export interface AppPreferences {
  pollIntervalMs: 1000 | 2000 | 5000;
  glassMode: GlassMode;
  largeFileMinMb: 50 | 100 | 500 | 1024;
  minimizeToTray: boolean;
  // Smart Alerts (Glass Toast)
  cpuTempAlertEnabled: boolean;
  cpuTempAlertThresholdC: 80 | 85 | 90;
  gpuTempAlertEnabled: boolean;
  gpuTempAlertThresholdC: 75 | 80 | 85 | 90;
  diskAlertEnabled: boolean;
  diskAlertMinFreePct: 10 | 15 | 20;
  // Scheduled Auto Rocket Cleanup
  autoCleanSchedule: AutoCleanSchedule;
  lastAutoCleanEpochMs: number;
  // Auto Profiles (Game / Heavy Work Mode)
  autoRocketEnabled: boolean;
  autoRocketApps: string[];
  // Verificação de novas versões no GitHub
  updateCheckEnabled: boolean;
  lastUpdateCheckMs: number;
  dismissedUpdateVersion: string;
}

const PREFS_STORAGE_KEY = "whalerocket_preferences";

export const DEFAULT_AUTO_ROCKET_APPS = [
  "valorant-win64-shipping.exe",
  "cs2.exe",
  "gta5.exe",
  "fortniteclient-win64-shipping.exe",
  "league of legends.exe",
  "obs64.exe",
  "adobe premiere pro.exe",
  "resolve.exe",
];

export const DEFAULT_PREFERENCES: AppPreferences = {
  pollIntervalMs: 2000,
  glassMode: "balanced",
  largeFileMinMb: 100,
  minimizeToTray: false,
  cpuTempAlertEnabled: true,
  cpuTempAlertThresholdC: 85,
  gpuTempAlertEnabled: true,
  gpuTempAlertThresholdC: 85,
  diskAlertEnabled: true,
  diskAlertMinFreePct: 15,
  autoCleanSchedule: "off",
  lastAutoCleanEpochMs: 0,
  autoRocketEnabled: false,
  autoRocketApps: DEFAULT_AUTO_ROCKET_APPS,
  updateCheckEnabled: true,
  lastUpdateCheckMs: 0,
  dismissedUpdateVersion: "",
};

export function loadPreferences(): AppPreferences {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_PREFERENCES;
    const parsed = JSON.parse(raw) as Partial<AppPreferences> & {
      tempAlertEnabled?: boolean;
      tempAlertThresholdC?: number;
    };
    const legacyTempEnabled =
      typeof parsed.tempAlertEnabled === "boolean"
        ? parsed.tempAlertEnabled
        : undefined;
    const legacyTempThreshold =
      parsed.tempAlertThresholdC === 80 ||
      parsed.tempAlertThresholdC === 85 ||
      parsed.tempAlertThresholdC === 90
        ? parsed.tempAlertThresholdC
        : undefined;
    return {
      pollIntervalMs:
        parsed.pollIntervalMs === 1000 ||
        parsed.pollIntervalMs === 2000 ||
        parsed.pollIntervalMs === 5000
          ? parsed.pollIntervalMs
          : DEFAULT_PREFERENCES.pollIntervalMs,
      glassMode:
        parsed.glassMode === "high" ||
        parsed.glassMode === "balanced" ||
        parsed.glassMode === "solid"
          ? parsed.glassMode
          : DEFAULT_PREFERENCES.glassMode,
      largeFileMinMb:
        parsed.largeFileMinMb === 50 ||
        parsed.largeFileMinMb === 100 ||
        parsed.largeFileMinMb === 500 ||
        parsed.largeFileMinMb === 1024
          ? parsed.largeFileMinMb
          : DEFAULT_PREFERENCES.largeFileMinMb,
      minimizeToTray: Boolean(parsed.minimizeToTray),
      cpuTempAlertEnabled:
        typeof parsed.cpuTempAlertEnabled === "boolean"
          ? parsed.cpuTempAlertEnabled
          : (legacyTempEnabled ?? DEFAULT_PREFERENCES.cpuTempAlertEnabled),
      cpuTempAlertThresholdC:
        parsed.cpuTempAlertThresholdC === 80 ||
        parsed.cpuTempAlertThresholdC === 85 ||
        parsed.cpuTempAlertThresholdC === 90
          ? parsed.cpuTempAlertThresholdC
          : (legacyTempThreshold ?? DEFAULT_PREFERENCES.cpuTempAlertThresholdC),
      gpuTempAlertEnabled:
        typeof parsed.gpuTempAlertEnabled === "boolean"
          ? parsed.gpuTempAlertEnabled
          : (legacyTempEnabled ?? DEFAULT_PREFERENCES.gpuTempAlertEnabled),
      gpuTempAlertThresholdC:
        parsed.gpuTempAlertThresholdC === 75 ||
        parsed.gpuTempAlertThresholdC === 80 ||
        parsed.gpuTempAlertThresholdC === 85 ||
        parsed.gpuTempAlertThresholdC === 90
          ? parsed.gpuTempAlertThresholdC
          : (legacyTempThreshold ?? DEFAULT_PREFERENCES.gpuTempAlertThresholdC),
      diskAlertEnabled:
        typeof parsed.diskAlertEnabled === "boolean"
          ? parsed.diskAlertEnabled
          : DEFAULT_PREFERENCES.diskAlertEnabled,
      diskAlertMinFreePct:
        parsed.diskAlertMinFreePct === 10 ||
        parsed.diskAlertMinFreePct === 15 ||
        parsed.diskAlertMinFreePct === 20
          ? parsed.diskAlertMinFreePct
          : DEFAULT_PREFERENCES.diskAlertMinFreePct,
      autoCleanSchedule:
        parsed.autoCleanSchedule === "off" ||
        parsed.autoCleanSchedule === "startup" ||
        parsed.autoCleanSchedule === "weekly"
          ? parsed.autoCleanSchedule
          : DEFAULT_PREFERENCES.autoCleanSchedule,
      lastAutoCleanEpochMs:
        typeof parsed.lastAutoCleanEpochMs === "number"
          ? parsed.lastAutoCleanEpochMs
          : 0,
      autoRocketEnabled: Boolean(parsed.autoRocketEnabled),
      autoRocketApps:
        Array.isArray(parsed.autoRocketApps) && parsed.autoRocketApps.length > 0
          ? parsed.autoRocketApps.filter((s) => typeof s === "string" && s.trim().length > 0)
          : DEFAULT_AUTO_ROCKET_APPS,
      updateCheckEnabled:
        typeof parsed.updateCheckEnabled === "boolean"
          ? parsed.updateCheckEnabled
          : DEFAULT_PREFERENCES.updateCheckEnabled,
      lastUpdateCheckMs:
        typeof parsed.lastUpdateCheckMs === "number" ? parsed.lastUpdateCheckMs : 0,
      dismissedUpdateVersion:
        typeof parsed.dismissedUpdateVersion === "string" ? parsed.dismissedUpdateVersion : "",
    };
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

export function savePreferences(prefs: AppPreferences): void {
  localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
}
