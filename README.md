# Gen-UI Plus for Paseo

![Gen-UI Plus](assets/presentation.png)

**All-in-one Generative UI, MCP Server Manager, and Agent Skills Hub for Paseo — 89 interactive inline components, sandboxed mini-apps, OAuth 2.1 + token-cost MCP management, lazy/eager skills, and 1-click Markdown/CSV export.**

## Highlights

- **89 inline UI components (10 groups, 181 gallery examples)**: Agents write ```` ```ui ```` and ```` ```app ```` blocks that compile and render live as replies stream — charts, diagrams, responsive maps, audio players, native LaTeX math, tables, plans, forms, diffs, and sandboxed HTML/CSS/JS mini-apps (with Web Audio and dynamic auto-sizing).
- **1-click export on every block**: Copy any rendered block as **Markdown** (reflecting your current slider, toggle, and table edits) or export `Table`, `EditableTable`, and `Chart` data as **CSV**.
- **On-demand `genui` MCP server (~88% less upfront context)**: New agents receive a compact skill plus an 8-tool local MCP server (`genui_guide`, `genui_list_components`, `genui_examples`, `genui_check_ui`, `web_search`, `web_fetch`, `skills_search`, `skills_read`) with read-only MCP annotations and per-agent daemon-bound credentials.
- **MCP Servers Hub (OAuth 2.1 + Static OAuth + Token Inspector)**:
  - Add, edit, toggle, or remove custom `http`, `sse`, and `stdio` MCP servers once at the Paseo level (with `${ENV_VAR}` expansion) so they follow you across **Pi**, **OpenCode**, **Claude Code**, and **Codex**.
  - Built-in **OAuth 2.1 + PKCE + Dynamic Client Registration** sign-in, plus a **Static OAuth client** form (`clientId`, `clientSecret`, `127.0.0.1` / `localhost` callback host, port, path, scope, and 1-click Redirect URI copy) for servers without DCR such as Snowflake or Microsoft Entra ID.
  - **MCP token cost control**: Click **Inspect** or **Inspect tokens** to query `tools/list` on any server and see its tool count, total token footprint, and per-tool schema cost (with explicit confirmation before starting package runners like `npx` or `uvx`).
- **Agent Skills Hub & Composer Pill**:
  - Browse, create, edit, and delete local skills, or install and update **Git skill libraries**.
  - Switch any skill or Git library between **Lazy (MCP on-demand)** (zero upfront prompt tokens) and **Eager** (`~/.agents/skills`), with per-skill token estimates.
  - Quick **Skills** pill right above every agent's composer.
