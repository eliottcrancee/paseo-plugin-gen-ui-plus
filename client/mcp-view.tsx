import type { PluginTheme } from "@getpaseo/plugin";
import { openExternalUrl, useRpc, useSettings } from "@getpaseo/plugin/client";
import { copyText, Icon, Modal, TextInput, useToast } from "@getpaseo/plugin/client/react-native";
import type { McpServerConfig } from "@getpaseo/protocol/agent-types";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { detectPackageRunner, type PackageRunnerWarning } from "../shared/logic/mcp-package-runner";
import {
  mcpInspectToolsRpc,
  mcpOAuthLogoutRpc,
  mcpOAuthStartRpc,
  mcpOAuthStatusRpc,
  type McpOAuthStatusEntry,
  type McpToolTokenEntry,
} from "../shared/rpc";
import {
  genuiSettings,
  parseCustomMcpServers,
  resolveCustomMcpOAuthConfigs,
  serializeCustomMcpServers,
  type CustomMcpOAuthConfig,
} from "../shared/settings";

type ServerType = "http" | "stdio" | "sse";

type InspectState =
  | { readonly status: "loading" }
  | { readonly status: "ok"; readonly toolCount: number; readonly totalTokens: number; readonly tools: readonly McpToolTokenEntry[] }
  | { readonly status: "error"; readonly error: string };

const EMPTY_OAUTH_STATUSES: Record<string, McpOAuthStatusEntry> = {};

function formatTokens(n: number): string {
  if (n >= 1000) return `~${(n / 1000).toFixed(1)}k tok`;
  return `~${n} tok`;
}

function tokenToneColor(tokens: number, theme: PluginTheme): string {
  if (tokens >= 8000) return theme.colors.statusDanger;
  if (tokens >= 2500) return theme.colors.statusWarning;
  return theme.colors.foregroundMuted;
}

