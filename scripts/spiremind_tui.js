#!/usr/bin/env node
"use strict";

const fs = require("fs");
const http = require("http");
const https = require("https");
const path = require("path");
const url = require("url");

const DEFAULT_REFRESH_MS = 200;
const BENCHMARKS_ROOT = path.resolve(__dirname, "..", "benchmarks");

function parseArgs(argv) {
  const options = {
    runLogDir: process.env.SPIREMIND_RUN_LOG_DIR || "",
    bridgeUrl: process.env.SPIREMIND_BRIDGE_URL || "",
    watchLatest: false,
    refreshMs: DEFAULT_REFRESH_MS,
    color: process.stdout.isTTY ? true : false,
    help: false,
    selfTest: false
  };

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === "--help" || token === "-h") {
      options.help = true;
    } else if (token === "--run-log-dir" && index + 1 < argv.length) {
      options.runLogDir = argv[index + 1];
      index += 1;
    } else if (token.startsWith("--run-log-dir=")) {
      options.runLogDir = token.slice("--run-log-dir=".length);
    } else if (token === "--bridge-url" && index + 1 < argv.length) {
      options.bridgeUrl = argv[index + 1];
      index += 1;
    } else if (token.startsWith("--bridge-url=")) {
      options.bridgeUrl = token.slice("--bridge-url=".length);
    } else if (token === "--watch-latest") {
      options.watchLatest = true;
    } else if (token === "--refresh-ms" && index + 1 < argv.length) {
      options.refreshMs = Number.parseInt(argv[index + 1], 10) || DEFAULT_REFRESH_MS;
      index += 1;
    } else if (token.startsWith("--refresh-ms=")) {
      options.refreshMs = Number.parseInt(token.slice("--refresh-ms=".length), 10) || DEFAULT_REFRESH_MS;
    } else if (token === "--no-color") {
      options.color = false;
    } else if (token === "--self-test") {
      options.selfTest = true;
    }
  }

  if (!options.runLogDir && !options.bridgeUrl && !options.help) {
    options.watchLatest = true;
  }

  return options;
}

function showHelp() {
  process.stdout.write([
    "SpireMind TUI",
    "",
    "Usage:",
    "  node scripts/spiremind_tui.js --watch-latest",
    "  node scripts/spiremind_tui.js --run-log-dir <dir>",
    "  node scripts/spiremind_tui.js --bridge-url http://127.0.0.1:17832",
    "",
    "Options:",
    "  --run-log-dir <dir>   특정 런 로그 디렉토리를 직접 지정한다.",
    "  --bridge-url <url>    브리지 HTTP 엔드포인트(기본: env SPIREMIND_BRIDGE_URL).",
    "  --watch-latest        가장 최근에 갱신된 벤치마크 런을 자동 추적한다.",
    "  --refresh-ms <n>      화면 갱신 주기. 기본 200.",
    "  --no-color            ANSI 색상을 끈다.",
    "",
    "Keys:",
    "  q / Ctrl-C   종료",
    "  r            강제 리드로우",
    "  p            일시정지/재개",
    ""
  ].join("\n"));
}

function safeJsonParse(text) {
  if (typeof text !== "string" || text.trim() === "") {
    return null;
  }
  try {
    return JSON.parse(text);
  } catch (_) {
    return null;
  }
}

function readJsonFile(filePath) {
  if (!fs.existsSync(filePath)) {
    return null;
  }
  return safeJsonParse(fs.readFileSync(filePath, "utf8"));
}

