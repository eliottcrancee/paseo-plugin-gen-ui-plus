import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import type { EnvironmentDetailResult } from "./core/environments";
import {
  MAX_PATH_FILTERS,
  MAX_THREAD_IDS,
  type ChangesResult,
  type CommitsResult,
  type EnvironmentsResult,
  type PatchesResult,
  type PullRequestResult,
  type ThreadsResult,
} from "./core/project";
import type { Value } from "./core/types";

export const MAX_TILE_ZOOM = 19;

export const foundImageSchema = z.object({
  url: z.string(),
  width: z.number(),
  height: z.number(),
  title: z.string(),
  creator: z.string(),
  license: z.string(),
  licenseUrl: z.string().nullable(),
  sourceUrl: z.string(),
});

export type FoundImage = z.infer<typeof foundImageSchema>;

export const locatedSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

export type Located = z.infer<typeof locatedSchema>;

const filePath = z.string().min(1).max(1024);
const agentIdSchema = z.string().min(1).max(128);
const blockKeySchema = z.string().min(1).max(512).nullable();

const loadedDataSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), value: z.custom<Value>() }),
  z.object({ ok: z.literal(false), error: z.string() }),
]);

const loadedImageSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), dataUrl: z.string() }),
  z.object({ ok: z.literal(false), error: z.string(), off: z.boolean().optional() }),
]);

const webFailureSchema = z.object({
  ok: z.literal(false),
  error: z.string(),
  off: z.boolean().optional(),
});

const webImageSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), dataUrl: z.string() }),
  webFailureSchema,
]);

export const loadDataRpc = defineRpc({
  name: "genui.load_data",
  input: z.object({ agentId: agentIdSchema, path: filePath, raw: z.boolean().optional() }),
  output: loadedDataSchema,
});

export const loadImageRpc = defineRpc({
  name: "genui.load_image",
  input: z.object({ agentId: agentIdSchema, path: filePath }),
  output: loadedImageSchema,
});

export const loadAudioRpc = defineRpc({
  name: "genui.load_audio",
  input: z.object({ agentId: agentIdSchema, path: filePath }),
  output: loadedImageSchema,
});

export const renderMarkdownRpc = defineRpc({
  name: "genui.render_markdown",
  input: z.object({ agentId: agentIdSchema, text: z.string() }),
  output: z.object({ markdown: z.string() }),
});

export const checkUiRpc = defineRpc({
  name: "genui.check_ui",
  input: z.object({ agentId: agentIdSchema, spec: z.string().min(1).max(20_000) }),
  output: z.object({ ok: z.boolean(), report: z.string() }),
});

export const uiExamplesRpc = defineRpc({
  name: "genui.ui_examples",
  input: z.object({ components: z.array(z.string().min(1).max(40)).min(1).max(6) }),
  output: z.object({ ok: z.boolean(), text: z.string() }),
});

export const galleryListRpc = defineRpc({
  name: "genui.gallery_list",
  input: z.object({}),
  output: z.object({ names: z.array(z.string()) }),
});

export const galleryGetRpc = defineRpc({
  name: "genui.gallery_get",
  input: z.object({ name: z.string().min(1).max(200) }),
  output: z.object({ source: z.string() }),
});

export const galleryDataRpc = defineRpc({
  name: "genui.gallery_data",
  input: z.object({ path: filePath, raw: z.boolean().optional() }),
  output: loadedDataSchema,
});

export const galleryImageRpc = defineRpc({
  name: "genui.gallery_image",
  input: z.object({ path: filePath }),
  output: loadedImageSchema,
});

export const galleryAudioRpc = defineRpc({
  name: "genui.gallery_audio",
  input: z.object({ path: filePath }),
  output: loadedImageSchema,
});

export const sketchFontRpc = defineRpc({
  name: "genui.sketch_font",
  input: z.object({}),
  output: z.object({ dataUrl: z.string() }),
});

export const webImageRpc = defineRpc({
  name: "genui.web_image",
  input: z.object({ url: z.string().min(1).max(2048) }),
  output: webImageSchema,
});

