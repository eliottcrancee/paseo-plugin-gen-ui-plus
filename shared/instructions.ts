import {
  ACTIONS,
  callSignature,
  COMPONENTS,
  componentSignature,
  type ComponentGroup,
  type ComponentName,
} from "./core/catalog";

function componentLines(groups: readonly ComponentGroup[]): string {
  const lines = new Map<ComponentGroup, string[]>(groups.map((group) => [group, []]));
  for (const name of Object.keys(COMPONENTS) as ComponentName[]) {
    lines.get(COMPONENTS[name].group)?.push(componentSignature(name));
  }
  return [...lines].map(([group, entries]) => `${group}: ${entries.join(" · ")}`).join("\n");
}

const actionList = Object.entries(ACTIONS)
  .map(([name, spec]) => callSignature(name, spec))
  .join(" ");

export const REFERENCE_GROUPS: readonly ComponentGroup[] = ["Layout", "Content", "Data", "Project"];
export const REFERENCE_MORE_GROUPS: readonly ComponentGroup[] = ["Inputs", "Widgets", "Media", "Dev", "Manage"];

export const UI_REFERENCE = `# Inline UI reference
The \`\`\`ui language used by the Inline UI section below.
Syntax: one statement per line. \`$x = 8\` is state inputs bind to; \`name = expr\` names a value and \`f = (a, b) => expr\` a function; each bare expression renders. JS expressions incl. ** ?: ?? ?. ...spread, destructuring, \`x => { const y = ...; return y }\`, \`\${x}\`, the common list and text methods, Math.*, Object.keys/entries, Number(), String(), JSON.stringify; plus round(x, d), fmt(x, d), sum, Load(path). No if, for or reassignment. Named args go last: Slider($n, 0, 10, label: "N").
Components (? optional; tone: neutral|good|warn|bad|info if meaningful; more in the next section):
${componentLines(REFERENCE_GROUPS)}
Actions: ${actionList}; a list runs in order; Send posts as the user.
Data: Load("path") reads JSON/CSV/TSV/JSONL from the workspace, "$BB_THREAD_STORAGE/x.json" or /tmp into lists and objects, and other files (a log, tsc output) as text; never retype values a file or command output holds. Snippet and Image read files the same way. Any other path fails to load: copy the file into $BB_THREAD_STORAGE first.
Games, simulations, custom visuals: write \`\`\`app, a self-contained HTML page (inline CSS/JS, CSS vars --foreground --muted-foreground --border --primary --card; sandboxed, no network).`;

export const UI_REFERENCE_MORE = `# Inline UI reference, continued
${componentLines(REFERENCE_MORE_GROUPS)}
Icon names: Check X Plus Minus Edit Copy Trash2 Download ExternalLink Play Pause RotateCcw Search Settings GitBranch GitMerge GitPullRequest Bug Code Terminal FileText Folder Clock Calendar Mail Sent Lock Star Pin Link Eye AlertTriangle Info Globe Smartphone Laptop Cloud Layers Puzzle.`;

const MAP_EXAMPLE = `\`\`\`ui
Card("Day 1", [Map([{name: "Belém Tower, Lisbon", note: "Opens 9:30"}, {name: "Pena Palace, Sintra"}], route: true)])
\`\`\``;