function listRunDirectories(root) {
  if (!fs.existsSync(root)) {
    return [];
  }
  const entries = [];
  for (const benchEntry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!benchEntry.isDirectory()) continue;
    const runsRoot = path.join(root, benchEntry.name, "runs");
    if (!fs.existsSync(runsRoot)) continue;
    for (const seedEntry of fs.readdirSync(runsRoot, { withFileTypes: true })) {
      if (!seedEntry.isDirectory()) continue;
      const seedDir = path.join(runsRoot, seedEntry.name);
      for (const runEntry of fs.readdirSync(seedDir, { withFileTypes: true })) {
        if (!runEntry.isDirectory()) continue;
        const runPath = path.join(seedDir, runEntry.name);
        const eventPath = path.join(runPath, "agent_events.jsonl");
        if (fs.existsSync(eventPath)) {
          try {
            const stat = fs.statSync(eventPath);
            entries.push({ runPath, mtimeMs: stat.mtimeMs });
          } catch (_) {
            // ignore
          }
        }
      }
    }
  }
  return entries.sort((a, b) => b.mtimeMs - a.mtimeMs);
}

function resolveRunLogDir(options) {
  if (options.runLogDir) {
    return path.resolve(options.runLogDir);
  }
  if (options.watchLatest) {
    const list = listRunDirectories(BENCHMARKS_ROOT);
    if (list.length === 0) {
      return null;
    }
    return list[0].runPath;
  }
  return null;
}

function resolveReasoningPath(runLogDir) {
  if (!runLogDir) return null;
  const newPath = path.join(runLogDir, "logs", "reasoning.jsonl");
  if (fs.existsSync(newPath)) return newPath;
  const legacyPath = path.join(runLogDir, "reasoning.jsonl");
  if (fs.existsSync(legacyPath)) return legacyPath;
  return newPath;
}

function readLastJsonLine(filePath) {
  if (!fs.existsSync(filePath)) {
    return null;
  }
  let content;
  try {
    content = fs.readFileSync(filePath, "utf8");
  } catch (_) {
    return null;
  }
  const lines = content.split(/\r?\n/);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index].trim();
    if (line === "") continue;
    const parsed = safeJsonParse(line);
    if (parsed && typeof parsed === "object") {
      return parsed;
    }
  }
  return null;
}

function countJsonLines(filePath) {
  if (!fs.existsSync(filePath)) {
    return 0;
  }
  let content;
  try {
    content = fs.readFileSync(filePath, "utf8");
  } catch (_) {
    return 0;
  }
  let count = 0;
  for (const line of content.split(/\r?\n/)) {
    if (line.trim() !== "") count += 1;
  }
  return count;
}

function fetchJson(targetUrl, timeoutMs) {
  return new Promise((resolve) => {
    let parsed;
    try {
      parsed = url.parse(targetUrl);
    } catch (_) {
      resolve(null);
      return;
    }
    const lib = parsed.protocol === "https:" ? https : http;
    const req = lib.request(
      {
        method: "GET",
        hostname: parsed.hostname,
        port: parsed.port,
        path: parsed.path || "/",
        timeout: timeoutMs
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const body = Buffer.concat(chunks).toString("utf8");
          resolve(safeJsonParse(body));
        });
      }
    );
    req.on("error", () => resolve(null));
    req.on("timeout", () => {
      req.destroy();
      resolve(null);
    });
    req.end();
  });
}