export const webSearchRpc = defineRpc({
  name: "genui.web_search",
  input: z.object({ query: z.string().min(1).max(200) }),
  output: z.discriminatedUnion("ok", [
    z.object({ ok: z.literal(true), image: foundImageSchema }),
    webFailureSchema,
  ]),
});

export const webGeocodeRpc = defineRpc({
  name: "genui.web_geocode",
  input: z.object({ name: z.string().min(1).max(200), near: locatedSchema.nullable() }),
  output: z.discriminatedUnion("ok", [
    locatedSchema.extend({ ok: z.literal(true) }),
    webFailureSchema,
  ]),
});

export const webTileRpc = defineRpc({
  name: "genui.web_tile",
  input: z.object({
    z: z.number().int().min(0).max(MAX_TILE_ZOOM),
    x: z.number().int().min(0),
    y: z.number().int().min(0),
  }),
  output: webImageSchema,
});

export const projectChangesRpc = defineRpc({
  name: "genui.project_changes",
  input: z.object({
    agentId: agentIdSchema,
    target: z.string().max(64).nullable(),
    paths: z.array(z.string().max(1024)).max(MAX_PATH_FILTERS).nullable(),
    blockKey: blockKeySchema,
    refresh: z.boolean(),
  }),
  output: z.custom<ChangesResult>(),
});

export const projectPatchesRpc = defineRpc({
  name: "genui.project_patches",
  input: z.object({
    agentId: agentIdSchema,
    target: z.string().max(64).nullable(),
    paths: z.array(filePath).min(1).max(25),
  }),
  output: z.custom<PatchesResult>(),
});

export const projectCommitsRpc = defineRpc({
  name: "genui.project_commits",
  input: z.object({
    agentId: agentIdSchema,
    blockKey: blockKeySchema,
    refresh: z.boolean(),
  }),
  output: z.custom<CommitsResult>(),
});

export const projectPullRequestRpc = defineRpc({
  name: "genui.project_pull_request",
  input: z.object({ agentId: agentIdSchema }),
  output: z.custom<PullRequestResult>(),
});

export const projectThreadsRpc = defineRpc({
  name: "genui.project_threads",
  input: z.object({
    agentId: agentIdSchema,
    ids: z.array(z.string().max(128)).max(MAX_THREAD_IDS).nullable(),
  }),
  output: z.custom<ThreadsResult>(),
});

export const projectEnvironmentsRpc = defineRpc({
  name: "genui.project_environments",
  input: z.object({ agentId: agentIdSchema }),
  output: z.custom<EnvironmentsResult>(),
});

export const projectEnvironmentRpc = defineRpc({
  name: "genui.project_environment",
  input: z.object({ agentId: agentIdSchema, environmentId: z.string().min(1).max(128) }),
  output: z.custom<EnvironmentDetailResult>(),
});

export const appendDemoRpc = defineRpc({
  name: "genui.append_demo",
  input: z.object({
    agentId: agentIdSchema,
    component: z.string().max(80).optional(),
  }),
  output: z.object({ appended: z.boolean(), name: z.string() }),
});

export const inspectContextRpc = defineRpc({
  name: "genui.inspect_context",
  input: z.object({
    agentId: agentIdSchema,
  }),
  output: z.object({ appended: z.boolean(), sections: z.number() }),
});

export const skillEntrySchema = z.object({
  name: z.string(),
  description: z.string(),
  source: z.string(),
  path: z.string(),
  body: z.string(),
  raw: z.string(),
  editable: z.boolean(),
  lazy: z.boolean(),
  repoId: z.string().optional(),
  frontmatterTokens: z.number(),
  fullTokens: z.number(),
});

export type SkillEntryDto = z.infer<typeof skillEntrySchema>;

export const skillsListRpc = defineRpc({
  name: "genui.skills_list",
  input: z.object({
    agentId: agentIdSchema.optional(),
  }),
  output: z.object({
    skills: z.array(skillEntrySchema),
  }),
});

export const skillRootScopeSchema = z.enum(["lazy", "agents", "pi", "claude", "codex"]);