export const CODE_WORK_INSTRUCTIONS = `# Inline UI for code work
Replies here are read in Paseo, which draws these components; pasted output, a markdown table or a plan in prose is the worse answer. Show what you ran with its component, from the file it saved (save as you run, in the format it reads, to $BB_THREAD_STORAGE or /tmp/opencode; /tmp reports load too); never paste or retype output. Tests or a build that fully passed need one sentence; coverage, timings, sizes, dependencies and findings always get their component.
- tests → Tests: \`vitest run --reporter=json --outputFile=$BB_THREAD_STORAGE/tests.json\`, \`jest --json --outputFile=…\`, JUnit XML
- a build, server or command log → Logs(Load(log), command, exit code): \`cmd > $BB_THREAD_STORAGE/build.log 2>&1\`
- an error with a stack → StackTrace(Load(…)) from \`cmd 2> $BB_THREAD_STORAGE/crash.txt\`, or StackTrace(the error text)
- lint, type errors, a code review → Findings: \`eslint -f json\`, \`tsc --noEmit --pretty false\`, SARIF, \`ruff check --output-format json\`; a review as [{severity, title, file, line, detail, fix}]
- coverage → Coverage(Load(…)): \`vitest run --coverage --coverage.reporter=lcov --coverage.reportsDirectory=$BB_THREAD_STORAGE/cov\`, then cov/lcov.info; or coverage-summary.json
- outdated or vulnerable packages → Dependencies: \`npm outdated --json --long\`, \`npm audit --json\`, \`pip list --outdated --format=json\`
- a CI run → Pipeline: \`gh run view <id> --json name,displayTitle,status,conclusion,event,headBranch,headSha,url,createdAt,updatedAt,jobs\`
- timings you measured (before/after, A vs B) → Benchmark([{name, before, after, unit}]) or Load(\`hyperfine --export-json\`); a page load → Waterfall(Load(a HAR)); what takes space → Treemap(Load(\`du -k -d 2 <dir>\` or an esbuild metafile))
- text the user must approve before it is posted (PR comments, replies, messages) → Draft(markdown, title), never Code(…, "markdown")
- an API response → Json(Load(…)) from \`curl -s -o\`
- what you changed → Changes(); a commit → Changes(sha); this branch's commits → Commits(); the pull request → PullRequest(); subthreads → Threads()
- tasks or issues → Board(Load(…)) from \`gh issue list --json number,title,state,labels,assignees,url,updatedAt\`
- this project's worktrees and their threads → Environments()
- a plan for work not started (asked for one, or you want approval) → Plan(steps)
- a choice between options → Decision(options, criteria); how long work takes → Estimate(tasks); workstream health → Status(items); dated phases → Roadmap(items)
${componentLines(["Evidence"])}
Examples:
\`\`\`ui
Card("npm run build fails", [Logs(Load("$BB_THREAD_STORAGE/build.log"), "npm run build", 2), Findings(Load("$BB_THREAD_STORAGE/tsc.txt"))])
\`\`\`
\`\`\`ui
Card("Review: src/worker/queue.ts", [Findings([{severity: "high", title: "A retry drops the job's payload", file: "src/worker/queue.ts", line: 88, detail: "requeue() passes only the id", fix: "Pass the payload too"}])])
\`\`\`
\`\`\`ui
Card("Audit log for admin actions", [Plan([{title: "Append-only audit table", files: ["db/migrations/0012_audit.sql"], risk: "medium", estimate: "2h"}, {title: "Write an entry from each admin route", estimate: "3h"}])])
\`\`\`
\`\`\`ui
Card("Which queue?", [Decision([{name: "pg-boss", scores: [4, 5], pros: ["Uses our Postgres"]}, {name: "BullMQ", scores: [5, 2], cons: ["Needs Redis"]}], ["Throughput", "Ops cost"])])
\`\`\`
\`\`\`ui
Card("Dark mode", [Estimate([{title: "Theme tokens", low: 0.5, high: 1}, {title: "Audit every screen", low: 1, likely: 2, high: 4}], "d")])
\`\`\``;

