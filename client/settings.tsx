import { useRpc, useSettings, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { copyText, Modal, TextInput, useToast } from "@getpaseo/plugin/client/react-native";
import { SettingsAction, SettingsCard, SettingsInput, SettingsSection, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import React, { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { settingsBackupReadRpc, settingsBackupSaveRpc } from "../shared/rpc";
import { genuiSettings, parseSettingsImportJson } from "../shared/settings";

export function GenUiSettingsScreen({ theme }: PluginSurfaceProps) {
  const settings = useSettings(genuiSettings);
  const toast = useToast();
  const queryClient = useQueryClient();
  const readBackup = useRpc(settingsBackupReadRpc);
  const saveBackup = useRpc(settingsBackupSaveRpc);

  const [folders, setFolders] = useState<string | null>(null);
  const [showImport, setShowImport] = useState(false);
  const [importDraft, setImportDraft] = useState("");
  const [busy, setBusy] = useState(false);

  const backupQuery = useQuery({
    queryKey: ["genui", "settings-backup"],
    queryFn: () => readBackup({}),
  });

  if (settings.status === "loading") {
    return (
      <View style={{ padding: 16 }}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>Loading settings…</Text>
      </View>
    );
  }

  if (settings.status !== "ready") {
    return (
      <View style={{ padding: 16 }}>
        <Text style={{ color: theme.colors.statusDanger, fontSize: 13 }}>{settings.error}</Text>
      </View>
    );
  }

  const { values, revision, save } = settings;
  const backup = backupQuery.data;
  const backupDate = backup?.savedAt ? new Date(backup.savedAt).toLocaleString() : null;

  const handleBackupNow = async () => {
    setBusy(true);
    try {
      const res = await saveBackup({ values });
      await queryClient.invalidateQueries({ queryKey: ["genui", "settings-backup"] });
      toast.show(`Backup saved to ${res.path}`, { variant: "success" });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreBackup = async () => {
    if (!backup?.exists || !backup.values) {
      toast.error("No saved backup file found.");
      return;
    }
    setBusy(true);
    try {
      await save(backup.values, revision);
      setFolders(backup.values.extraFolders);
      toast.show("Settings restored from local backup", { variant: "success" });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleExportJson = async () => {
    const payload = JSON.stringify({ version: 1, savedAt: Date.now(), values }, null, 2);
    await copyText(payload);
    toast.show("Settings JSON copied to clipboard", { variant: "success" });
  };

  const handleImportJson = async () => {
    const parsed = parseSettingsImportJson(importDraft);
    if (!parsed.ok) {
      toast.error(parsed.error);
      return;
    }
    setBusy(true);
    try {
      await save(parsed.values, revision);
      await saveBackup({ values: parsed.values }).catch(() => undefined);
      await queryClient.invalidateQueries({ queryKey: ["genui", "settings-backup"] });
      setFolders(parsed.values.extraFolders);
      setShowImport(false);
      setImportDraft("");
      toast.show("Settings imported and backed up", { variant: "success" });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={{ gap: 16 }}>
      <SettingsSection title="Agent instructions">
        <SettingsCard>
          <SettingsSwitch
            label="Automatically teach new agents Generative UI"
            hint="Enables inline ```ui and ```app support for new agents on creation."
            value={values.autoInstructions}
            onValueChange={(autoInstructions) => {
              void save({ ...values, autoInstructions }, revision);
            }}
          />
          <SettingsSwitch
            label="Load component docs via MCP (recommended)"
            hint="Injects only a compact skill and attaches the local `genui` MCP server (`genui_guide`, `genui_list_components`, `genui_examples`, `genui_check_ui`, `web_search`, `web_fetch`). Manage custom MCP servers from the Gen-UI Plus sidebar screen → MCP Servers tab."
            value={values.instructionMode === "mcp"}
            disabled={!values.autoInstructions}
            onValueChange={(useMcp) => {
              void save({ ...values, instructionMode: useMcp ? "mcp" : "full" }, revision);
            }}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Network and web lookups">
        <SettingsCard>
          <SettingsSwitch
            label="Web lookups"
            hint="Enables local `web_search` and `web_fetch` MCP tools plus ImageSearch (Wikimedia Commons), Map (Photon geocoding and OpenStreetMap tiles), and https Image links with private-IP SSRF protection."
            value={values.webLookups}
            onValueChange={(webLookups) => {
              void save({ ...values, webLookups }, revision);
            }}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Files">
        <SettingsCard>
          <SettingsInput
            label="Extra folders"
            hint="Comma-separated folders, besides the workspace, thread storage and /tmp, that Load, Snippet and Image can read."
            initialValue={values.extraFolders}
            placeholder="~/dev/scratch"
            onChangeText={setFolders}
          />
          <SettingsAction
            label="Apply folder changes"
            actionLabel="Save"
            disabled={folders === null || folders === values.extraFolders}
            onPress={() => {
              if (folders !== null) void save({ ...values, extraFolders: folders }, revision);
            }}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Backup & restore">
        <SettingsCard>
          <SettingsAction
            label="Restore saved config"
            hint={
              backup?.exists
                ? `Local backup in ${backup.path}${backupDate ? ` (saved ${backupDate})` : ""}. Survives plugin removal & reinstall.`
                : `No backup found yet at ${backup?.path ?? "~/.paseo/genui-settings-backup.json"}. Changes are backed up automatically.`
            }
            actionLabel="Restore"
            disabled={busy || !backup?.exists}
            onPress={() => void handleRestoreBackup()}
          />
          <SettingsAction
            label="Save backup now"
            hint="Write current preferences and custom MCP servers to ~/.paseo/genui-settings-backup.json (mode 0600)."
            actionLabel="Backup"
            disabled={busy}
            onPress={() => void handleBackupNow()}
          />
          <SettingsAction
            label="Export configuration JSON"
            hint="Copy all Gen-UI Plus settings (including custom MCP servers) to the clipboard."
            actionLabel="Export JSON"
            disabled={busy}
            onPress={() => void handleExportJson()}
          />
          <SettingsAction
            label="Import configuration JSON"
            hint="Paste an exported Gen-UI Plus settings JSON to restore on any machine."
            actionLabel="Import JSON"
            disabled={busy}
            onPress={() => {
              setImportDraft("");
              setShowImport(true);
            }}
          />
        </SettingsCard>
      </SettingsSection>

      {showImport ? (
        <Modal
          title="Import Gen-UI Plus settings JSON"
          open={true}
          onOpenChange={(open) => {
            if (!open) setShowImport(false);
          }}
        >
          <Modal.Content>
            <View style={{ gap: 12 }}>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12.5 }}>
                Paste the JSON exported from Gen-UI Plus settings (or the contents of ~/.paseo/genui-settings-backup.json).
              </Text>
              <TextInput
                value={importDraft}
                onChangeText={setImportDraft}
                placeholder='{"version":1,"values":{"customMcpServersJson":"..."}}'
                multiline
                style={{
                  minHeight: 160,
                  padding: 10,
                  borderRadius: 8,
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: theme.colors.border,
                  backgroundColor: theme.colors.surface2,
                  color: theme.colors.foreground,
                  fontFamily: "monospace",
                  fontSize: 12,
                  textAlignVertical: "top",
                }}
              />
              <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
                <Pressable
                  onPress={() => setShowImport(false)}
                  style={{
                    paddingHorizontal: 12,
                    paddingVertical: 7,
                    borderRadius: 7,
                    backgroundColor: theme.colors.surface1,
                    borderWidth: StyleSheet.hairlineWidth,
                    borderColor: theme.colors.border,
                  }}
                >
                  <Text style={{ color: theme.colors.foreground, fontSize: 12.5, fontWeight: "500" }}>
                    Cancel
                  </Text>
                </Pressable>
                <Pressable
                  disabled={busy || importDraft.trim() === ""}
                  onPress={() => void handleImportJson()}
                  style={{
                    paddingHorizontal: 12,
                    paddingVertical: 7,
                    borderRadius: 7,
                    backgroundColor: theme.colors.accent,
                    opacity: busy || importDraft.trim() === "" ? 0.45 : 1,
                  }}
                >
                  <Text style={{ color: theme.colors.accentForeground, fontSize: 12.5, fontWeight: "600" }}>
                    Import & Restore
                  </Text>
                </Pressable>
              </View>
            </View>
          </Modal.Content>
        </Modal>
      ) : null}
    </View>
  );
}
