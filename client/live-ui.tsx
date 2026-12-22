import type { PluginTheme } from "@getpaseo/plugin";
import { openExternalUrl, usePaseo, type PluginTimelineItemProps } from "@getpaseo/plugin/client";
import { Icon, copyText, useRevealedText, useToast } from "@getpaseo/plugin/client/react-native";
import { Markdown } from "@getpaseo/plugin/client/ui";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import {
  collectLoads,
  compileStreaming,
  dataKey,
  evaluate,
  initialState,
  type LoadedData,
  type Program,
} from "../shared/core";
import type { Action, Diagnostic, UiNode, Value } from "../shared/core/types";
import { exportNodesToMarkdown, extractCsvFromNodes } from "../shared/logic/export-block";
import type { GenUiBlockData, GenUiTextData } from "../shared/rpc";
import { containsLatexMath } from "../shared/segment";
import { useAudioLoader, useImageLoader, useLoadedData, useTextLoader, type FileScope } from "./loaders";
import { MarkdownText } from "./markdown";
import { RenderNodes } from "./render";
import { UiRuntimeContext, type UiRuntime } from "./runtime";
import {
  canRenderWebIframe,
  createSandboxedIframeController,
  openWorkspaceFile,
  readStorage,
  themeVarsKey,
  writeStorage,
  type SandboxedIframeController,
} from "./web";

function readStoredValues(storageKey: string): Record<string, Value> {
  const raw = readStorage(storageKey);
  if (raw === null) return {};
  try {
    const saved: unknown = JSON.parse(raw);
    if (typeof saved !== "object" || saved === null || Array.isArray(saved)) return {};
    return Object.fromEntries(Object.entries(saved as Record<string, Value>));
  } catch {
    return {};
  }
}

export function LiveUi({
  program,
  compileDiagnostics,
  source,
  stateKey,
  data,
  send,
  openFile,
  loadImage,
  readText,
  loadAudio,
  playAudio,
  superseded = false,
  agentId,
  blockKey,
  theme,
  compact,
  platform,
  footerLabel,
}: {
  program: Program;
  compileDiagnostics: readonly Diagnostic[];
  source: string;
  stateKey: string;
  data?: ReadonlyMap<string, LoadedData>;
  send(text: string): Promise<void>;
  openFile: UiRuntime["openFile"];
  loadImage: UiRuntime["loadImage"];
  readText: UiRuntime["readText"];
  loadAudio: UiRuntime["loadAudio"];
  playAudio: UiRuntime["playAudio"];
  superseded?: boolean;
  agentId: string | null;
  blockKey: string | null;
  theme: PluginTheme;
  compact: boolean;
  platform: "ios" | "android" | "web";
  footerLabel?: string;
}) {
  const toast = useToast();
  const initial = useMemo(() => initialState(program, data), [program, data]);
  const [changed, setChanged] = useState(() => readStoredValues(stateKey));
  const state = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(initial).map(([name, value]) => [
          name,
          Object.hasOwn(changed, name) ? changed[name]! : value,
        ]),
      ),
    [initial, changed],
  );

  useEffect(() => {
    if (Object.keys(changed).length === 0) return;
    writeStorage(stateKey, JSON.stringify(changed));
  }, [stateKey, changed]);

  const answerKey = `${stateKey}:answer`;
  const [answer, setAnswer] = useState<string | null>(() => readStorage(answerKey));

  const setValue = useCallback(
    (name: string, value: Value) => {
      if (Object.hasOwn(initial, name)) {
        setChanged((prev) => ({ ...prev, [name]: value }));
      }
    },
    [initial],
  );

  const runAction = useCallback(
    async (action: Action) => {
      switch (action.type) {
        case "set":
          setValue(action.name, action.value);
          return;
        case "send":
          await send(action.text);
          setAnswer(action.text);
          writeStorage(answerKey, action.text);
          return;
        case "openUrl": {
          const trimmedUrl = action.url.trim();
          if (/^(?:https?:\/\/|mailto:)/i.test(trimmedUrl)) {
            await openExternalUrl(trimmedUrl);
          }
          return;
        }
        case "copy":
          await copyText(action.text);
          toast.show("Copied", { variant: "success" });
          return;
      }
    },
    [answerKey, send, setValue, toast],
  );

  const runtime = useMemo<UiRuntime>(
    () => ({
      setValue,
      openFile,
      loadImage,
      readText,
      loadAudio,
      playAudio,
      answer,
      superseded,
      agentId,
      blockKey,
      theme,
      compact,
      platform,
      async run(actions) {
        try {
          for (const action of actions) await runAction(action);
        } catch (cause) {
          toast.error(cause instanceof Error ? cause.message : String(cause));
        }
      },
    }),
    [
      setValue,
      openFile,
      loadImage,
      readText,
      loadAudio,
      playAudio,
      answer,
      superseded,
      agentId,
      blockKey,
      theme,
      compact,
      platform,
      runAction,
      toast,
    ],
  );

  const { roots, diagnostics } = useMemo(
    () => evaluate(program, state, data),
    [program, state, data],
  );
  const allDiagnostics = useMemo(
    () => [...compileDiagnostics, ...diagnostics],
    [compileDiagnostics, diagnostics],
  );
  const files = useMemo(() => collectLoads(program), [program]);

  return (
    <UiRuntimeContext.Provider value={runtime}>
      <View style={{ gap: 6, marginVertical: 4 }}>
        <View style={{ gap: compact ? 8 : 10 }}>
          <RenderNodes nodes={roots} isolate />
        </View>
        <SourceFooter
          source={source}
          roots={roots}
          diagnostics={allDiagnostics}
          fileCount={files.length}
          theme={theme}
          label={footerLabel}
        />
      </View>
    </UiRuntimeContext.Provider>
  );
}