export function McpServersView({ theme }: { theme: PluginTheme }) {
  const settings = useSettings(genuiSettings);
  const toast = useToast();
  const queryClient = useQueryClient();
  const fetchOAuthStatus = useRpc(mcpOAuthStatusRpc);
  const startOAuth = useRpc(mcpOAuthStartRpc);
  const logoutOAuth = useRpc(mcpOAuthLogoutRpc);
  const inspectTools = useRpc(mcpInspectToolsRpc);

  // Add / Edit server form state
  const [showAdd, setShowAdd] = useState(false);
  const [editingName, setEditingName] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [type, setType] = useState<ServerType>("http");
  const [url, setUrl] = useState("");
  const [authHeader, setAuthHeader] = useState("");
  const [command, setCommand] = useState("");
  const [argsText, setArgsText] = useState("");

  // Optional Static OAuth fields (for servers without DCR, e.g. Snowflake, Entra ID)
  const [showStaticOAuth, setShowStaticOAuth] = useState(false);
  const [oauthClientId, setOAuthClientId] = useState("");
  const [oauthClientSecret, setOAuthClientSecret] = useState("");
  const [oauthCallbackHost, setOAuthCallbackHost] = useState<"127.0.0.1" | "localhost">("127.0.0.1");
  const [oauthCallbackPort, setOAuthCallbackPort] = useState("19876");
  const [oauthCallbackPath, setOAuthCallbackPath] = useState("/oauth/callback");
  const [oauthScope, setOAuthScope] = useState("");

  // Tool & token inspection state per server
  const [inspections, setInspections] = useState<Record<string, InspectState>>({});
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});
  const [inspectingAll, setInspectingAll] = useState(false);
  const [pendingInspectConfirm, setPendingInspectConfirm] = useState<{
    readonly targets: readonly string[];
    readonly warnings: readonly PackageRunnerWarning[];
    readonly isAll: boolean;
  } | null>(null);

  // Raw JSON editor state
  const [showJson, setShowJson] = useState(false);
  const [jsonDraft, setJsonDraft] = useState<string | null>(null);

  // OAuth status & active sign-in state
  const [startingUrl, setStartingUrl] = useState<string | null>(null);
  const [pendingLinks, setPendingLinks] = useState<Record<string, string>>({});
  const prevStatusRef = useRef<Record<string, McpOAuthStatusEntry["status"]>>({});
  const probedUrlsKeyRef = useRef<string>("");

  const savedJson = settings.status === "ready" ? settings.values.customMcpServersJson : "";
  const savedParsed = useMemo(() => parseCustomMcpServers(savedJson), [savedJson]);
  const savedOAuthConfigs = useMemo(() => resolveCustomMcpOAuthConfigs(savedJson), [savedJson]);
  const rawDraft = jsonDraft ?? savedJson;
  const draftParsed = useMemo(() => parseCustomMcpServers(rawDraft), [rawDraft]);

  const httpUrls = useMemo(() => {
    if (!savedParsed.ok) return [];
    const urls: string[] = [];
    for (const server of Object.values(savedParsed.servers)) {
      if (server.type === "http" || server.type === "sse") {
        urls.push(server.url);
      }
    }
    return urls;
  }, [savedParsed]);

  const urlsKey = httpUrls.join("\0");
  const oauthQueryKey = useMemo(() => ["genui", "mcp-oauth-status", urlsKey] as const, [urlsKey]);

  const oauthQuery = useQuery({
    queryKey: oauthQueryKey,
    enabled: httpUrls.length > 0,
    queryFn: async () => {
      const shouldProbe = probedUrlsKeyRef.current !== urlsKey;
      probedUrlsKeyRef.current = urlsKey;
      const res = await fetchOAuthStatus({ urls: httpUrls, probePublic: shouldProbe });
      return res.statuses;
    },
    refetchInterval: (query) => {
      const data = query.state.data ?? {};
      const anyPending =
        Object.values(data).some((s) => s.status === "pending") || Object.keys(pendingLinks).length > 0;
      return anyPending ? 1500 : false;
    },
  });

  const oauthStatuses = oauthQuery.data ?? EMPTY_OAUTH_STATUSES;

  useEffect(() => {
    for (const [u, entry] of Object.entries(oauthStatuses)) {
      const prev = prevStatusRef.current[u];
      if (prev === "pending" && entry.status === "connected") {
        setPendingLinks((cur) => {
          const next = { ...cur };
          delete next[u];
          return next;
        });
        toast.show("OAuth connected! Start a new session to use this MCP server.", { variant: "success" });
      } else if (prev === "pending" && entry.status !== "pending") {
        setPendingLinks((cur) => {
          const next = { ...cur };
          delete next[u];
          return next;
        });
      }
      prevStatusRef.current[u] = entry.status;
    }
  }, [oauthStatuses, toast]);

  const invalidateOAuth = () => {
    void queryClient.invalidateQueries({ queryKey: oauthQueryKey });
  };

  const handleSignIn = async (serverName: string, serverUrl: string) => {
    setStartingUrl(serverUrl);
    try {
      const res = await startOAuth({ serverName, url: serverUrl });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      if (res.noAuthRequired) {
        toast.show(`"${serverName}" is public — no sign-in required.`, { variant: "success" });
        invalidateOAuth();
        return;
      }
      if (res.authUrl) {
        prevStatusRef.current[serverUrl] = "pending";
        setPendingLinks((cur) => ({ ...cur, [serverUrl]: res.authUrl! }));
        toast.show(`Opening browser to sign in to "${serverName}"…`, { variant: "info" });
        void openExternalUrl(res.authUrl).catch(() => undefined);
      }
      invalidateOAuth();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setStartingUrl(null);
    }
  };

  const handleSignOut = async (serverName: string, serverUrl: string) => {
    try {
      await logoutOAuth({ url: serverUrl });
      setPendingLinks((cur) => {
        const next = { ...cur };
        delete next[serverUrl];
        return next;
      });
      toast.show(`Signed out of "${serverName}"`, { variant: "success" });
      invalidateOAuth();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  if (settings.status === "loading") {
    return (
      <View style={{ padding: 16 }}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>Loading MCP servers…</Text>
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
  const servers: Record<string, McpServerConfig> = savedParsed.ok ? { ...savedParsed.servers } : {};
  const entries = Object.entries(servers);
  const disabledSet = new Set(values.disabledMcpServers);

  const toggleServer = (serverName: string, enabled: boolean) => {
    const nextDisabled = enabled
      ? values.disabledMcpServers.filter((item) => item !== serverName)
      : [...new Set([...values.disabledMcpServers, serverName])];
    void save({ ...values, disabledMcpServers: nextDisabled }, revision);
  };

  const deleteServer = (serverName: string) => {
    const existing = servers[serverName];
    const next = { ...servers };
    delete next[serverName];
    const nextJson = serializeCustomMcpServers(next, savedJson);
    const nextDisabled = values.disabledMcpServers.filter((item) => item !== serverName);
    setJsonDraft(null);
    if (existing && (existing.type === "http" || existing.type === "sse")) {
      void logoutOAuth({ url: existing.url }).catch(() => undefined);
    }
    void save({ ...values, customMcpServersJson: nextJson, disabledMcpServers: nextDisabled }, revision).then(() => {
      toast.show(`Removed MCP server "${serverName}"`, { variant: "success" });
    });
  };

  const resetForm = () => {
    setEditingName(null);
    setName("");
    setType("http");
    setUrl("");
    setAuthHeader("");
    setCommand("");
    setArgsText("");
    setShowStaticOAuth(false);
    setOAuthClientId("");
    setOAuthClientSecret("");
    setOAuthCallbackHost("127.0.0.1");
    setOAuthCallbackPort("19876");
    setOAuthCallbackPath("/oauth/callback");
    setOAuthScope("");
  };

  const openAddForm = () => {
    if (showAdd && editingName === null) {
      setShowAdd(false);
      resetForm();
      return;
    }
    resetForm();
    setShowAdd(true);
  };

  const openEditForm = (serverName: string) => {
    const cfg = servers[serverName];
    if (!cfg) return;
    setEditingName(serverName);
    setName(serverName);
    setType(cfg.type);
    if (cfg.type === "stdio") {
      setCommand(cfg.command);
      setArgsText((cfg.args ?? []).join(" "));
      setUrl("");
      setAuthHeader("");
      setShowStaticOAuth(false);
    } else {
      setUrl(cfg.url);
      const authKey = Object.keys(cfg.headers ?? {}).find((k) => k.toLowerCase() === "authorization");
      setAuthHeader(authKey ? cfg.headers?.[authKey] ?? "" : "");
      setCommand("");
      setArgsText("");
      const existingOAuth = savedOAuthConfigs[serverName];
      if (existingOAuth) {
        setShowStaticOAuth(true);
        setOAuthClientId(existingOAuth.clientId ?? "");
        setOAuthClientSecret(existingOAuth.clientSecret ?? "");
        setOAuthCallbackHost(existingOAuth.callbackHost ?? "127.0.0.1");
        setOAuthCallbackPort(existingOAuth.callbackPort ? String(existingOAuth.callbackPort) : "19876");
        setOAuthCallbackPath(existingOAuth.callbackPath ?? "/oauth/callback");
        setOAuthScope(existingOAuth.scope ?? "");
      } else {
        setShowStaticOAuth(false);
        setOAuthClientId("");
        setOAuthClientSecret("");
        setOAuthCallbackHost("127.0.0.1");
        setOAuthCallbackPort("19876");
        setOAuthCallbackPath("/oauth/callback");
        setOAuthScope("");
      }
    }
    setShowAdd(true);
  };

  const runInspectOne = async (serverName: string) => {
    setInspections((cur) => ({ ...cur, [serverName]: { status: "loading" } }));
    try {
      const res = await inspectTools({ serverName });
      if (res.ok) {
        setInspections((cur) => ({
          ...cur,
          [serverName]: {
            status: "ok",
            toolCount: res.toolCount,
            totalTokens: res.totalTokens,
            tools: res.tools,
          },
        }));
      } else {
        setInspections((cur) => ({ ...cur, [serverName]: { status: "error", error: res.error } }));
      }
    } catch (err) {
      setInspections((cur) => ({
        ...cur,
        [serverName]: { status: "error", error: err instanceof Error ? err.message : String(err) },
      }));
    }
  };

  const runInspectTargets = async (targets: readonly string[], isAll: boolean) => {
    if (targets.length === 0) return;
    if (isAll) setInspectingAll(true);
    try {
      await Promise.all(targets.map((targetName) => runInspectOne(targetName)));
    } finally {
      if (isAll) setInspectingAll(false);
    }
  };

  const inspectOneServer = (serverName: string) => {
    const cfg = savedParsed.ok ? savedParsed.servers[serverName] : undefined;
    const warning = detectPackageRunner(serverName, cfg);
    if (warning) {
      setPendingInspectConfirm({ targets: [serverName], warnings: [warning], isAll: false });
      return;
    }
    void runInspectOne(serverName);
  };

  const inspectAllServers = () => {
    const targets = [
      ...(values.autoInstructions && values.instructionMode === "mcp" ? ["genui"] : []),
      ...entries.filter(([n]) => !disabledSet.has(n)).map(([n]) => n),
    ];
    const warnings = targets
      .map((targetName) => detectPackageRunner(targetName, savedParsed.ok ? savedParsed.servers[targetName] : undefined))
      .filter((w): w is PackageRunnerWarning => w !== null);
    if (warnings.length > 0) {
      setPendingInspectConfirm({ targets, warnings, isAll: true });
      return;
    }
    void runInspectTargets(targets, true);
  };

  const saveServer = () => {
    const cleanName = name.trim();
    if (!cleanName) {
      toast.error("Server name is required");
      return;
    }
    if (cleanName === "genui") {
      toast.error('"genui" is reserved for the built-in server');
      return;
    }

    let config: McpServerConfig;
    let oauthOverride: CustomMcpOAuthConfig | null | undefined;
    if (type === "stdio") {
      const cleanCmd = command.trim();
      if (!cleanCmd) {
        toast.error("Command is required for stdio servers");
        return;
      }
      const args = argsText
        .trim()
        .split(/\s+/)
        .filter(Boolean);
      const prevStdio = editingName && servers[editingName]?.type === "stdio" ? servers[editingName] : undefined;
      config = {
        type: "stdio",
        command: cleanCmd,
        ...(args.length > 0 ? { args } : {}),
        ...(prevStdio?.type === "stdio" && prevStdio.env ? { env: prevStdio.env } : {}),
        alwaysLoad: prevStdio?.alwaysLoad ?? false,
      };
      oauthOverride = null;
    } else {
      const cleanUrl = url.trim();
      if (!cleanUrl) {
        toast.error("URL is required for HTTP/SSE servers");
        return;
      }
      const cleanAuth = authHeader.trim();
      const prevRemote = editingName && servers[editingName]?.type !== "stdio" ? servers[editingName] : undefined;
      const mergedHeaders: Record<string, string> = {};
      if (prevRemote?.headers) {
        for (const [k, v] of Object.entries(prevRemote.headers)) {
          if (k.toLowerCase() !== "authorization") mergedHeaders[k] = v;
        }
      }
      if (cleanAuth) mergedHeaders.Authorization = cleanAuth;

      config = {
        type,
        url: cleanUrl,
        ...(Object.keys(mergedHeaders).length > 0 ? { headers: mergedHeaders } : {}),
        alwaysLoad: prevRemote?.alwaysLoad ?? false,
      };

      const cleanClientId = oauthClientId.trim();
      const cleanClientSecret = oauthClientSecret.trim();
      const cleanScope = oauthScope.trim();
      const cleanPath = oauthCallbackPath.trim();
      const parsedPort = Number.parseInt(oauthCallbackPort.trim(), 10);
      const hasStaticOAuthValues = Boolean(cleanClientId || cleanClientSecret || cleanScope);
      if (showStaticOAuth && hasStaticOAuthValues) {
        if (oauthCallbackPort.trim() && (!Number.isInteger(parsedPort) || parsedPort <= 0 || parsedPort > 65535)) {
          toast.error("Callback port must be an integer between 1 and 65535");
          return;
        }
        oauthOverride = {
          ...(cleanClientId ? { clientId: cleanClientId } : {}),
          ...(cleanClientSecret ? { clientSecret: cleanClientSecret } : {}),
          callbackHost: oauthCallbackHost,
          ...(Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535 ? { callbackPort: parsedPort } : {}),
          ...(cleanPath ? { callbackPath: cleanPath.startsWith("/") ? cleanPath : `/${cleanPath}` } : {}),
          ...(cleanScope ? { scope: cleanScope } : {}),
        };
      } else {
        oauthOverride = null;
      }
    }

    const next = { ...servers };
    if (editingName && editingName !== cleanName) {
      delete next[editingName];
    }
    next[cleanName] = config;
    const nextJson = serializeCustomMcpServers(
      next,
      savedJson,
      oauthOverride !== undefined ? { [cleanName]: oauthOverride } : undefined,
    );
    const nextDisabled = values.disabledMcpServers
      .filter((item) => item !== editingName && item !== cleanName)
      .concat(editingName && disabledSet.has(editingName) ? [cleanName] : []);

    const wasEditing = Boolean(editingName);
    setJsonDraft(null);
    resetForm();
    setShowAdd(false);
    void save({ ...values, customMcpServersJson: nextJson, disabledMcpServers: nextDisabled }, revision).then(() => {
      toast.show(wasEditing ? `Updated MCP server "${cleanName}"` : `Added MCP server "${cleanName}"`, {
        variant: "success",
      });
    });
  };

  let inspectedTotal = 0;
  let inspectedCount = 0;
  if (values.autoInstructions && values.instructionMode === "mcp") {
    const g = inspections.genui;
    if (g?.status === "ok") {
      inspectedTotal += g.totalTokens;
      inspectedCount += 1;
    }
  }
  for (const [serverName] of entries) {
    if (disabledSet.has(serverName)) continue;
    const ins = inspections[serverName];
    if (ins?.status === "ok") {
      inspectedTotal += ins.totalTokens;
      inspectedCount += 1;
    }
  }
  const inspectedTotalTokens = inspectedCount > 0 ? { total: inspectedTotal, count: inspectedCount } : null;

  const computedRedirectUri = `http://${oauthCallbackHost}:${oauthCallbackPort.trim() || "19876"}${
    oauthCallbackPath.trim().startsWith("/") ? oauthCallbackPath.trim() : `/${oauthCallbackPath.trim() || "oauth/callback"}`
  }`;

  const inputStyle = {
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
    color: theme.colors.foreground,
    paddingHorizontal: 10,
    paddingVertical: 7,
    fontSize: 12.5,
  } as const;

  return (
    <ScrollView contentContainerStyle={{ padding: 14, gap: 14 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
        <View style={{ flex: 1, gap: 2, minWidth: 200 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <Text style={{ color: theme.colors.foreground, fontSize: 15, fontWeight: "700" }}>
              Paseo MCP Servers
            </Text>
            {inspectedTotalTokens ? (
              <Text
                style={{
                  color: tokenToneColor(inspectedTotalTokens.total, theme),
                  fontSize: 11.5,
                  fontFamily: "monospace",
                  fontWeight: "600",
                }}
              >
                {formatTokens(inspectedTotalTokens.total)} ({inspectedTotalTokens.count} active)
              </Text>
            ) : null}
          </View>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
            Injected automatically into new sessions across Pi (lazy via pi-mcp-adapter), OpenCode, Claude Code, and Codex.
          </Text>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Pressable
            accessibilityRole="button"
            disabled={inspectingAll}
            onPress={() => void inspectAllServers()}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              paddingHorizontal: 10,
              paddingVertical: 7,
              borderRadius: 8,
              backgroundColor: theme.colors.surface2,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: theme.colors.border,
              opacity: inspectingAll ? 0.5 : 1,
            }}
          >
            <Icon name="Gauge" size={13} color={theme.colors.foreground} />
            <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "600" }}>
              {inspectingAll ? "Inspecting…" : "Inspect tokens"}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={openAddForm}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              paddingHorizontal: 12,
              paddingVertical: 7,
              borderRadius: 8,
              backgroundColor: theme.colors.accent,
            }}
          >
            <Icon name={showAdd ? "X" : "Plus"} size={13} color={theme.colors.accentForeground} />
            <Text style={{ color: theme.colors.accentForeground, fontSize: 12.5, fontWeight: "600" }}>
              {showAdd ? "Cancel" : "Add server"}
            </Text>
          </Pressable>
        </View>
      </View>

      {showAdd ? (
        <View
          style={{
            borderRadius: 10,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: theme.colors.accent,
            backgroundColor: theme.colors.surface2,
            padding: 12,
            gap: 10,
          }}
        >
          <Text style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "600" }}>
            {editingName ? `Edit MCP server "${editingName}"` : "New MCP server"}
          </Text>
          <View style={{ flexDirection: "row", gap: 6 }}>
            {(["http", "stdio", "sse"] as const).map((t) => {
              const active = type === t;
              return (
                <Pressable
                  key={t}
                  onPress={() => setType(t)}
                  style={{
                    paddingHorizontal: 10,
                    paddingVertical: 5,
                    borderRadius: 6,
                    backgroundColor: active ? theme.colors.accent : theme.colors.surface1,
                  }}
                >
                  <Text
                    style={{
                      color: active ? theme.colors.accentForeground : theme.colors.foreground,
                      fontSize: 12,
                      fontWeight: active ? "600" : "400",
                    }}
                  >
                    {t.toUpperCase()}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder="Server name (e.g. notion, snowflake, github)"
            placeholderTextColor={theme.colors.foregroundMuted}
            style={inputStyle}
          />
          {type === "stdio" ? (
            <>
              <TextInput
                value={command}
                onChangeText={setCommand}
                placeholder="Command (e.g. npx, node, uvx)"
                placeholderTextColor={theme.colors.foregroundMuted}
                style={inputStyle}
              />
              <TextInput
                value={argsText}
                onChangeText={setArgsText}
                placeholder="Arguments (space-separated, e.g. -y @modelcontextprotocol/server-filesystem /tmp)"
                placeholderTextColor={theme.colors.foregroundMuted}
                style={inputStyle}
              />
            </>
          ) : (
            <>
              <TextInput
                value={url}
                onChangeText={setUrl}
                placeholder="URL (e.g. https://mcp.notion.com/mcp)"
                placeholderTextColor={theme.colors.foregroundMuted}
                style={inputStyle}
              />
              <TextInput
                value={authHeader}
                onChangeText={setAuthHeader}
                placeholder="Optional Authorization header (e.g. Bearer ${NOTION_TOKEN})"
                placeholderTextColor={theme.colors.foregroundMuted}
                style={inputStyle}
              />
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11.5 }}>
                Leave empty for OAuth (Notion, GitHub, Linear…) — click Sign in after saving.
              </Text>

              <Pressable
                accessibilityRole="button"
                onPress={() => setShowStaticOAuth((open) => !open)}
                style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingTop: 2 }}
              >
                <Icon
                  name={showStaticOAuth ? "ChevronDown" : "ChevronRight"}
                  size={13}
                  color={theme.colors.accent}
                />
                <Text style={{ color: theme.colors.accent, fontSize: 12, fontWeight: "600" }}>
                  Static OAuth client (optional — for Snowflake, Entra ID, etc.)
                </Text>
              </Pressable>

              {showStaticOAuth ? (
                <View
                  style={{
                    borderRadius: 8,
                    borderWidth: StyleSheet.hairlineWidth,
                    borderColor: theme.colors.border,
                    backgroundColor: theme.colors.surface1,
                    padding: 10,
                    gap: 8,
                  }}
                >
                  <TextInput
                    value={oauthClientId}
                    onChangeText={setOAuthClientId}
                    placeholder="OAuth Client ID (supports ${ENV_VAR})"
                    placeholderTextColor={theme.colors.foregroundMuted}
                    style={inputStyle}
                  />
                  <TextInput
                    value={oauthClientSecret}
                    onChangeText={setOAuthClientSecret}
                    placeholder="OAuth Client Secret (optional, supports ${ENV_VAR})"
                    placeholderTextColor={theme.colors.foregroundMuted}
                    style={inputStyle}
                  />
                  <View style={{ flexDirection: "row", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                    <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11.5 }}>Callback host:</Text>
                    {(["127.0.0.1", "localhost"] as const).map((host) => {
                      const active = oauthCallbackHost === host;
                      return (
                        <Pressable
                          key={host}
                          onPress={() => setOAuthCallbackHost(host)}
                          style={{
                            paddingHorizontal: 8,
                            paddingVertical: 4,
                            borderRadius: 6,
                            backgroundColor: active ? theme.colors.accent : theme.colors.surface2,
                          }}
                        >
                          <Text
                            style={{
                              color: active ? theme.colors.accentForeground : theme.colors.foreground,
                              fontSize: 11.5,
                              fontFamily: "monospace",
                            }}
                          >
                            {host}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                  <View style={{ flexDirection: "row", gap: 8 }}>
                    <TextInput
                      value={oauthCallbackPort}
                      onChangeText={setOAuthCallbackPort}
                      placeholder="Port (19876)"
                      placeholderTextColor={theme.colors.foregroundMuted}
                      style={[inputStyle, { flex: 1 }]}
                    />
                    <TextInput
                      value={oauthCallbackPath}
                      onChangeText={setOAuthCallbackPath}
                      placeholder="/oauth/callback"
                      placeholderTextColor={theme.colors.foregroundMuted}
                      style={[inputStyle, { flex: 2 }]}
                    />
                  </View>
                  <TextInput
                    value={oauthScope}
                    onChangeText={setOAuthScope}
                    placeholder="Optional OAuth scope (space-separated)"
                    placeholderTextColor={theme.colors.foregroundMuted}
                    style={inputStyle}
                  />
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                      paddingHorizontal: 8,
                      paddingVertical: 6,
                      borderRadius: 6,
                      backgroundColor: theme.colors.surface2,
                    }}
                  >
                    <Text
                      selectable
                      numberOfLines={1}
                      style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontFamily: "monospace", flex: 1 }}
                    >
                      Redirect URI: {computedRedirectUri}
                    </Text>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => {
                        void copyText(computedRedirectUri).then(
                          () => toast.show("Copied Redirect URI", { variant: "success" }),
                          () => toast.error("Could not copy"),
                        );
                      }}
                      style={{ flexDirection: "row", alignItems: "center", gap: 4 }}
                    >
                      <Icon name="Copy" size={11} color={theme.colors.accent} />
                      <Text style={{ color: theme.colors.accent, fontSize: 11, fontWeight: "600" }}>Copy</Text>
                    </Pressable>
                  </View>
                </View>
              ) : null}
            </>
          )}
          <Pressable
            accessibilityRole="button"
            onPress={saveServer}
            style={{
              alignSelf: "flex-start",
              paddingHorizontal: 14,
              paddingVertical: 7,
              borderRadius: 8,
              backgroundColor: theme.colors.accent,
            }}
          >
            <Text style={{ color: theme.colors.accentForeground, fontSize: 12.5, fontWeight: "600" }}>
              {editingName ? "Update server" : "Save server"}
            </Text>
          </Pressable>
        </View>
      ) : null}

      {/* Built-in genui server */}
      <View
        style={{
          borderRadius: 10,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: theme.colors.border,
          backgroundColor: theme.colors.surface2,
          padding: 12,
          gap: 6,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap", flex: 1 }}>
            <Icon name="Sparkles" size={14} color={theme.colors.accent} />
            <Text style={{ color: theme.colors.foreground, fontSize: 13.5, fontWeight: "600" }}>
              genui (built-in)
            </Text>
            {inspections.genui?.status === "ok" ? (
              <Pressable
                onPress={() => setExpandedTools((cur) => ({ ...cur, genui: !cur.genui }))}
                style={{ flexDirection: "row", alignItems: "center", gap: 3 }}
              >
                <Text
                  style={{
                    color: tokenToneColor(inspections.genui.totalTokens, theme),
                    fontSize: 11,
                    fontFamily: "monospace",
                    fontWeight: "600",
                  }}
                >
                  · {inspections.genui.toolCount} tools · {formatTokens(inspections.genui.totalTokens)}
                </Text>
              </Pressable>
            ) : null}
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Pressable
              accessibilityRole="button"
              disabled={inspections.genui?.status === "loading"}
              onPress={() => void inspectOneServer("genui")}
              hitSlop={4}
              style={{
                paddingHorizontal: 8,
                paddingVertical: 3,
                borderRadius: 6,
                backgroundColor: theme.colors.surface1,
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: theme.colors.border,
                opacity: inspections.genui?.status === "loading" ? 0.5 : 1,
              }}
            >
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "500" }}>
                {inspections.genui?.status === "loading" ? "…" : "Inspect"}
              </Text>
            </Pressable>
            <Text
              style={{
                color:
                  values.autoInstructions && values.instructionMode === "mcp"
                    ? theme.colors.statusSuccess
                    : theme.colors.foregroundMuted,
                fontSize: 11.5,
                fontWeight: "600",
              }}
            >
              {values.autoInstructions && values.instructionMode === "mcp" ? "Active · stdio" : "Disabled"}
            </Text>
          </View>
        </View>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
          genui_guide · genui_list_components · genui_examples · genui_check_ui · web_search · web_fetch · skills_search · skills_read
        </Text>
        {inspections.genui?.status === "ok" && expandedTools.genui ? (
          <View style={{ gap: 3, paddingTop: 4, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.colors.border }}>
            {inspections.genui.tools.map((tool) => (
              <View key={tool.name} style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                <Text numberOfLines={1} style={{ color: theme.colors.foreground, fontSize: 11, fontFamily: "monospace", flex: 1 }}>
                  {tool.name}
                </Text>
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontFamily: "monospace" }}>
                  {formatTokens(tool.tokens)}
                </Text>
              </View>
            ))}
          </View>
        ) : null}
      </View>

      {/* Custom servers */}
      {entries.length > 0 ? (
        <View
          style={{
            borderRadius: 10,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: theme.colors.border,
            backgroundColor: theme.colors.surface2,
            overflow: "hidden",
          }}
        >
          {entries.map(([serverName, server], idx) => {
            const enabled = !disabledSet.has(serverName);
            const isRemote = server.type === "http" || server.type === "sse";
            const target =
              server.type === "stdio" ? [server.command, ...(server.args ?? [])].join(" ") : server.url;
            const hasExplicitAuth =
              isRemote && Object.keys(server.headers ?? {}).some((k) => k.toLowerCase() === "authorization");
            const oauth = isRemote ? oauthStatuses[server.url] : undefined;
            const oauthState = oauth?.status ?? "none";
            const isStarting = isRemote && startingUrl === server.url;
            const pendingUrl = isRemote ? pendingLinks[server.url] : undefined;
            const hasStaticOAuth = isRemote && Boolean(savedOAuthConfigs[serverName]?.clientId);
            const inspection = inspections[serverName];
            const toolsOpen = Boolean(expandedTools[serverName]);

            return (
              <View
                key={serverName}
                style={{
                  paddingHorizontal: 12,
                  paddingVertical: 10,
                  gap: 6,
                  borderTopWidth: idx === 0 ? 0 : StyleSheet.hairlineWidth,
                  borderTopColor: theme.colors.border,
                }}
              >
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                  }}
                >
                  <View style={{ flex: 1, gap: 2 }}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                      <Text style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "600" }}>
                        {serverName}
                      </Text>
                      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontFamily: "monospace" }}>
                        {server.type}
                      </Text>
                      {isRemote && !hasExplicitAuth && oauthState === "connected" ? (
                        <Text style={{ color: theme.colors.statusSuccess, fontSize: 11, fontWeight: "600" }}>
                          · OAuth ✓
                        </Text>
                      ) : null}
                      {isRemote && !hasExplicitAuth && oauthState === "pending" ? (
                        <Text style={{ color: theme.colors.accent, fontSize: 11, fontWeight: "600" }}>
                          · Signing in…
                        </Text>
                      ) : null}
                      {isRemote && !hasExplicitAuth && oauthState === "expired" ? (
                        <Text style={{ color: theme.colors.statusDanger, fontSize: 11, fontWeight: "600" }}>
                          · OAuth expired
                        </Text>
                      ) : null}
                      {isRemote && !hasExplicitAuth && oauthState === "public" ? (
                        <Text style={{ color: theme.colors.statusSuccess, fontSize: 11, fontWeight: "600" }}>
                          · Public
                        </Text>
                      ) : null}
                      {hasExplicitAuth ? (
                        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
                          · Header auth
                        </Text>
                      ) : null}
                      {hasStaticOAuth ? (
                        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
                          · Static OAuth
                        </Text>
                      ) : null}
                      {inspection?.status === "ok" ? (
                        <Pressable
                          onPress={() => setExpandedTools((cur) => ({ ...cur, [serverName]: !cur[serverName] }))}
                        >
                          <Text
                            style={{
                              color: tokenToneColor(inspection.totalTokens, theme),
                              fontSize: 11,
                              fontFamily: "monospace",
                              fontWeight: "600",
                            }}
                          >
                            · {inspection.toolCount} tools · {formatTokens(inspection.totalTokens)}
                          </Text>
                        </Pressable>
                      ) : null}
                    </View>
                    <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: 11.5, fontFamily: "monospace" }}>
                      {target}
                    </Text>
                  </View>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                    {isRemote && !hasExplicitAuth && oauthState !== "public" ? (
                      oauthState === "connected" ? (
                        <Pressable
                          accessibilityRole="button"
                          onPress={() => void handleSignOut(serverName, server.url)}
                          style={{
                            paddingHorizontal: 9,
                            paddingVertical: 4,
                            borderRadius: 6,
                            backgroundColor: theme.colors.surface1,
                            borderWidth: StyleSheet.hairlineWidth,
                            borderColor: theme.colors.border,
                          }}
                        >
                          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11.5, fontWeight: "500" }}>
                            Sign out
                          </Text>
                        </Pressable>
                      ) : (
                        <Pressable
                          accessibilityRole="button"
                          disabled={isStarting}
                          onPress={() => void handleSignIn(serverName, server.url)}
                          style={{
                            paddingHorizontal: 9,
                            paddingVertical: 4,
                            borderRadius: 6,
                            backgroundColor: theme.colors.surface1,
                            borderWidth: StyleSheet.hairlineWidth,
                            borderColor: theme.colors.accent,
                            opacity: isStarting ? 0.5 : 1,
                          }}
                        >
                          <Text style={{ color: theme.colors.accent, fontSize: 11.5, fontWeight: "600" }}>
                            {isStarting
                              ? "Opening…"
                              : oauthState === "expired"
                                ? "Reconnect"
                                : oauthState === "pending"
                                  ? "Retry"
                                  : "Sign in"}
                          </Text>
                        </Pressable>
                      )
                    ) : null}
                    <Pressable
                      accessibilityRole="button"
                      disabled={inspection?.status === "loading"}
                      onPress={() => void inspectOneServer(serverName)}
                      style={{
                        paddingHorizontal: 8,
                        paddingVertical: 4,
                        borderRadius: 6,
                        backgroundColor: theme.colors.surface1,
                        borderWidth: StyleSheet.hairlineWidth,
                        borderColor: theme.colors.border,
                        opacity: inspection?.status === "loading" ? 0.5 : 1,
                      }}
                    >
                      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "500" }}>
                        {inspection?.status === "loading" ? "…" : "Inspect"}
                      </Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Edit ${serverName}`}
                      onPress={() => openEditForm(serverName)}
                      hitSlop={6}
                    >
                      <Icon name="Pencil" size={14} color={theme.colors.foregroundMuted} />
                    </Pressable>
                    <Pressable
                      accessibilityRole="switch"
                      onPress={() => toggleServer(serverName, !enabled)}
                      style={{
                        paddingHorizontal: 10,
                        paddingVertical: 4,
                        borderRadius: 999,
                        backgroundColor: enabled ? theme.colors.accent : theme.colors.surface1,
                        borderWidth: StyleSheet.hairlineWidth,
                        borderColor: enabled ? theme.colors.accent : theme.colors.border,
                      }}
                    >
                      <Text
                        style={{
                          color: enabled ? theme.colors.accentForeground : theme.colors.foregroundMuted,
                          fontSize: 11.5,
                          fontWeight: "600",
                        }}
                      >
                        {enabled ? "On" : "Off"}
                      </Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => deleteServer(serverName)}
                      hitSlop={6}
                    >
                      <Icon name="Trash2" size={14} color={theme.colors.foregroundMuted} />
                    </Pressable>
                  </View>
                </View>

                {pendingUrl ? (
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                    <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11.5, flex: 1 }}>
                      Complete authorization in your browser.
                    </Text>
                    <Pressable onPress={() => void openExternalUrl(pendingUrl).catch(() => undefined)}>
                      <Text style={{ color: theme.colors.accent, fontSize: 11.5, fontWeight: "600" }}>
                        Open link
                      </Text>
                    </Pressable>
                  </View>
                ) : null}

                {oauth?.lastError ? (
                  <Text style={{ color: theme.colors.statusDanger, fontSize: 11.5 }}>
                    OAuth error: {oauth.lastError}
                  </Text>
                ) : null}

                {inspection?.status === "error" ? (
                  <Text style={{ color: theme.colors.statusDanger, fontSize: 11.5 }}>
                    Inspect error: {inspection.error}
                  </Text>
                ) : null}

                {inspection?.status === "ok" && toolsOpen ? (
                  <View
                    style={{
                      gap: 3,
                      paddingTop: 4,
                      borderTopWidth: StyleSheet.hairlineWidth,
                      borderTopColor: theme.colors.border,
                    }}
                  >
                    {inspection.tools.length === 0 ? (
                      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
                        No tools reported by this server.
                      </Text>
                    ) : (
                      inspection.tools.map((tool) => (
                        <View key={tool.name} style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                          <Text
                            numberOfLines={1}
                            style={{ color: theme.colors.foreground, fontSize: 11, fontFamily: "monospace", flex: 1 }}
                          >
                            {tool.name}
                          </Text>
                          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontFamily: "monospace" }}>
                            {formatTokens(tool.tokens)}
                          </Text>
                        </View>
                      ))
                    )}
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>
      ) : (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12.5 }}>
          No custom MCP servers yet. Click "Add server" above or paste JSON below.
        </Text>
      )}

      {/* Collapsible raw JSON editor */}
      <View style={{ gap: 8 }}>
        <Pressable
          accessibilityRole="button"
          onPress={() => setShowJson((v) => !v)}
          style={{ flexDirection: "row", alignItems: "center", gap: 6 }}
        >
          <Icon name={showJson ? "ChevronDown" : "ChevronRight"} size={13} color={theme.colors.foregroundMuted} />
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "500" }}>
            Edit raw mcpServers JSON (supports ${"{ENV_VAR}"} placeholders)
          </Text>
        </Pressable>
        {showJson ? (
          <View style={{ gap: 8 }}>
            <TextInput
              multiline
              numberOfLines={10}
              value={rawDraft}
              onChangeText={setJsonDraft}
              placeholder='{\n  "mcpServers": {\n    "notion": { "url": "https://mcp.notion.com/mcp" }\n  }\n}'
              placeholderTextColor={theme.colors.foregroundMuted}
              style={{
                minHeight: 160,
                borderRadius: 8,
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: draftParsed.ok ? theme.colors.border : theme.colors.statusDanger,
                backgroundColor: theme.colors.surface2,
                color: theme.colors.foreground,
                fontFamily: "monospace",
                fontSize: 12,
                padding: 10,
                textAlignVertical: "top",
              }}
            />
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <Text
                style={{
                  color: draftParsed.ok ? theme.colors.statusSuccess : theme.colors.statusDanger,
                  fontSize: 11.5,
                  flex: 1,
                }}
              >
                {draftParsed.ok
                  ? `✓ Valid JSON (${Object.keys(draftParsed.servers).length} server${Object.keys(draftParsed.servers).length === 1 ? "" : "s"})`
                  : draftParsed.error}
              </Text>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <Pressable
                  disabled={!draftParsed.ok || rawDraft.trim() === ""}
                  onPress={() => {
                    try {
                      const formatted = JSON.stringify(JSON.parse(rawDraft), null, 2);
                      setJsonDraft(formatted);
                    } catch {
                      // Ignore invalid JSON
                    }
                  }}
                  style={{
                    paddingHorizontal: 10,
                    paddingVertical: 6,
                    borderRadius: 7,
                    backgroundColor: theme.colors.surface1,
                    borderWidth: StyleSheet.hairlineWidth,
                    borderColor: theme.colors.border,
                    opacity: !draftParsed.ok || rawDraft.trim() === "" ? 0.45 : 1,
                  }}
                >
                  <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "500" }}>
                    Format
                  </Text>
                </Pressable>
                <Pressable
                  disabled={jsonDraft === null || jsonDraft === savedJson || !draftParsed.ok}
                  onPress={() => {
                    if (jsonDraft !== null && draftParsed.ok) {
                      let formatted = jsonDraft.trim();
                      if (formatted !== "") {
                        try {
                          formatted = JSON.stringify(JSON.parse(formatted), null, 2);
                        } catch {
                          // Keep raw valid draft if needed
                        }
                      }
                      void save({ ...values, customMcpServersJson: formatted }, revision).then(() => {
                        setJsonDraft(null);
                        toast.show("Formatted & saved MCP servers JSON", { variant: "success" });
                      });
                    }
                  }}
                  style={{
                    paddingHorizontal: 12,
                    paddingVertical: 6,
                    borderRadius: 7,
                    backgroundColor: theme.colors.accent,
                    opacity: jsonDraft === null || jsonDraft === savedJson || !draftParsed.ok ? 0.45 : 1,
                  }}
                >
                  <Text style={{ color: theme.colors.accentForeground, fontSize: 12, fontWeight: "600" }}>
                    Save JSON
                  </Text>
                </Pressable>
              </View>
            </View>
          </View>
        ) : null}
      </View>

      {pendingInspectConfirm ? (
        <Modal
          title="Confirm package runner download"
          open={true}
          onOpenChange={(open) => {
            if (!open) setPendingInspectConfirm(null);
          }}
        >
          <Modal.Content>
            <View style={{ gap: 12 }}>
              <Text style={{ color: theme.colors.foreground, fontSize: 13, lineHeight: 19 }}>
                {pendingInspectConfirm.warnings.length === 1
                  ? "Inspecting this MCP server starts a package runner on the daemon host that can download and execute a package if it is not already cached. Declining leaves it uninstalled."
                  : "Inspecting all enabled MCP servers will start package runners on the daemon host that can download and execute packages if they are not already cached. Declining leaves them uninstalled."}
              </Text>

              <View style={{ gap: 8 }}>
                {pendingInspectConfirm.warnings.map((w) => (
                  <View
                    key={w.serverName}
                    style={{
                      padding: 10,
                      borderRadius: 8,
                      backgroundColor: theme.colors.surface2,
                      borderWidth: StyleSheet.hairlineWidth,
                      borderColor: theme.colors.border,
                      gap: 4,
                    }}
                  >
                    <Text style={{ color: theme.colors.foreground, fontSize: 12.5, fontWeight: "600" }}>
                      {w.serverName} ({w.runner})
                    </Text>
                    <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
                      Package: <Text style={{ color: theme.colors.foreground }}>{w.packageSpec}</Text>
                    </Text>
                    <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
                      Source: <Text style={{ color: theme.colors.foreground }}>{w.registry}</Text>
                    </Text>
                    <Text
                      selectable
                      style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontFamily: "monospace" }}
                    >
                      {w.commandLine}
                    </Text>
                  </View>
                ))}
              </View>

              <View style={{ flexDirection: "row", justifyContent: "flex-end", flexWrap: "wrap", gap: 8 }}>
                <Pressable
                  onPress={() => setPendingInspectConfirm(null)}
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
                {pendingInspectConfirm.isAll &&
                pendingInspectConfirm.targets.length > pendingInspectConfirm.warnings.length ? (
                  <Pressable
                    onPress={() => {
                      const warnedNames = new Set(pendingInspectConfirm.warnings.map((w) => w.serverName));
                      const safeTargets = pendingInspectConfirm.targets.filter((t) => !warnedNames.has(t));
                      setPendingInspectConfirm(null);
                      void runInspectTargets(safeTargets, true);
                    }}
                    style={{
                      paddingHorizontal: 12,
                      paddingVertical: 7,
                      borderRadius: 7,
                      backgroundColor: theme.colors.surface2,
                      borderWidth: StyleSheet.hairlineWidth,
                      borderColor: theme.colors.border,
                    }}
                  >
                    <Text style={{ color: theme.colors.foreground, fontSize: 12.5, fontWeight: "500" }}>
                      Skip package runners
                    </Text>
                  </Pressable>
                ) : null}
                <Pressable
                  onPress={() => {
                    const { targets, isAll } = pendingInspectConfirm;
                    setPendingInspectConfirm(null);
                    void runInspectTargets(targets, isAll);
                  }}
                  style={{
                    paddingHorizontal: 12,
                    paddingVertical: 7,
                    borderRadius: 7,
                    backgroundColor: theme.colors.accent,
                  }}
                >
                  <Text style={{ color: theme.colors.accentForeground, fontSize: 12.5, fontWeight: "600" }}>
                    Confirm & run
                  </Text>
                </Pressable>
              </View>
            </View>
          </Modal.Content>
        </Modal>
      ) : null}
    </ScrollView>
  );
}