const ANSI = {
  reset: "\x1b[0m",
  dim: "\x1b[2m",
  bold: "\x1b[1m",
  red: "\x1b[31m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  blue: "\x1b[34m",
  magenta: "\x1b[35m",
  cyan: "\x1b[36m",
  gray: "\x1b[90m"
};

function colorize(useColor, code, text) {
  if (!useColor) return text;
  return `${code}${text}${ANSI.reset}`;
}

function clip(text, width) {
  if (typeof text !== "string") return "";
  if (text.length <= width) {
    return text + " ".repeat(width - text.length);
  }
  if (width <= 1) return text.slice(0, width);
  return text.slice(0, width - 1) + "…";
}

function formatHand(hand) {
  if (!Array.isArray(hand) || hand.length === 0) {
    return "(none)";
  }
  return hand
    .map((card) => {
      if (!card || typeof card !== "object") return "?";
      const name = card.card_name || card.name || `card#${card.combat_card_id ?? "?"}`;
      const cost = card.cost != null ? `${card.cost}` : "?";
      return `${name}(${cost})`;
    })
    .join(", ");
}

function formatPotions(slots) {
  if (!Array.isArray(slots) || slots.length === 0) {
    return "(none)";
  }
  return slots
    .map((slot) => {
      if (!slot || typeof slot !== "object") return "?";
      if (slot.empty) return "·";
      return slot.potion_id || slot.name || "filled";
    })
    .join(" / ");
}

function formatEnemies(enemies) {
  if (!Array.isArray(enemies) || enemies.length === 0) {
    return ["(no combat)"];
  }
  return enemies.map((enemy) => {
    if (!enemy || typeof enemy !== "object") return "?";
    const name = enemy.name || `enemy#${enemy.combat_id ?? "?"}`;
    const hp = enemy.hp != null ? enemy.hp : "?";
    const maxHp = enemy.max_hp != null ? enemy.max_hp : (enemy.hp_max != null ? enemy.hp_max : "?");
    const block = enemy.block != null ? `  block ${enemy.block}` : "";
    const intent = enemy.intent && (enemy.intent.summary || enemy.intent.type)
      ? `  intent: ${enemy.intent.summary || enemy.intent.type}`
      : "";
    return `${name}  HP ${hp}/${maxHp}${block}${intent}`;
  });
}

function buildState(runLogDir, bridgeSnapshot, bridgeAction) {
  const state = {
    runHeader: null,
    decisionCount: 0,
    appliedCount: 0,
    staleCount: 0,
    latestEvent: null,
    latestDecision: null,
    summary: null,
    reasoningLines: 0,
    reasoningLastMs: null,
    parseErrors: 0,
    sources: []
  };

  if (runLogDir) {
    state.sources.push(`runDir: ${runLogDir}`);
    const summaryPath = path.join(runLogDir, "benchmark_run_summary.json");
    state.summary = readJsonFile(summaryPath);
    const eventsPath = path.join(runLogDir, "agent_events.jsonl");
    if (fs.existsSync(eventsPath)) {
      try {
        const content = fs.readFileSync(eventsPath, "utf8");
        const lines = content.split(/\r?\n/);
        for (const line of lines) {
          const trimmed = line.trim();
          if (trimmed === "") continue;
          const parsed = safeJsonParse(trimmed);
          if (!parsed || typeof parsed !== "object") {
            state.parseErrors += 1;
            continue;
          }
          if (parsed.type === "decision" || parsed.type === "stale_decision") {
            state.decisionCount += 1;
            if (parsed.status === "applied") state.appliedCount += 1;
            if (parsed.type === "stale_decision" || parsed.status === "stale_decision") state.staleCount += 1;
            state.latestEvent = parsed;
            if (parsed.type === "decision") state.latestDecision = parsed;
          } else {
            state.latestEvent = parsed;
          }
        }
      } catch (_) {
        // ignore
      }
    }
    const reasoningPath = resolveReasoningPath(runLogDir);
    state.reasoningPath = reasoningPath;
    state.reasoningLines = countJsonLines(reasoningPath);
    if (reasoningPath && fs.existsSync(reasoningPath)) {
      try {
        state.reasoningLastMs = fs.statSync(reasoningPath).mtimeMs;
      } catch (_) {
        state.reasoningLastMs = null;
      }
    }
  }

  if (bridgeSnapshot && typeof bridgeSnapshot === "object") {
    state.sources.push("bridge");
    state.bridgeSnapshot = bridgeSnapshot;
  }
  if (bridgeAction && typeof bridgeAction === "object") {
    state.bridgeAction = bridgeAction;
  }

  return state;
}

function deriveDisplay(state) {
  const summary = state.summary || {};
  const event = state.latestEvent || {};
  const action = (event && event.latest_action) || (state.bridgeAction && state.bridgeAction.latest_action) || null;
  const preState = action && action.pre_action_state_summary ? action.pre_action_state_summary : null;
  const bridgeState = state.bridgeSnapshot && state.bridgeSnapshot.state ? state.bridgeSnapshot.state : null;
  const playerSource = preState || bridgeState || {};

  return {
    benchmark: summary.benchmark_id || "(unknown)",
    seed: summary.seed_id || (summary.seed ? String(summary.seed) : "?"),
    decider: summary.decider_id || (summary.decider && summary.decider.model) || "?",
    repeat: summary.repeat_index != null ? summary.repeat_index : "?",
    runStatus: summary.status || "?",
    phase: event.phase || (bridgeState && bridgeState.phase) || "?",
    decisionCount: state.decisionCount,
    appliedCount: state.appliedCount,
    staleCount: state.staleCount,
    parseErrors: state.parseErrors,
    reasoningLines: state.reasoningLines,
    reasoningLastMs: state.reasoningLastMs,
    eventStatus: event.status || "?",
    eventAt: event.at || "?",
    decisionMs: event.decision_ms != null ? event.decision_ms : null,
    selectedAction: event.selected_action_id || (action && action.selected_action_id) || "(none)",
    reason: event.reason || (state.latestDecision && state.latestDecision.reason) || "",
    decisionSource: event.decision_source || "?",
    error: event.error || null,
    player: playerSource.player || {},
    hand: playerSource.hand || [],
    potions: playerSource.potion_slots || [],
    enemies: playerSource.enemies || []
  };
}

function buildFrame(display, state, options) {
  const width = Math.max(60, Math.min(process.stdout.columns || 100, 120));
  const inner = width - 2;
  const c = (code, text) => colorize(options.color, code, text);

  const lines = [];
  const top = `┌─ ${c(ANSI.bold, "SpireMind Live")} ${"─".repeat(Math.max(0, inner - "─ SpireMind Live ".length - 1))}┐`;
  lines.push(top);

  const header1 = `${display.benchmark} / ${display.seed} / ${display.decider} #${display.repeat}  status=${display.runStatus}`;
  lines.push(`│ ${clip(header1, inner - 2)} │`);
  const header2 = `phase: ${display.phase}    decisions: ${display.decisionCount} (applied ${display.appliedCount}, stale ${display.staleCount})`;
  lines.push(`│ ${clip(header2, inner - 2)} │`);
  const header3 = `last event: ${display.eventAt}  status=${display.eventStatus}  source=${display.decisionSource}`;
  lines.push(`│ ${clip(header3, inner - 2)} │`);

  lines.push(`├─ ${c(ANSI.cyan, "Player")} ${"─".repeat(Math.max(0, inner - "─ Player ".length - 1))}┤`);
  const player = display.player || {};
  const hp = player.hp != null ? player.hp : "?";
  const maxHp = player.max_hp != null ? player.max_hp : "?";
  const block = player.block != null ? player.block : "0";
  const energy = player.energy != null ? player.energy : "-";
  const gold = player.gold != null ? player.gold : "-";
  lines.push(`│ ${clip(`HP ${hp}/${maxHp}  Block ${block}  Energy ${energy}  Gold ${gold}`, inner - 2)} │`);
  lines.push(`│ ${clip(`Hand: ${formatHand(display.hand)}`, inner - 2)} │`);
  lines.push(`│ ${clip(`Potions: ${formatPotions(display.potions)}`, inner - 2)} │`);

  lines.push(`├─ ${c(ANSI.red, "Enemies")} ${"─".repeat(Math.max(0, inner - "─ Enemies ".length - 1))}┤`);
  const enemyLines = formatEnemies(display.enemies);
  for (const enemyLine of enemyLines.slice(0, 4)) {
    lines.push(`│ ${clip(enemyLine, inner - 2)} │`);
  }

  const decisionMsLabel = display.decisionMs != null ? `${(display.decisionMs / 1000).toFixed(1)}s` : "?";
  lines.push(`├─ ${c(ANSI.yellow, "Last decision")} (${decisionMsLabel}) ${"─".repeat(Math.max(0, inner - `─ Last decision (${decisionMsLabel}) `.length - 1))}┤`);
  lines.push(`│ ${clip(`action: ${display.selectedAction}`, inner - 2)} │`);
  const reasonLines = wrapText(`reason: ${display.reason || "(none)"}`, inner - 2, 3);
  for (const reasonLine of reasonLines) {
    lines.push(`│ ${clip(reasonLine, inner - 2)} │`);
  }

  lines.push(`├─ ${c(ANSI.magenta, "Reasoning capture")} ${"─".repeat(Math.max(0, inner - "─ Reasoning capture ".length - 1))}┤`);
  const reasoningAge = display.reasoningLastMs != null
    ? `${Math.max(0, ((Date.now() - display.reasoningLastMs) / 1000)).toFixed(1)}s ago`
    : "n/a";
  lines.push(`│ ${clip(`reasoning.jsonl: ${display.reasoningLines} lines, last ${reasoningAge}`, inner - 2)} │`);
  if (display.error) {
    lines.push(`│ ${clip(c(ANSI.red, `error: ${typeof display.error === "string" ? display.error : JSON.stringify(display.error)}`), inner - 2)} │`);
  }
  if (display.parseErrors > 0) {
    lines.push(`│ ${clip(c(ANSI.yellow, `parse errors: ${display.parseErrors}`), inner - 2)} │`);
  }

  lines.push(`└${"─".repeat(inner)}┘`);

  const footer = `[q] quit  [r] redraw  [p] ${state.paused ? "resume" : "pause"}  refresh ${options.refreshMs}ms  ${state.paused ? c(ANSI.yellow, "(paused)") : ""}`;
  lines.push(footer);
  if (state.statusMessage) {
    lines.push(c(ANSI.dim, state.statusMessage));
  }

  return lines.join("\n");
}

function wrapText(text, width, maxLines) {
  if (typeof text !== "string" || text === "") return [""];
  const result = [];
  let remaining = text;
  while (remaining.length > 0 && result.length < maxLines) {
    if (remaining.length <= width) {
      result.push(remaining);
      remaining = "";
      break;
    }
    let cut = width;
    const breakIndex = remaining.lastIndexOf(" ", width);
    if (breakIndex > Math.floor(width / 2)) cut = breakIndex;
    result.push(remaining.slice(0, cut));
    remaining = remaining.slice(cut).trimStart();
  }
  if (remaining.length > 0 && result.length === maxLines) {
    result[result.length - 1] = result[result.length - 1].slice(0, Math.max(0, width - 1)) + "…";
  }
  return result;
}

function enterAlternateScreen() {
  process.stdout.write("\x1b[?1049h\x1b[?25l");
}

function exitAlternateScreen() {
  process.stdout.write("\x1b[?25h\x1b[?1049l");
}

function moveHome() {
  process.stdout.write("\x1b[H\x1b[2J");
}

async function runTui(options) {
  const tuiState = {
    runLogDir: resolveRunLogDir(options),
    paused: false,
    statusMessage: null
  };

  if (!tuiState.runLogDir && !options.bridgeUrl) {
    process.stderr.write("관찰할 런 디렉토리를 찾지 못했습니다. --run-log-dir 또는 --bridge-url을 지정해 주세요.\n");
    process.exit(1);
  }

  enterAlternateScreen();

  const cleanup = () => {
    if (process.stdin.isTTY) {
      try { process.stdin.setRawMode(false); } catch (_) { /* ignore */ }
    }
    process.stdin.pause();
    exitAlternateScreen();
  };

  process.on("exit", cleanup);
  process.on("SIGINT", () => { cleanup(); process.exit(0); });
  process.on("SIGTERM", () => { cleanup(); process.exit(0); });

  if (process.stdin.isTTY) {
    process.stdin.setRawMode(true);
  }
  process.stdin.resume();
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (key) => {
    if (key === "q" || key === "\x03") {
      cleanup();
      process.exit(0);
    } else if (key === "r") {
      tuiState.statusMessage = `redrawn at ${new Date().toISOString()}`;
      tick().catch(() => {});
    } else if (key === "p") {
      tuiState.paused = !tuiState.paused;
    }
  });

  async function tick() {
    if (tuiState.paused) {
      return;
    }
    if (options.watchLatest && !options.runLogDir) {
      const list = listRunDirectories(BENCHMARKS_ROOT);
      if (list.length > 0 && list[0].runPath !== tuiState.runLogDir) {
        tuiState.runLogDir = list[0].runPath;
        tuiState.statusMessage = `switched to ${path.basename(path.dirname(tuiState.runLogDir))}/${path.basename(tuiState.runLogDir)}`;
      }
    }

    let bridgeSnapshot = null;
    let bridgeAction = null;
    if (options.bridgeUrl) {
      bridgeSnapshot = await fetchJson(`${options.bridgeUrl.replace(/\/$/, "")}/state/current`, 1500);
      bridgeAction = await fetchJson(`${options.bridgeUrl.replace(/\/$/, "")}/action/latest`, 1500);
    }

    const state = buildState(tuiState.runLogDir, bridgeSnapshot, bridgeAction);
    const display = deriveDisplay(state);
    moveHome();
    process.stdout.write(buildFrame(display, tuiState, options));
  }

  await tick();
  setInterval(() => {
    tick().catch((error) => {
      tuiState.statusMessage = `tick error: ${error.message || error}`;
    });
  }, options.refreshMs);
}