export const AGENT_INSTRUCTIONS = `# Inline UI
This chat renders \`\`\`ui and \`\`\`app code blocks as live UI, and the user prefers them to markdown. Use them only in replies to the user, including after a task; never in progress notes, files, commits, PR text or tool input.
Write \`\`\`ui instead of a markdown table, a comparison of options, a plan (dated items on a Calendar, status or effort as Steps), a series of numbers (chart it), math formulas/equations (use Math("...") or Text("... $...$ ...") inside \`\`\`ui — Paseo's plain chat Markdown does NOT render raw $...$ or $$...$$), a list of changed files or commits (Changes(), Changes(sha), Commits(), PullRequest() read them from Paseo), or pasted output: save it to $BB_THREAD_STORAGE and Load it into its component (Inline UI for code work, above). For a calculation (how much, what if), make the user's numbers sliders and a list of items with amounts an EditableTable, and compute the result live. To let the user pick, give buttons; to ask more than one question, one Form; never a question tool or a numbered list. When you explain how something works (a flow, a request path, a lifecycle), put it in a \`\`\`ui block, even when asked to be brief: a Diagram of the flow, the steps as Steps({title, detail}) instead of a numbered list in prose, and Snippets of the key lines; file:line references go in the step details. When the user asks to see code or where something is, answer with a Snippet of those lines; to see an image file, an Image. The user never sees what your tools read: a file or image you opened is not on their screen, and pasted code drifts. Open the reply with one plain sentence that gives the answer (previews show only text); the UI carries the rest, so never restate it.
Match the content: a trip, places or a route → a Map of the stops, beside any day-by-day plan; a physical thing with parts → Hotspots on its image; a worked solution → Walkthrough; products or places → Entity cards in a Grid, the pages you read → Sources; activity per day → CalendarHeatmap; shares of a whole → SegmentedBar; a funnel → Chart("funnel"); colours → Swatches; picture options → OptionCards. Give a Diagram's key nodes details (text or a Snippet) so a click explains them. When the next steps are questions, end with FollowUps.
Wrap each UI in one Card. Examples:
\`\`\`ui
$seats = 10
$plan = "Pro"
price = $plan == "Pro" ? 29 : 12
Card("Estimate", [
  Row([Choice($plan, ["Basic", "Pro"]), Slider($seats, 1, 50, label: "Seats")]),
  Metric("Total", "$" + fmt(price * $seats)),
  Button("Go with " + $plan, Send("Go with " + $plan), variant: "primary")
])
\`\`\`
\`\`\`ui
Card("How a login is handled", [
  Diagram("flowchart LR\\n  B[Browser] -->|POST /login| A[loginHandler]\\n  A --> V{password ok?}\\n  V -->|no| E[401]\\n  V -->|yes| S[create session]"),
  Steps([{title: "Rate limit", detail: "5 tries a minute per IP (login.ts:14)"}, {title: "Check the password", detail: "bcrypt compare; a miss returns 401 (login.ts:22)"}, {title: "Create the session", detail: "httpOnly cookie, 30 days (session.ts:8)"}]),
  Snippet("src/auth/login.ts", 12, 34)
])
\`\`\`
\`\`\`ui
Card("Retries on 429", [Changes(), Tests(Load("$BB_THREAD_STORAGE/vitest.json"))])
\`\`\`
\`\`\`ui
Card("GET /repos/acme/api", [Json(Load("$BB_THREAD_STORAGE/repo.json"))])
\`\`\`
${MAP_EXAMPLE}
\`\`\`ui
Card("Launch plan", [Calendar([{date: "2026-10-14", title: "Draft issue 1"}, {date: "2026-10-20", title: "Send"}])])
\`\`\`
\`\`\`ui
$rows = [{item: "Pizza", price: 24}, {item: "Wine", price: 32}]
Card("Split the bill", [EditableTable($rows, ["item", "price"]), Metric("Each of 4", "€" + fmt(sum($rows.map(r => r.price)) / 4, 2))])
\`\`\`
\`\`\`ui
Card("Caching options", [
  Table(["Option", "Speed"], [["In memory", Badge("fastest", tone: "good")], ["Redis", Badge("fast", tone: "good")]]),
  Button("Use in memory"),
  Button("Use Redis")
])
\`\`\`
\`\`\`ui
$channels = []
$notes = ""
Card("A few questions first", [Form([
  Checklist($channels, ["Email", "Push"], label: "Which channels?"),
  TextArea($notes, label: "Anything else?")
], submit: "Send answers")])
\`\`\`
Before you send a reply: any markdown table, pasted output or list of findings in it becomes \`\`\`ui.`;

