Generative UI lets agents answer with interactive charts, diagrams, maps, plans, tables, and forms rendered inline in the Paseo chat timeline.

Instead of replying only with plain Markdown tables or pasted command output, agents write `ui` and `app` code blocks in their replies. The plugin compiles and renders those blocks live while the reply streams. Sliders, toggles, editable tables, and decision weights recompute locally in the app without extra model calls. Buttons and forms send your choice back to the agent as your next message through Paseo.

## Setup

Requires Paseo 0.13.0 or later on both the daemon and the app. Git and the GitHub CLI (`gh`) on the daemon host are optional and used only when a block includes `Changes()`, `Commits()`, or `PullRequest()`.

When automatic instructions are enabled, new agents receive the Generative UI component reference in their system prompt (or via the local `genui` MCP server in MCP mode) when created. For an existing agent, run `/genui` in the composer to send it the component reference, `/genui-demo` to append an interactive sample block to the timeline, or `/genui-context` to inspect the initial context sent to the agent. Open **Gen-UI Plus** from the sidebar or workspace panel to browse all 86 components across 10 groups with 170+ live examples, test specs in the playground, manage custom MCP servers (including OAuth 2.1 sign-in), and browse or install agent skills.

## Capabilities and data access

- **86 components in 10 groups**: Layout, Content, Data, Media, Inputs, Widgets, Project, Dev, Manage, and Evidence.
- **Theme-aware charts**: `Chart` draws bar, line, area, pie, scatter, radar, funnel and heatmap as SVG with axes, gridlines, ticks and legends. Options cover stacking, dashed strokes, horizontal bars, donuts, smoothed lines, printed values, titles, axis labels and height. The colors are the client theme's, so light and dark both read correctly, and clients without a sandboxed iframe get a plain native fallback.
- **Confined file reading**: `Load(path)`, `Snippet(path, from, to)`, and `Image(path)` read JSON, CSV, TSV, logs, test reports (Vitest, Jest, JUnit), coverage (`lcov`, Istanbul, `coverage.py`, Go), lint and typecheck findings (ESLint, SARIF, `tsc`, Ruff), HAR traces, and benchmarks. Reads are strictly confined to the agent's workspace directory, its per-agent thread storage directory (`/tmp/opencode/genui-storage/<agentId>`), `/tmp`, and any extra folders added in settings.
- **Live workspace and git state**: `Changes()`, `Commits()`, `PullRequest()`, `Threads()`, and `Environments()` read the workspace's git diff, commits, pull request status, subagents, and worktrees on the daemon host.
- **Sandboxed mini-apps**: `app` blocks run self-contained HTML and JavaScript inside a sandboxed iframe (`sandbox="allow-scripts"`) with a network-blocking Content Security Policy on desktop and web clients. Charts use the same iframe, so their SVG inherits the theme and cannot reach the network or the page.
- **Settings, MCP servers, skills, and web lookups**: Under **Settings -> Plugins -> Gen-UI Plus**, you can toggle automatic agent instructions for new sessions, switch between MCP mode and full prompt mode, toggle server-side web lookups, and add extra folders (for example `~/dev/scratch`) that file reads may use. Custom MCP server OAuth tokens are stored locally on the daemon host in `~/.paseo/genui-mcp-oauth.json` (mode `0600`), and lazy skills or Git skill libraries are stored under `~/.paseo/genui-lazy-skills` and `~/.paseo/genui-skill-repos`. When web lookups are on, the daemon fetches photo searches from Wikimedia Commons (`commons.wikimedia.org` / `upload.wikimedia.org`), geocoding from Photon (`photon.komoot.io`), map tiles from OpenStreetMap (`tile.openstreetmap.org`), and HTTPS images through an address-checked proxy that rejects loopback, private, and link-local IP addresses. No cookies, credentials, or conversation text beyond the specific search query or place name are sent. Turning web lookups off disables all external network requests.

## Limits

File reads outside the agent's workspace, thread storage, `/tmp`, and the extra folders in settings are refused; agents are told to copy other files into thread storage first. Sandboxed `app` blocks require a desktop or browser client; mobile clients display the block's source code.