- **Interactive SVG charts with a 10-color palette**: All 8 chart types (`bar`, `line`, `area`, `pie`/`donut`, `scatter`, `radar`, `funnel`, `heatmap`) with a high-contrast 10-color categorical palette (legible in both light and dark themes), hover tooltips, responsive multi-column sizing, flicker-free streaming, and advanced per-series styling.
- **Context Inspector & Update Changelog**: Run `/genui-context` to inspect the initial context sent to an agent without spending a turn, and view commit-by-commit changelogs whenever a plugin update is available.
- **Cross-platform & reload-resilient**: Works on macOS, Linux, Windows, web, and mobile (native fallbacks where iframes aren't available), with SSRF-protected web lookups and confined file reads.

## Install

Install from the [Paseo Plugin Registry](https://paseo.sh/plugins/eliottcrancee/gen-ui-plus):

```bash
paseo plugin add eliottcrancee/gen-ui-plus
```

Or install directly from Git (`paseo plugin add git:eliottcrancee/paseo-plugin-gen-ui-plus`), from the Paseo app (**Settings → Plugins**), or from a local clone with `paseo plugin install .`.

Requires **Paseo 0.13.0** or later.

## What an answer looks like

The agent writes a ```` ```ui ```` block in its reply:

~~~
```ui
$seats = 12
$plan = "Pro"
price = $plan == "Pro" ? 29 : 12
Card("Estimate", [
  Row([Choice($plan, ["Basic", "Pro"]), Slider($seats, 1, 50, label: "Seats")]),
  Metric("Total", "$" + fmt(price * $seats)),
  Button("Go with " + $plan, Send("Go with " + $plan), variant: "primary")
])
```
~~~

Paseo renders a card with a plan switch, a seat slider, and a live total. Moving the slider recomputes locally with zero model calls; clicking the button sends the structured answer back to the agent; clicking **MD** copies the current state as Markdown.

## Built-in `genui` MCP tools

When **Load component docs via MCP** is enabled (default), the plugin starts a localhost-only token-authenticated bridge and attaches the `genui` MCP server to new non-internal agents:

| Tool | Purpose |
| --- | --- |
| `genui_guide(topic?)` | DSL syntax, `$state`, actions, `Load(...)`, charts, code-work recipes, and reliability rules |
| `genui_list_components(group?, query?)` | Search component signatures by group or keyword |
| `genui_examples(components)` | Fetch exact signatures and working gallery examples (with data previews) for 1–6 components |
| `genui_check_ui(spec)` | Compile, lint, and preview a ```` ```ui ```` block (including `Load(...)` files in the workspace / `$BB_THREAD_STORAGE`) |
| `web_search(query, limit?)` | Local web search (no API key required; respects the Web lookups setting) |
| `web_fetch(url, maxChars?, offset?)` | Local HTTPS page/JSON fetcher with private-IP SSRF protection and HTML-to-Markdown extraction |
| `skills_search(query?, limit?)` | Search installed lazy/eager agent skills by keyword |
| `skills_read(name)` | Load the full `SKILL.md` instructions for a named skill on demand |

You can switch between **MCP mode** and **full inline prompt mode** anytime in **Settings → Plugins → Gen-UI Plus**. A standalone [`SKILL.md`](SKILL.md) is also included for manual use.

## Charts

`Chart` renders theme-aware SVG charts with axes, gridlines, ticks, legends, and interactive hover tooltips on desktop and web (with a native fallback on mobile):

```ui
Card("API Latency", [
  Chart("area", ["8h", "10h", "12h", "14h"], {
    P50: {values: [120, 98, 74, 82], strokeWidth: 2.5, fillOpacity: 0.25},
    P95: {values: [240, 210, 180, 195], tone: "warn", lineDash: "dashdot", pointRadius: 4},
    SLA: {values: [200, 200, 200, 200], tone: "bad", lineDash: [4, 4], pointRadius: 0}
  }, unit: "ms", smooth: true, yLabel: "Latency", title: "Latency by hour", height: 240)
])
```

- **Types**: `bar`, `line`, `area`, `pie`, `scatter`, `radar`, `funnel`, `heatmap`
- **Layout & data**: `stacked`, `orientation: "horizontal"`, `donut`, `smooth`, `showValues`, `height` (150–560 px), `title`, `xLabel`, `yLabel` (defaults to `unit`)
- **Advanced styling** (chart-level or per-series): `lineDash` (`"dashed"`, `"dotted"`, `"dashdot"`, `"solid"`, `"8 4"`, or `[8, 4]`), `strokeWidth` (1–6), `fillOpacity` (0–1), `pointRadius` (0–8), `showGrid`, `showLegend`, `tooltip` (default `true`)

## Components (89 across 10 groups)

| Group | Components |
| --- | --- |
| **Layout** | `Card` · `Row` · `Stack` · `Grid` · `Tabs` · `Details` · `Divider` · `Carousel` |
| **Content** | `Text` · `Math` · `Callout` · `Draft` · `Metric` · `Badge` · `Icon` · `KeyValue` · `Image` · `File` · `Entity` · `Sources` · `List` |
| **Data** | `Table` · `Chart` · `Sparkline` · `Progress` · `Gauge` · `SegmentedBar` · `Steps` · `Timeline` · `Calendar` · `CalendarHeatmap` · `Tree` · `Code` · `Snippet` · `Diff` · `Diagram` |
| **Media** | `ImageSearch` · `Gallery` · `Audio` · `Map` · `Hotspots` |
| **Inputs** | `Slider` · `Stepper` · `Toggle` · `Choice` · `Radio` · `Select` · `Checklist` · `ListEditor` · `Input` · `TextArea` · `DateInput` · `Rating` · `OptionCards` · `Swatches` · `EditableTable` · `Button` · `Form` · `FollowUps` |
| **Widgets** | `Timer` · `Quiz` · `Flashcards` · `Walkthrough` |
| **Project** | `Changes` · `Commits` · `PullRequest` · `Threads` · `Tests` · `Json` |
| **Dev** | `Logs` · `StackTrace` · `Findings` · `Coverage` · `Dependencies` · `Pipeline` · `Benchmark` · `Waterfall` · `Treemap` |
| **Manage** | `Board` · `Roadmap` · `Status` · `Plan` · `Decision` · `Estimate` · `Environments` |
| **Evidence** | `Acceptance` · `Compare` · `Transcript` · `Provenance` |

## Slash commands & surfaces

- `/genui [prompt]` — Teach an existing agent the Generative UI component language.
- `/genui-demo [ComponentName]` — Insert a live interactive Gen-UI block into the current chat (e.g. `/genui-demo Decision` or `/genui-demo Map`).
- `/genui-gallery` — Open the **Gen-UI Plus** hub (**Browse**, **Playground**, **MCP Servers**, and **Skills**).
- `/genui-context` — Inspect the initial context sent to the current agent (system prompt, MCP servers, workspace files, skills, and token breakdown) without sending a message to the LLM.

## Security & local storage

- **Per-agent scoped MCP bridge**: Each agent/session receives a unique daemon-bound bearer token tied to its assigned workspace and thread storage; caller-supplied scope headers are ignored, session tokens stay in memory only, and credentials are revoked on close/archive.
- **Confined file & skill access**: `Load()`, `Snippet()`, `Image()`, and `Audio()` resolve `realpath` with `O_NOFOLLOW` and only read inside the agent's workspace, thread storage (`/tmp/opencode/genui-storage/<agentId>`), `/tmp` (excluding other agents' storage), or extra folders configured in settings. Skill writes and deletes enforce strict subdirectory confinement and symlink checks.
- **SSRF & redirect protection**: Web lookups and OAuth metadata discovery verify public DNS addresses and reject private/link-local IPs; OAuth token exchange, refresh, dynamic client registration, and HTTP MCP inspection all reject `3xx` redirects so credentials and custom headers are never forwarded across origins.
- **Package-runner confirmation**: Before **Inspect** or **Inspect tokens** starts a stdio package runner (`npx`, `pnpx`, `bunx`, `uvx`, `pipx`, `deno run`, `go run`), a confirmation modal shows the command, package, and registry source.
- **Local daemon files**: Custom MCP OAuth tokens are stored locally in `~/.paseo/genui-mcp-oauth.json` (mode `0600`), plugin preferences + custom MCP server configs are mirrored to `~/.paseo/genui-settings-backup.json` (mode `0600`) with one-click Restore / Export / Import in Settings, and lazy skills or Git skill libraries live under `~/.paseo/genui-lazy-skills` and `~/.paseo/genui-skill-repos`.

## Development

```bash
npm install
npm run typecheck && npm test
paseo plugin install .
paseo plugin reload gen-ui-plus
```

## Credits & License

Licensed under [Apache-2.0](LICENSE).

Originally forked from [anh-chu/paseo-plugin-genui](https://github.com/anh-chu/paseo-plugin-genui) (based on the DSL, component catalog, and gallery examples by [ComicBit/bb-plugin-genui](https://github.com/ComicBit/bb-plugin-genui)), then extensively expanded with an on-demand MCP server + compact skill architecture, MCP Servers Hub (OAuth 2.1, static OAuth, token inspector), Agent Skills Hub (lazy/eager + Git libraries), 1-click MD/CSV export, interactive SVG charts with hover tooltips & advanced styling, responsive multi-column layout, flicker-free streaming, and structural spec linting. Excalifont is under the SIL Open Font License (`assets/fonts/Excalifont-OFL.txt`).