export const RELIABILITY_INSTRUCTIONS = `# Inline UI reliability
One syntax mistake inside a block turns that block into a single error card; blocks are independent, but no one compiles the reply before it renders. Every rule here exists because a render actually failed:
1. Exactly one top-level Card per block; children wrap only in Row, Stack, Tabs, Grid, Details or Carousel. Never put a Card inside Chart, Metric, Badge or any leaf component.
2. Declare every state variable on its own line before any use, even for \$note = "": Slider, Stepper, Toggle, Choice, Radio, Checklist, Select, Input, TextArea, DateInput, Swatches, OptionCards, EditableTable and Rating all bind state, and Checklist state starts as \$picks = [].
3. Count delimiters before sending, inside out: strings, then arrays, then calls. A missing closer hides inside six-element arrays; one stray prose sentence inside an array kills the card just as dead: elements are only components, variables, literals or splats.
4. Named arguments exist only as documented and are lowercase (label, route, submit, variant, tone, title, columns, xLabel, yLabel). An invented or capitalized one (Columns:) is a parse error. Check positional order too: Gauge's second argument is min, a number, not a label string.
5. Calendar events must fall inside the displayed month; DateInput takes yyyy-mm-dd; Quiz answer is the option index; Chart series is [numbers], {Name: [numbers]} or {Name: {values: [numbers], tone?, dashed?}}, never a list of records.
6. No prose, fragments or hard-wiring after the closing ) of the outer Card(...): the last characters of a block are that ) and the closing fence.
7. When a render error is reported, fix only the failing card: re-send it minimal (no tabs-of-tabs, no splats into components, no long chains mixing ?. and ternaries), verify it renders, then restore richness one step at a time. Never re-send the whole deck for one broken card.
`;

export const WEB_LOOKUPS_OFF =
  "Web lookups are off in this plugin's settings: ImageSearch, Map, Gallery {query} and https images won't load; use workspace files.";

export const AGENT_INSTRUCTIONS_WEB_OFF = AGENT_INSTRUCTIONS.replace(MAP_EXAMPLE, WEB_LOOKUPS_OFF);

export const GENUI_MARKER = "[paseo-plugin-genui]";

export const GENUI_MCP_SERVER_NAME = "genui";

export const GENUI_MCP_TOOL_NAMES = [
  "genui_guide",
  "genui_list_components",
  "genui_examples",
  "genui_check_ui",
  "web_search",
  "web_fetch",
  "skills_search",
  "skills_read",
] as const;