export const skillsSaveRpc = defineRpc({
  name: "genui.skills_save",
  input: z.object({
    name: z.string().max(128).optional(),
    description: z.string().max(1024).optional(),
    body: z.string().max(262_144).optional(),
    raw: z.string().max(262_144).optional(),
    scope: skillRootScopeSchema.optional(),
    existingPath: z.string().max(1024).optional(),
  }),
  output: z.discriminatedUnion("ok", [
    z.object({ ok: z.literal(true), path: z.string() }),
    z.object({ ok: z.literal(false), error: z.string() }),
  ]),
});

export const skillsDeleteRpc = defineRpc({
  name: "genui.skills_delete",
  input: z.object({
    path: z.string().min(1).max(1024),
  }),
  output: z.discriminatedUnion("ok", [
    z.object({ ok: z.literal(true) }),
    z.object({ ok: z.literal(false), error: z.string() }),
  ]),
});

export const skillsToggleModeRpc = defineRpc({
  name: "genui.skills_toggle_mode",
  input: z.object({
    path: z.string().min(1).max(1024),
  }),
  output: z.discriminatedUnion("ok", [
    z.object({ ok: z.literal(true), lazy: z.boolean(), path: z.string() }),
    z.object({ ok: z.literal(false), error: z.string() }),
  ]),
});

export const skillRepoStatusSchema = z.object({
  id: z.string(),
  url: z.string(),
  branch: z.string(),
  mode: z.enum(["eager", "lazy"]),
  localPath: z.string(),
  currentSha: z.string(),
  installedSkills: z.array(z.string()),
  addedAt: z.number(),
  updatedAt: z.number(),
  remoteSha: z.string().optional(),
  hasUpdate: z.boolean(),
  lastCheckedAt: z.number().optional(),
  error: z.string().optional(),
});

export type SkillRepoStatusDto = z.infer<typeof skillRepoStatusSchema>;

export const skillReposListRpc = defineRpc({
  name: "genui.skill_repos_list",
  input: z.object({
    checkUpdates: z.boolean().optional(),
  }),
  output: z.object({
    repos: z.array(skillRepoStatusSchema),
  }),
});

export const skillReposAddRpc = defineRpc({
  name: "genui.skill_repos_add",
  input: z.object({
    url: z.string().min(1).max(1024),
    branch: z.string().max(128).optional(),
    mode: z.enum(["eager", "lazy"]).optional(),
  }),
  output: z.discriminatedUnion("ok", [
    z.object({ ok: z.literal(true), repo: skillRepoStatusSchema }),
    z.object({ ok: z.literal(false), error: z.string() }),
  ]),
});

export const skillReposUpdateRpc = defineRpc({
  name: "genui.skill_repos_update",
  input: z.object({
    id: z.string().min(1).max(128),
  }),
  output: z.discriminatedUnion("ok", [
    z.object({ ok: z.literal(true), repo: skillRepoStatusSchema }),
    z.object({ ok: z.literal(false), error: z.string() }),
  ]),
});

export const skillReposRemoveRpc = defineRpc({
  name: "genui.skill_repos_remove",
  input: z.object({
    id: z.string().min(1).max(128),
  }),
  output: z.discriminatedUnion("ok", [
    z.object({ ok: z.literal(true) }),
    z.object({ ok: z.literal(false), error: z.string() }),
  ]),
});

export const skillReposToggleModeRpc = defineRpc({
  name: "genui.skill_repos_toggle_mode",
  input: z.object({
    id: z.string().min(1).max(128),
  }),
  output: z.discriminatedUnion("ok", [
    z.object({ ok: z.literal(true), repo: skillRepoStatusSchema }),
    z.object({ ok: z.literal(false), error: z.string() }),
  ]),
});

export const pluginUpdateCommitSchema = z.object({
  sha: z.string(),
  message: z.string(),
  date: z.string().nullable(),
});

export type PluginUpdateCommitDto = z.infer<typeof pluginUpdateCommitSchema>;

export const pluginUpdateInfoSchema = z.object({
  currentVersion: z.string(),
  latestVersion: z.string().nullable(),
  currentSha: z.string().nullable(),
  latestSha: z.string().nullable(),
  latestCommitMessage: z.string().nullable(),
  latestCommitDate: z.string().nullable(),
  hasUpdate: z.boolean(),
  repoUrl: z.string(),
  checkedAt: z.number(),
  commitsBehind: z.number().optional(),
  changelog: z.array(pluginUpdateCommitSchema).optional(),
  error: z.string().optional(),
});