async function selfTest() {
  const tmpDir = fs.mkdtempSync(path.join(require("os").tmpdir(), "spiremind_tui_"));
  fs.writeFileSync(
    path.join(tmpDir, "benchmark_run_summary.json"),
    JSON.stringify({
      benchmark_id: "B0_NEOW_FIRST_COMBAT",
      seed_id: "seed_test",
      decider_id: "claude_local",
      repeat_index: 1,
      status: "running"
    })
  );
  fs.writeFileSync(
    path.join(tmpDir, "agent_events.jsonl"),
    JSON.stringify({
      type: "decision",
      at: new Date().toISOString(),
      status: "applied",
      decision_source: "llm",
      state_version: 5,
      phase: "combat_turn",
      selected_action_id: "play_strike",
      reason: "self test reason",
      decision_ms: 1234,
      latest_action: {
        pre_action_state_summary: {
          phase: "combat_turn",
          player: { hp: 70, max_hp: 80, block: 0, energy: 3, gold: 99 },
          hand: [{ card_name: "Strike", cost: 1 }, { card_name: "Defend", cost: 1 }],
          potion_slots: [{ empty: true }, { empty: true }, { empty: true }],
          enemies: [{ name: "Cultist", combat_id: 1, hp: 30, max_hp: 48, block: 0, intent: { type: "attack" } }]
        }
      }
    }) + "\n"
  );
  const tmpLogsDir = path.join(tmpDir, "logs");
  fs.mkdirSync(tmpLogsDir, { recursive: true });
  fs.writeFileSync(path.join(tmpLogsDir, "reasoning.jsonl"), `${JSON.stringify({ decided_at: new Date().toISOString() })}\n`);

  const state = buildState(tmpDir, null, null);
  const display = deriveDisplay(state);
  const frame = buildFrame(display, { paused: false, statusMessage: "self-test" }, { color: false, refreshMs: 200 });
  process.stdout.write(frame + "\n");

  if (display.benchmark !== "B0_NEOW_FIRST_COMBAT") throw new Error("self test: benchmark mismatch");
  if (display.player.hp !== 70) throw new Error("self test: player.hp mismatch");
  if (!frame.includes("Strike")) throw new Error("self test: hand missing");
  if (!frame.includes("Cultist")) throw new Error("self test: enemy missing");
  if (display.reasoningLines !== 1) throw new Error("self test: reasoning count mismatch");

  fs.rmSync(tmpDir, { recursive: true, force: true });
  process.stdout.write("\nSELF_TEST_OK\n");
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    showHelp();
    return;
  }
  if (options.selfTest) {
    await selfTest();
    return;
  }
  await runTui(options);
}

main().catch((error) => {
  process.stderr.write(`${error.stack || error.message || String(error)}\n`);
  process.exit(1);
});
