import { Icon } from "@getpaseo/plugin/client/react-native";
import React, { useContext, useState } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { finiteNumber, list, nodes, optionalText, text, type Props } from "../../shared/logic/values";
import { RenderNode, RenderNodes } from "../node-renderer";
import { CardDepthContext, propsKey, usePersistedState, useUiRuntime } from "../runtime";

export function Card({ props }: { props: Props }) {
  const { theme, compact } = useUiRuntime();
  const depth = useContext(CardDepthContext);
  const title = optionalText(props.title);
  const children = nodes(props.children);

  return (
    <CardDepthContext.Provider value={depth + 1}>
      <View
        style={{
          borderRadius: 12,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: theme.colors.border,
          backgroundColor: depth === 0 ? theme.colors.surface1 : theme.colors.surface2,
          padding: compact ? 12 : 16,
          gap: compact ? 10 : 12,
        }}
      >
        {title !== null && title.trim() !== "" ? (
          <Text
            selectable
            style={{
              color: theme.colors.foreground,
              fontSize: depth === 0 ? 15 : 13.5,
              fontWeight: "600",
            }}
          >
            {title}
          </Text>
        ) : null}
        <View style={{ gap: compact ? 8 : 10 }}>
          <RenderNodes nodes={children} />
        </View>
      </View>
    </CardDepthContext.Provider>
  );
}

export function Row({ props }: { props: Props }) {
  const { compact } = useUiRuntime();
  const children = nodes(props.children);
  return (
    <View
      style={{
        flexDirection: compact ? "column" : "row",
        flexWrap: "wrap",
        gap: compact ? 8 : 12,
        alignItems: "stretch",
      }}
    >
      {children.map((child, idx) => (
        <View key={`${child.key}:${idx}`} style={compact ? { width: "100%", minWidth: 0 } : { flex: 1, minWidth: 160 }}>
          <RenderNode node={child} />
        </View>
      ))}
    </View>
  );
}

export function Stack({ props }: { props: Props }) {
  const { compact } = useUiRuntime();
  const children = nodes(props.children);
  return (
    <View style={{ gap: compact ? 8 : 10 }}>
      <RenderNodes nodes={children} />
    </View>
  );
}