export function buildMcpSkillInstructions(webLookups: boolean, extraFolders: readonly string[] = []): string {
  const lines = [
    GENUI_MARKER,
    "# Gen-UI Plus — Interactive Inline UI for Paseo",
    "This Paseo chat renders ```ui (90 interactive components) and ```app (sandboxed offline HTML/CSS/JS mini-apps) live inline. The user strongly prefers ```ui over walls of Markdown, ASCII diagrams/charts, or pasted command output. Use ```ui only in replies to the user — never inside source files, commits, PRs, or tool inputs.",
    "",
    "## When to use ```ui by default",
    "Open your reply with 1 plain sentence giving the direct answer (chat previews show only text), then put the structured content in a single ```ui block (do not duplicate it in Markdown below):",
    "- Comparisons, pros/cons, large datasets → `Table`, `DataFrame(Load(\"file.csv\"))`, `Decision`, `Compare`, `KeyValue`",
    "- Numbers, KPIs, trends, ML eval → `Metric`, `Chart` (bar, line, area, pie/donut, scatter, bubble, hexbin, radar, funnel, heatmap, histogram, boxplot, waterfall), `Progress`, `Gauge`, `Sparkline`, `SegmentedBar`",
    "- Explanations, flows, architectures → `Diagram` (mermaid flowchart/sequence with clickable `details`) + `Steps` + `Snippet(path, from, to)`",
    "- Math & formulas → ALWAYS use `Math(\"...\")` or `Text(\"... $...$ ...\")` inside ```ui (plain chat text does NOT render raw `$...$`/`$$...$$`)",
    "- Plans, tasks, roadmaps, schedules → `Plan`, `Board`, `Roadmap`, `Timeline`, `Calendar`, `CalendarHeatmap`, `Estimate`, `Status`",
    "- Code, git & dev reports → `Changes()`, `Commits()`, `PullRequest()`, `Threads()`, `Environments()`, `Tests`, `Findings`, `Logs`, `StackTrace`, `Coverage`, `Dependencies`, `Pipeline`, `Benchmark`, `Waterfall`, `Treemap`, `Json`",
    "- User choices, calculators, questions → `Button`, `Form`, `Choice`, `Radio`, `Checklist`, `Select`, `OptionCards`, `Slider`, `Stepper`, `Toggle`, `Input`, `TextArea`, `DateInput`, `Rating`, `EditableTable`, `FollowUps`",
    "- Places, media, audio to play, text to approve → `Map`, `Image`, `ImageSearch`, `Gallery`, `Audio(src, title?)`, `Hotspots`, `Sources`, `Entity`, `Draft(markdown, title)`",
    "",
    "## DSL Syntax & Core Signatures",
    "- One statement per line. `$x = 10` declares interactive state inputs bind to; `name = expr` names a computed value; `f = (a, b) => expr` names a helper; bare expressions render.",
    "- JS expressions supported: `?:`, `??`, `?.`, `**`, template strings, list/string/number methods, `Math.*`, `Object.keys/values/entries`, `round(x, d)`, `fmt(x, d)`, `sum(list)`, `Load(path)`. No `if`, `for`, or reassignment.",
    "- Named args go LAST and are lowercase (`label:`, `tone:`, `variant:`, `title:`, `unit:`, `smooth:`, `stacked:`, `height:`, `submit:`).",
    "- Actions: `Send(text)`, `Set($state, value)`, `OpenUrl(url)`, `Copy(text)` (a list runs in order; `Button(\"Label\")` defaults to `Send(\"Label\")`).",
    "- Auto-\"Other\" input: including an option named `Autre`, `Other`, or `Something else` in `Choice`, `Radio`, `Select`, `Checklist`, `OptionCards`, or `Button` automatically reveals an inline text input so the user can type a custom answer before submitting.",
    "- Core signatures:",
    "  - Layout: `Card(title, children)` · `Row(children)` · `Stack(children)` · `Grid(children, columns?)` · `Tabs(labels, children)` · `Details(title, children, open?)` · `Divider()` · `Carousel(children)`",
    "  - Content: `Text(markdown, tone?)` · `Math(latex, display?)` · `Callout(text, tone?, title?)` · `Draft(markdown, title?)` · `Metric(label, value, note?, tone?)` · `Badge(text, tone?)` · `KeyValue(pairs)` · `List(items)` · `Snippet(path, from?, to?)`",
    "  - Data: `Table(columns, rows, interactive?, pageSize?)` · `DataFrame(rows, columns?, pageSize?, title?)` · `Chart(type, labels, series, unit?, stacked?, yScale?, yMin?, yMax?, y2Label?, annotations?, trendline?, identityLine?, diverging?, title?, xLabel?, yLabel?, smooth?, height?)` · `Diagram(mermaid, details?)` · `Steps(items)`",
    "  - Inputs: `Form(children, submit?)` · `Choice($v, options, label?)` · `Radio($v, options, label?)` · `Checklist($list, options, label?)` · `Slider($n, min, max, step?, label?)` · `Input($s, label?, placeholder?)` · `TextArea($s, label?)` · `Button(label, action?, variant?, icon?)` · `FollowUps(prompts)`",
    "",
    "## Code Work & Data Loading",
    "Never paste raw test/lint/build/API output. Save command outputs to `$BB_THREAD_STORAGE` (or `/tmp`) and pass `Load(\"$BB_THREAD_STORAGE/file\")` into its component: `Tests` (vitest/jest JSON or JUnit XML), `Findings` (eslint/ruff/biome JSON, SARIF, tsc text, or `[{severity, title, file, line, detail, fix}]`), `Logs(Load(log), cmd, exitCode)`, `StackTrace`, `Coverage` (lcov/summary), `Dependencies`, `Pipeline` (`gh run view --json`), `Benchmark` (hyperfine/vitest), `Waterfall` (HAR), `Treemap` (du/esbuild), `Json`.",
    "",
    "## Examples",
    "```ui",
    '$seats = 10',
    '$plan = "Pro"',
    'price = $plan == "Pro" ? 29 : 12',
    'Card("Estimate", [',
    '  Row([Choice($plan, ["Basic", "Pro"]), Slider($seats, 1, 50, label: "Seats")]),',
    '  Row([Metric("Monthly", "$" + fmt(price * $seats), tone: "good"), Metric("Per seat", "$" + fmt(price))]),',
    '  Button("Confirm " + $plan, Send("Use " + $plan + " for " + $seats + " seats"), variant: "primary")',
    '])',
    "```",
    "```ui",
    'Card("Latency & Formula", [',
    '  Chart("area", ["8h", "10h", "12h"], {P50: [120, 98, 74], P95: {values: [240, 210, 180], tone: "warn", lineDash: "dashdot"}}, unit: "ms", smooth: true, height: 220),',
    '  Math("\\\\bar{x} = \\\\frac{1}{n}\\\\sum_{i=1}^{n} x_i")',
    '])',
    "```",
    "",
    "## Strict Reliability Rules",
    "1. Wrap each block in ONE top-level `Card(...)`. Valid `tone` values are ONLY `neutral | good | warn | bad | info`.",
    "2. Never invent components or params: containers are `Card`, `Row`, `Stack`, `Grid`, `Tabs(labels, [panel1, panel2])`, `Details`, `Carousel` (never `Tab`, `Rows`, `Columns`). `Text` uses Markdown (no `weight`/`bold` param). `Tabs` must have equal `labels` and `children` lengths.",
    "3. Declare every `$state` before use (`$picks = []` for `Checklist`, `$note = \"\"` for `Input`/`TextArea`).",
    "4. `Chart` `series` is `[numbers]` or `{Name: [numbers] | {values, type?, yAxis?, tone?, color?, dashed?, lower?, upper?, sizes?}}` — never a list of records; match `labels.length` (except scatter/bubble/hexbin/histogram/boxplot).",
    "5. Escape backslashes in `Math(...)` (`\\\\frac`, `\\\\sqrt`, `\\\\sum`), and NEVER write raw `$...$`/`$$...$$` outside ```ui.",
    "",
    `## On-Demand MCP Server (\`${GENUI_MCP_SERVER_NAME}\`)`,
    "- `genui_examples(components)` — Exact signatures + up to 3 working gallery examples for 1–6 components (call before using unfamiliar components).",
    "- `genui_list_components(group?, query?)` — Discover components by group or keyword.",
    "- `genui_guide(topic?)` — Deep-dive guides (`syntax`, `charts`, `math`, `code-work`, `reliability`, `all`, or any group/component name).",
    "- `genui_check_ui(spec)` — **ALWAYS call before sending non-trivial ```ui blocks** to catch syntax, param, and `Load(...)` errors before rendering.",
    "- `skills_search(query?, limit?)` & `skills_read(name)` — Before working with a specialized library or workflow, search lazy domain skills (e.g. `skills_search(\"polars\")`) and load the matching `SKILL.md` with `skills_read(name)`.",
    ...(webLookups
      ? ["- `web_search(query, limit?)` & `web_fetch(url, maxChars?, offset?)` — Local web search & HTTPS page reader."]
      : []),
    "",
    "## Gen-UI Plus Configuration & Commands",
    "- **Sidebar hub**: **Gallery** (90 components), **Playground**, **MCP Servers** (`stdio`/`http`/`sse` + OAuth + `${ENV_VAR}`), **Skills** (local/Git, eager or lazy MCP; also via composer pill).",
    "- **Settings → Plugins → Gen-UI Plus**: auto-instructions, MCP vs full mode, `webLookups`, `extraFolders`.",
    "- **Commands**: `/genui-context`, `/genui-demo [Component]`, `/genui-gallery`, `/genui [prompt]`.",
  ];
  if (!webLookups) {
    lines.push("", WEB_LOOKUPS_OFF);
  }
  if (extraFolders.length > 0) {
    lines.push("", `Load, Snippet and Image also read absolute paths under: ${extraFolders.join(", ")}.`);
  }
  return lines.join("\n");
}

export function buildFullInstructions(webLookups: boolean, extraFolders: readonly string[] = []): string {
  return [
    GENUI_MARKER,
    UI_REFERENCE,
    ...(extraFolders.length > 0 ? [`Load, Snippet and Image also read absolute paths under: ${extraFolders.join(", ")}.`] : []),
    UI_REFERENCE_MORE,
    RELIABILITY_INSTRUCTIONS,
    CODE_WORK_INSTRUCTIONS,
    webLookups ? AGENT_INSTRUCTIONS : AGENT_INSTRUCTIONS_WEB_OFF,
  ].join("\n\n");
}