function formatDiagnosticLine(d: Diagnostic): string {
  return `${d.line}:${d.column} ${d.severity}: ${d.message}`;
}

function DiagnosticLine({ d, theme, fontSize = 11 }: { d: Diagnostic; theme: PluginTheme; fontSize?: number }) {
  const toast = useToast();
  const text = formatDiagnosticLine(d);
  return (
    <Pressable
      onPress={() => {
        void copyText(text).then(
          () => toast.show("Diagnostic copied", { variant: "success" }),
          () => toast.error("Could not copy"),
        );
      }}
    >
      <Text
        selectable
        style={{
          color:
            d.severity === "error"
              ? theme.colors.statusDanger
              : theme.colors.statusWarning,
          fontFamily: "monospace",
          fontSize,
        }}
      >
        {text}
      </Text>
    </Pressable>
  );
}

function formatDiagnosticsReport(source: string, diagnostics: readonly Diagnostic[]): string {
  const diagText = diagnostics
    .map(formatDiagnosticLine)
    .join("\n");
  return diagText ? `Diagnostics:\n${diagText}\n\n\`\`\`ui\n${source}\n\`\`\`` : `\`\`\`ui\n${source}\n\`\`\``;
}

function SourceFooter({
  source,
  roots,
  diagnostics,
  fileCount,
  theme,
  label,
}: {
  source: string;
  roots?: readonly UiNode[];
  diagnostics: readonly Diagnostic[];
  fileCount: number;
  theme: PluginTheme;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const toast = useToast();
  const csv = useMemo(() => (roots && roots.length > 0 ? extractCsvFromNodes(roots) : null), [roots]);

  const copyDebugReport = () => {
    void copyText(formatDiagnosticsReport(source, diagnostics)).then(
      () => toast.show("Copied diagnostics + source", { variant: "success" }),
      () => toast.error("Could not copy"),
    );
  };

  const copyMarkdown = () => {
    const md = (roots && roots.length > 0 ? exportNodesToMarkdown(roots) : "") || source;
    void copyText(md).then(
      () => toast.show("Copied Markdown", { variant: "success" }),
      () => toast.error("Could not copy"),
    );
  };

  const copyCsv = () => {
    if (!csv) return;
    void copyText(csv).then(
      () => toast.show("Copied CSV", { variant: "success" }),
      () => toast.error("Could not copy"),
    );
  };

  const errorCount = diagnostics.filter((d) => d.severity === "error").length;
  const warningCount = diagnostics.length - errorCount;
  const issuesLabel =
    errorCount > 0 && warningCount > 0
      ? `${errorCount} error${errorCount === 1 ? "" : "s"} · ${warningCount} warning${warningCount === 1 ? "" : "s"}`
      : errorCount > 0
        ? `${errorCount} error${errorCount === 1 ? "" : "s"}`
        : `${warningCount} warning${warningCount === 1 ? "" : "s"}`;
  const issuesColor =
    errorCount > 0 ? theme.colors.statusDanger : theme.colors.statusWarning;

  return (
    <View style={{ gap: 4 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        {label ? (
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontFamily: "monospace" }}>
            {label}
          </Text>
        ) : (
          <View />
        )}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          {diagnostics.length > 0 ? (
            <>
              <Pressable onPress={() => setOpen((o) => !o)} hitSlop={4}>
                <Text style={{ color: issuesColor, fontSize: 11, fontWeight: "600" }}>
                  {issuesLabel}
                </Text>
              </Pressable>
              <Pressable
                onPress={copyDebugReport}
                hitSlop={4}
                style={{ flexDirection: "row", alignItems: "center", gap: 3 }}
              >
                <Icon name="Copy" size={11} color={issuesColor} />
                <Text style={{ color: issuesColor, fontSize: 11 }}>Copy</Text>
              </Pressable>
            </>
          ) : null}
          {roots && roots.length > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Copy block as Markdown"
              onPress={copyMarkdown}
              hitSlop={4}
              style={{ flexDirection: "row", alignItems: "center", gap: 3, opacity: 0.75 }}
            >
              <Icon name="FileText" size={11} color={theme.colors.foregroundMuted} />
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>MD</Text>
            </Pressable>
          ) : null}
          {csv !== null ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Copy table or chart data as CSV"
              onPress={copyCsv}
              hitSlop={4}
              style={{ flexDirection: "row", alignItems: "center", gap: 3, opacity: 0.75 }}
            >
              <Icon name="Table" size={11} color={theme.colors.foregroundMuted} />
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>CSV</Text>
            </Pressable>
          ) : null}
          <Pressable
            onPress={() => setOpen((o) => !o)}
            style={{ flexDirection: "row", alignItems: "center", gap: 4 }}
          >
            <Icon name="Code" size={11} color={theme.colors.foregroundMuted} />
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
              {open ? "Hide source" : "Source"}
              {fileCount > 0 ? ` (${fileCount} file${fileCount === 1 ? "" : "s"})` : ""}
            </Text>
          </Pressable>
        </View>
      </View>
      {open ? (
        <View
          style={{
            borderRadius: 8,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: theme.colors.border,
            backgroundColor: theme.colors.surface2,
            padding: 10,
            gap: 8,
          }}
        >
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>Spec source</Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
              {diagnostics.length > 0 ? (
                <Pressable
                  onPress={copyDebugReport}
                  style={{ flexDirection: "row", alignItems: "center", gap: 4 }}
                >
                  <Icon name="Copy" size={11} color={issuesColor} />
                  <Text style={{ color: issuesColor, fontSize: 11 }}>Copy debug</Text>
                </Pressable>
              ) : null}
              <Pressable
                onPress={() => {
                  void copyText(source).then(
                    () => toast.show("Source copied", { variant: "success" }),
                    () => toast.error("Could not copy"),
                  );
                }}
                style={{ flexDirection: "row", alignItems: "center", gap: 4 }}
              >
                <Icon name="Copy" size={11} color={theme.colors.foregroundMuted} />
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>Copy source</Text>
              </Pressable>
            </View>
          </View>
          <Text
            selectable
            style={{ color: theme.colors.foreground, fontFamily: "monospace", fontSize: 11.5 }}
          >
            {source}
          </Text>
          {diagnostics.length > 0 ? (
            <View style={{ gap: 2 }}>
              {diagnostics.map((d, i) => (
                <DiagnosticLine key={i} d={d} theme={theme} />
              ))}
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

export function AppBlockView({
  html,
  complete,
  theme,
}: {
  html: string;
  complete: boolean;
  theme: PluginTheme;
}) {
  const [hostEl, setHostEl] = useState<unknown>(null);
  const controllerRef = useRef<SandboxedIframeController | null>(null);
  const [height, setHeight] = useState(360);
  const [error, setError] = useState<string | null>(null);
  const webSupported = canRenderWebIframe();
  const themeKey = themeVarsKey(theme);
  const latestRef = useRef({ html, theme });
  latestRef.current = { html, theme };

  useEffect(() => {
    if (!complete || !webSupported || !hostEl) return;
    const ctrl = createSandboxedIframeController(hostEl, {
      height: 360,
      minHeight: 80,
      onHeight: setHeight,
      onError: setError,
    });
    controllerRef.current = ctrl;
    ctrl.update(latestRef.current.html, latestRef.current.theme, 360);
    return () => {
      ctrl.destroy();
      controllerRef.current = null;
    };
  }, [complete, webSupported, hostEl]);

  useEffect(() => {
    if (!complete || !webSupported) return;
    setError(null);
    controllerRef.current?.update(html, theme);
  }, [complete, html, themeKey, webSupported]);

  if (!complete) {
    return (
      <View
        style={{
          borderRadius: 12,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: theme.colors.border,
          backgroundColor: theme.colors.surface1,
          padding: 16,
        }}
      >
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12.5 }}>Building app…</Text>
      </View>
    );
  }

  return (
    <View style={{ gap: 6, marginVertical: 4 }}>
      <View
        style={{
          borderRadius: 12,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: theme.colors.border,
          backgroundColor: theme.colors.surface1,
          padding: 12,
          gap: 6,
        }}
      >
        {webSupported ? (
          <View ref={setHostEl as never} style={{ width: "100%", height, minHeight: 80 }} />
        ) : (
          <View style={{ gap: 6 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
              Interactive HTML app (open on desktop or web to run):
            </Text>
            <Text
              selectable
              style={{ color: theme.colors.foreground, fontFamily: "monospace", fontSize: 11.5 }}
            >
              {html}
            </Text>
          </View>
        )}
        {error ? (
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <Text selectable style={{ color: theme.colors.statusDanger, fontSize: 11.5, flex: 1 }}>
              {error}
            </Text>
            <Pressable onPress={() => void copyText(error)} hitSlop={4}>
              <Icon name="Copy" size={12} color={theme.colors.statusDanger} />
            </Pressable>
          </View>
        ) : null}
      </View>
      <SourceFooter source={html} diagnostics={[]} fileCount={0} theme={theme} />
    </View>
  );
}

export function SpecBlockView({
  code,
  complete,
  stateKey,
  scope,
  send,
  openFile,
  playAudio,
  theme,
  compact,
  platform,
  footerLabel,
}: {
  code: string;
  complete: boolean;
  stateKey: string;
  scope: FileScope;
  send(text: string): Promise<void>;
  openFile: UiRuntime["openFile"];
  playAudio: UiRuntime["playAudio"];
  theme: PluginTheme;
  compact: boolean;
  platform: "ios" | "android" | "web";
  footerLabel?: string;
}) {
  const result = useMemo(() => compileStreaming(code), [code]);
  const lastGood = useRef(result.program === null ? null : result);
  if (result.program !== null) lastGood.current = result;
  const shown = lastGood.current;

  const data = useLoadedData(scope, shown?.program ?? null);
  const loadImage = useImageLoader(scope);
  const readText = useTextLoader(scope);
  const loadAudio = useAudioLoader(scope);

  if (!shown?.program || (complete && !result.complete && result.diagnostics.some((d) => d.severity === "error"))) {
    if (!complete) {
      return (
        <View
          style={{
            borderRadius: 12,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: theme.colors.border,
            backgroundColor: theme.colors.surface1,
            padding: 16,
          }}
        >
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12.5 }}>Building UI…</Text>
        </View>
      );
    }
    return (
      <View
        style={{
          borderRadius: 10,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: theme.colors.statusDanger,
          backgroundColor: theme.colors.surface1,
          padding: 12,
          gap: 6,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <Text style={{ color: theme.colors.statusDanger, fontSize: 12.5, fontWeight: "600" }}>
            This UI couldn&apos;t be rendered
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => void copyText(formatDiagnosticsReport(code, result.diagnostics))}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 4,
              paddingHorizontal: 8,
              paddingVertical: 3,
              borderRadius: 6,
              backgroundColor: theme.colors.surface2,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: theme.colors.border,
            }}
          >
            <Icon name="Copy" size={11} color={theme.colors.foreground} />
            <Text style={{ color: theme.colors.foreground, fontSize: 11, fontWeight: "600" }}>
              Copy error + source
            </Text>
          </Pressable>
        </View>
        {result.diagnostics.map((d, idx) => (
          <DiagnosticLine key={idx} d={d} theme={theme} fontSize={11.5} />
        ))}
        <SourceFooter source={code} diagnostics={result.diagnostics} fileCount={0} theme={theme} />
      </View>
    );
  }

  const agentId = scope === "gallery" ? null : scope.agentId;
  return (
    <LiveUi
      program={shown.program}
      compileDiagnostics={complete || result.complete ? result.diagnostics : []}
      source={code}
      stateKey={stateKey}
      data={data}
      send={send}
      openFile={openFile}
      loadImage={loadImage}
      readText={readText}
      loadAudio={loadAudio}
      playAudio={playAudio}
      agentId={agentId}
      blockKey={scope === "gallery" ? null : stateKey}
      theme={theme}
      compact={compact}
      platform={platform}
      footerLabel={footerLabel}
    />
  );
}

export function TimelineBlockItem({
  agentId,
  item,
  timestamp,
  theme,
  layout,
  playAudio,
}: PluginTimelineItemProps<GenUiBlockData> & {
  playAudio: UiRuntime["playAudio"];
}) {
  const paseo = usePaseo();
  const { language, code, complete, fenceIndex, messageId } = item.data;
  const stateKey = `paseo.genui:${agentId}:${messageId ?? timestamp.getTime()}:${fenceIndex}`;

  const send = useCallback(
    async (text: string) => {
      await paseo.agents.ref(agentId).send(text);
    },
    [paseo, agentId],
  );

  if (language === "app") {
    return <AppBlockView html={code} complete={complete} theme={theme} />;
  }

  return (
    <SpecBlockView
      code={code}
      complete={complete}
      stateKey={stateKey}
      scope={{ agentId }}
      send={send}
      openFile={layout.platform === "web" ? openWorkspaceFile : null}
      playAudio={playAudio}
      theme={theme}
      compact={layout.compact}
      platform={layout.platform}
    />
  );
}

export function TimelineTextItem({
  item,
  theme,
  layout,
}: PluginTimelineItemProps<GenUiTextData>) {
  const revealed = useRevealedText(item.data.text, item.data.phase ?? "complete");
  // When prose contains LaTeX ($...$ / $$...$$), render with Gen-UI's MarkdownText (which supports MathML/Unicode math).
  // Otherwise use Paseo's own Markdown renderer for host links, selection/copy, and plugin styles.
  return (
    <View testID="assistant-message">
      {containsLatexMath(revealed) ? (
        <MarkdownText text={revealed} theme={theme} compact={layout.compact} />
      ) : (
        <Markdown>{revealed}</Markdown>
      )}
    </View>
  );
}