export type PluginUpdateInfoDto = z.infer<typeof pluginUpdateInfoSchema>;

export const pluginUpdateCheckRpc = defineRpc({
  name: "genui.plugin_update_check",
  input: z.object({
    force: z.boolean().optional(),
  }),
  output: pluginUpdateInfoSchema,
});

export const mcpOAuthStatusEntrySchema = z.object({
  url: z.string(),
  status: z.enum(["connected", "expired", "pending", "public", "none"]),
  expiresAt: z.number().optional(),
  hasRefreshToken: z.boolean().optional(),
  lastError: z.string().optional(),
});

export type McpOAuthStatusEntry = z.infer<typeof mcpOAuthStatusEntrySchema>;

export const mcpOAuthStatusRpc = defineRpc({
  name: "genui.mcp_oauth_status",
  input: z.object({
    urls: z.array(z.string().min(1).max(2048)).max(64),
    probePublic: z.boolean().optional(),
  }),
  output: z.object({
    statuses: z.record(z.string(), mcpOAuthStatusEntrySchema),
  }),
});

export const mcpOAuthStartRpc = defineRpc({
  name: "genui.mcp_oauth_start",
  input: z.object({
    serverName: z.string().min(1).max(128),
    url: z.string().min(1).max(2048),
  }),
  output: z.discriminatedUnion("ok", [
    z.object({ ok: z.literal(true), authUrl: z.string().optional(), noAuthRequired: z.boolean().optional() }),
    z.object({ ok: z.literal(false), error: z.string() }),
  ]),
});

export const mcpOAuthLogoutRpc = defineRpc({
  name: "genui.mcp_oauth_logout",
  input: z.object({
    url: z.string().min(1).max(2048),
  }),
  output: z.object({ cleared: z.boolean() }),
});

export const mcpToolTokenEntrySchema = z.object({
  name: z.string(),
  description: z.string(),
  tokens: z.number(),
});

export type McpToolTokenEntry = z.infer<typeof mcpToolTokenEntrySchema>;

export const mcpInspectToolsRpc = defineRpc({
  name: "genui.mcp_inspect_tools",
  input: z.object({
    serverName: z.string().min(1).max(128),
  }),
  output: z.discriminatedUnion("ok", [
    z.object({
      ok: z.literal(true),
      toolCount: z.number(),
      totalTokens: z.number(),
      tools: z.array(mcpToolTokenEntrySchema),
    }),
    z.object({
      ok: z.literal(false),
      error: z.string(),
    }),
  ]),
});

export const genuiSettingsValuesSchema = z.object({
  autoInstructions: z.boolean(),
  instructionMode: z.enum(["mcp", "full"]),
  webLookups: z.boolean(),
  extraFolders: z.string(),
  customMcpServersJson: z.string(),
  disabledMcpServers: z.array(z.string()),
});

export const settingsBackupReadRpc = defineRpc({
  name: "genui.settings_backup_read",
  input: z.object({}),
  output: z.object({
    exists: z.boolean(),
    savedAt: z.number().nullable(),
    path: z.string(),
    values: genuiSettingsValuesSchema.nullable(),
  }),
});

export const settingsBackupSaveRpc = defineRpc({
  name: "genui.settings_backup_save",
  input: z.object({
    values: genuiSettingsValuesSchema,
  }),
  output: z.object({
    savedAt: z.number(),
    path: z.string(),
  }),
});

export const genuiBlockDataSchema = z.object({
  language: z.enum(["ui", "app"]),
  code: z.string(),
  complete: z.boolean(),
  fenceIndex: z.number(),
  messageId: z.string().optional(),
});

export type GenUiBlockData = z.infer<typeof genuiBlockDataSchema>;

export const genuiTextDataSchema = z.object({
  text: z.string(),
  phase: z.enum(["streaming", "complete"]).optional(),
});

export type GenUiTextData = z.infer<typeof genuiTextDataSchema>;
