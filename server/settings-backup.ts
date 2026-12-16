import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { genuiSettings, parseSettingsImportJson, type GenUiSettingsValues } from "../shared/settings";

export type { GenUiSettingsValues };

export interface StoredSettingsBackup {
  readonly version: 1;
  readonly savedAt: number;
  readonly values: GenUiSettingsValues;
}

export interface SettingsBackupSnapshot {
  readonly exists: boolean;
  readonly savedAt: number | null;
  readonly path: string;
  readonly values: GenUiSettingsValues | null;
}

export const DEFAULT_SETTINGS_BACKUP_PATH = join(homedir(), ".paseo", "genui-settings-backup.json");

export function isNonDefaultSettings(values: GenUiSettingsValues): boolean {
  return (
    values.autoInstructions !== true ||
    values.instructionMode !== "mcp" ||
    values.webLookups !== true ||
    values.extraFolders.trim() !== "" ||
    values.customMcpServersJson.trim() !== "" ||
    values.disabledMcpServers.length > 0
  );
}

export function readSettingsBackup(backupPath = DEFAULT_SETTINGS_BACKUP_PATH): SettingsBackupSnapshot {
  if (!existsSync(backupPath)) {
    return { exists: false, savedAt: null, path: backupPath, values: null };
  }
  try {
    const raw = readFileSync(backupPath, "utf8");
    const parsed = parseSettingsImportJson(raw);
    if (!parsed.ok) {
      return { exists: false, savedAt: null, path: backupPath, values: null };
    }
    return {
      exists: true,
      savedAt: parsed.savedAt,
      path: backupPath,
      values: parsed.values,
    };
  } catch {
    return { exists: false, savedAt: null, path: backupPath, values: null };
  }
}

export function writeSettingsBackup(
  values: GenUiSettingsValues,
  backupPath = DEFAULT_SETTINGS_BACKUP_PATH,
): StoredSettingsBackup {
  const validated = genuiSettings.schema.parse(values);
  const payload: StoredSettingsBackup = {
    version: 1,
    savedAt: Date.now(),
    values: validated,
  };
  mkdirSync(dirname(backupPath), { recursive: true });
  const tmpPath = `${backupPath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  try {
    chmodSync(tmpPath, 0o600);
  } catch {
    // Ignore chmod failures on filesystems that don't support POSIX modes.
  }
  renameSync(tmpPath, backupPath);
  return payload;
}

/**
 * Automatically mirrors settings on startup without clobbering an existing
 * backup when the plugin was just reinstalled with blank default settings.
 */
export function maybeAutoBackupOnStartup(
  values: GenUiSettingsValues,
  backupPath = DEFAULT_SETTINGS_BACKUP_PATH,
): boolean {
  if (!isNonDefaultSettings(values) && existsSync(backupPath)) {
    return false;
  }
  if (!isNonDefaultSettings(values)) {
    return false;
  }
  writeSettingsBackup(values, backupPath);
  return true;
}
