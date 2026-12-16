import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseSettingsImportJson } from "../shared/settings";
import {
  maybeAutoBackupOnStartup,
  readSettingsBackup,
  writeSettingsBackup,
  type GenUiSettingsValues,
} from "./settings-backup";

const tempDirs: string[] = [];

function makeTempBackupPath(): string {
  const dir = mkdtempSync(join(tmpdir(), "genui-settings-backup-"));
  tempDirs.push(dir);
  return join(dir, "genui-settings-backup.json");
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

const SAMPLE_CUSTOM_VALUES: GenUiSettingsValues = {
  autoInstructions: true,
  instructionMode: "mcp",
  webLookups: false,
  extraFolders: "~/dev/scratch",
  customMcpServersJson: JSON.stringify({ notion: { type: "http", url: "https://mcp.notion.com/mcp" } }),
  disabledMcpServers: ["old-server"],
};

const DEFAULT_VALUES: GenUiSettingsValues = {
  autoInstructions: true,
  instructionMode: "mcp",
  webLookups: true,
  extraFolders: "",
  customMcpServersJson: "",
  disabledMcpServers: [],
};

describe("settings-backup", () => {
  it("writes with mode 0600 and reads back the saved configuration", () => {
    const backupPath = makeTempBackupPath();
    const written = writeSettingsBackup(SAMPLE_CUSTOM_VALUES, backupPath);

    expect(written.version).toBe(1);
    expect(written.savedAt).toBeGreaterThan(0);

    if (process.platform !== "win32") {
      expect(statSync(backupPath).mode & 0o777).toBe(0o600);
    }

    const read = readSettingsBackup(backupPath);
    expect(read.exists).toBe(true);
    expect(read.values).toEqual(SAMPLE_CUSTOM_VALUES);
  });

  it("does not overwrite an existing backup with blank defaults on reinstall startup", () => {
    const backupPath = makeTempBackupPath();
    writeSettingsBackup(SAMPLE_CUSTOM_VALUES, backupPath);

    // Simulate freshly reinstalled plugin starting up with blank default settings
    const overwrote = maybeAutoBackupOnStartup(DEFAULT_VALUES, backupPath);
    expect(overwrote).toBe(false);

    const preserved = readSettingsBackup(backupPath);
    expect(preserved.exists).toBe(true);
    expect(preserved.values).toEqual(SAMPLE_CUSTOM_VALUES);
  });

  it("parses both wrapped backup JSON and flat settings JSON for import", () => {
    const backupPath = makeTempBackupPath();
    writeSettingsBackup(SAMPLE_CUSTOM_VALUES, backupPath);
    const wrappedRaw = readFileSync(backupPath, "utf8");

    const fromWrapped = parseSettingsImportJson(wrappedRaw);
    expect(fromWrapped.ok).toBe(true);
    if (fromWrapped.ok) {
      expect(fromWrapped.values).toEqual(SAMPLE_CUSTOM_VALUES);
    }

    const fromFlat = parseSettingsImportJson(JSON.stringify({ customMcpServersJson: '{"a":{"command":"node"}}' }));
    expect(fromFlat.ok).toBe(true);
    if (fromFlat.ok) {
      expect(fromFlat.values.customMcpServersJson).toBe('{"a":{"command":"node"}}');
      expect(fromFlat.values.autoInstructions).toBe(true);
    }

    expect(parseSettingsImportJson("not json").ok).toBe(false);
    expect(parseSettingsImportJson("[]").ok).toBe(false);
  });
});