export function Grid({ props }: { props: Props }) {
  const { compact } = useUiRuntime();
  const children = nodes(props.children);
  const requestedCols = finiteNumber(props.columns);
  const cols = compact ? 1 : Math.max(1, Math.min(4, requestedCols ? Math.round(requestedCols) : 2));
  const rows: typeof children[] = [];
  for (let i = 0; i < children.length; i += cols) {
    rows.push(children.slice(i, i + cols));
  }
  return (
    <View style={{ gap: compact ? 8 : 10 }}>
      {rows.map((row, rIdx) => (
        <View
          key={rIdx}
          style={{
            flexDirection: compact ? "column" : "row",
            flexWrap: compact ? "nowrap" : "wrap",
            gap: compact ? 8 : 10,
          }}
        >
          {row.map((child, cIdx) => (
            <View
              key={`${child.key}:${cIdx}`}
              style={compact ? { width: "100%", minWidth: 0 } : { flex: 1, minWidth: cols >= 3 ? 160 : 200 }}
            >
              <RenderNode node={child} />
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}

export function Tabs({ props }: { props: Props }) {
  const { theme } = useUiRuntime();
  const labels = list(props.labels).map((item) => text(item));
  const children = nodes(props.children);
  const [selected, setSelected] = usePersistedState<number>(
    `tabs:${propsKey(labels)}`,
    0,
    (v) => (typeof v === "number" && v >= 0 && v < labels.length ? v : null),
  );
  const activeIdx = Math.min(Math.max(0, selected), Math.max(0, labels.length - 1));
  const activeChild = children[activeIdx];

  const webCursor = Platform.OS === "web" ? ({ cursor: "pointer" } as Record<string, unknown>) : null;

  return (
    <View style={{ gap: 10 }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ flexGrow: 1 }}>
        <View
          style={{
            flexDirection: "row",
            flexGrow: 1,
            gap: 6,
            padding: 4,
            borderRadius: 10,
            backgroundColor: theme.colors.surface1,
            borderWidth: 1,
            borderColor: theme.colors.border,
          }}
        >
          {labels.map((label, index) => {
            const active = index === activeIdx;
            return (
              <Pressable
                key={`${label}:${index}`}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => setSelected(index)}
                style={(state) => {
                  const hovered = Boolean((state as { hovered?: boolean }).hovered);
                  const pressed = state.pressed;
                  return [
                    {
                      paddingHorizontal: 12,
                      paddingVertical: 6,
                      borderRadius: 7,
                      borderWidth: 1,
                      borderColor: active
                        ? theme.colors.accent
                        : hovered
                          ? `${theme.colors.accent}88`
                          : theme.colors.border,
                      backgroundColor: active
                        ? `${theme.colors.accent}22`
                        : hovered
                          ? theme.colors.surface2
                          : theme.colors.surface0,
                      opacity: pressed ? 0.82 : 1,
                      alignItems: "center",
                      justifyContent: "center",
                    },
                    webCursor as never,
                  ];
                }}
              >
                <Text
                  style={{
                    color: active ? theme.colors.foreground : theme.colors.foregroundMuted,
                    fontSize: 12.5,
                    fontWeight: active ? "600" : "500",
                  }}
                >
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </ScrollView>
      {activeChild ? <RenderNode node={activeChild} /> : null}
    </View>
  );
}

export function Details({ props }: { props: Props }) {
  const { theme } = useUiRuntime();
  const title = text(props.title);
  const children = nodes(props.children);
  const initialOpen = props.open === true;
  const [open, setOpen] = useState(initialOpen);
  const webCursor = Platform.OS === "web" ? ({ cursor: "pointer" } as Record<string, unknown>) : null;

  return (
    <View
      style={{
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface2,
        overflow: "hidden",
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((prev) => !prev)}
        style={(state) => {
          const hovered = Boolean((state as { hovered?: boolean }).hovered);
          return [
            {
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              paddingHorizontal: 12,
              paddingVertical: 9,
              gap: 8,
              backgroundColor: hovered ? theme.colors.surface1 : "transparent",
              opacity: state.pressed ? 0.82 : 1,
            },
            webCursor as never,
          ];
        }}
      >
        <Text style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "600", flex: 1 }}>
          {title}
        </Text>
        <View
          style={{
            width: 22,
            height: 22,
            borderRadius: 6,
            backgroundColor: theme.colors.surface1,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: theme.colors.border,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icon
            name={open ? "ChevronDown" : "ChevronRight"}
            size={14}
            color={theme.colors.foreground}
          />
        </View>
      </Pressable>
      {open ? (
        <View
          style={{
            borderTopWidth: StyleSheet.hairlineWidth,
            borderTopColor: theme.colors.border,
            padding: 12,
            gap: 8,
          }}
        >
          <RenderNodes nodes={children} />
        </View>
      ) : null}
    </View>
  );
}

export function Divider() {
  const { theme } = useUiRuntime();
  return (
    <View
      style={{
        height: StyleSheet.hairlineWidth,
        backgroundColor: theme.colors.border,
        marginVertical: 4,
      }}
    />
  );
}

export function Carousel({ props }: { props: Props }) {
  const { compact } = useUiRuntime();
  const children = nodes(props.children);
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={!compact}>
      <View style={{ flexDirection: "row", gap: 12, paddingVertical: 2 }}>
        {children.map((child, idx) => (
          <View key={`${child.key}:${idx}`} style={{ width: compact ? 260 : 320 }}>
            <RenderNode node={child} />
          </View>
        ))}
      </View>
    </ScrollView>
  );
}
