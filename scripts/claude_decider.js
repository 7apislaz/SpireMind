#!/usr/bin/env node
"use strict";

const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const {
  buildCodexPrompt,
  createResponseSchema,
  extractJsonObject,
  normalizeDecision,
  readStdin,
  safeJsonParse
} = require("./codex_decider");

const DEFAULT_MODEL = "sonnet";
const DEFAULT_TIMEOUT_MS = 120000;

function readPositiveInteger(value, fallbackValue) {
  const parsed = Number.parseInt(String(value), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallbackValue;
}

function parseArgs(argv) {
  const options = {
    model: process.env.SPIREMIND_CLAUDE_MODEL || DEFAULT_MODEL,
    claudeCommand: process.env.SPIREMIND_CLAUDE_COMMAND || "claude",
    cwd: process.env.SPIREMIND_CLAUDE_CWD || process.cwd(),
    timeoutMs: readPositiveInteger(process.env.SPIREMIND_CLAUDE_TIMEOUT_MS, DEFAULT_TIMEOUT_MS),
    keepTemp: false,
    selfTest: false,
    help: false
  };

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === "--help" || token === "-h") {
      options.help = true;
    } else if (token === "--model" && index + 1 < argv.length) {
      options.model = argv[index + 1];
      index += 1;
    } else if (token.startsWith("--model=")) {
      options.model = token.slice("--model=".length);
    } else if (token === "--claude-command" && index + 1 < argv.length) {
      options.claudeCommand = argv[index + 1];
      index += 1;
    } else if (token.startsWith("--claude-command=")) {
      options.claudeCommand = token.slice("--claude-command=".length);
    } else if (token === "--cwd" && index + 1 < argv.length) {
      options.cwd = argv[index + 1];
      index += 1;
    } else if (token.startsWith("--cwd=")) {
      options.cwd = token.slice("--cwd=".length);
    } else if (token === "--timeout-ms" && index + 1 < argv.length) {
      options.timeoutMs = readPositiveInteger(argv[index + 1], options.timeoutMs);
      index += 1;
    } else if (token === "--keep-temp") {
      options.keepTemp = true;
    } else if (token === "--self-test") {
      options.selfTest = true;
    }
  }

  return options;
}

function showHelp() {
  process.stderr.write([
    "SpireMind Claude CLI decider",
    "",
    "Usage:",
    "  node scripts/claude_decider.js < decision_request.json",
    "  node scripts/claude_decider.js --model sonnet",
    "",
    "Environment:",
    "  SPIREMIND_CLAUDE_MODEL       Claude 모델 또는 alias. 기본값 sonnet",
    "  SPIREMIND_CLAUDE_COMMAND     Claude CLI 실행 파일. 기본값 claude",
    "  SPIREMIND_CLAUDE_TIMEOUT_MS  Claude 응답 제한 시간",
    "  SPIREMIND_CLAUDE_FAKE_DECISION 테스트용 고정 결정 JSON. 설정되면 Claude를 호출하지 않는다.",
    ""
  ].join("\n"));
}

function runClaude(options, prompt, schemaPath) {
  return new Promise((resolve, reject) => {
    const schema = fs.readFileSync(schemaPath, "utf8");
    const args = [
      "--print",
      "--output-format", "json",
      "--input-format", "text",
      "--permission-mode", "dontAsk",
      "--no-session-persistence",
      "--tools", "",
      "--json-schema", schema
    ];

    if (options.model.trim() !== "") {
      args.push("--model", options.model);
    }

    const child = spawn(options.claudeCommand, args, {
      cwd: options.cwd,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true
    });

    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`Claude 응답이 ${options.timeoutMs}ms 안에 끝나지 않았습니다.`));
    }, options.timeoutMs);

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(`Claude 실행 실패: exit=${code}, stderr=${stderr.trim()}`));
        return;
      }

      resolve(stdout);
    });

    child.stdin.end(prompt, "utf8");
  });
}

function extractClaudeDecision(text) {
  const parsed = safeJsonParse(text.trim());
  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    if (parsed.structured_output && typeof parsed.structured_output === "object" && !Array.isArray(parsed.structured_output)) {
      return parsed.structured_output;
    }
    if (typeof parsed.result === "string" && parsed.result.trim() !== "") {
      const resultJson = extractJsonObject(parsed.result);
      if (resultJson) {
        return resultJson;
      }
    }
    if (Array.isArray(parsed.messages)) {
      for (let index = parsed.messages.length - 1; index >= 0; index -= 1) {
        const message = parsed.messages[index];
        if (message && typeof message.content === "string") {
          const messageJson = extractJsonObject(message.content);
          if (messageJson) {
            return messageJson;
          }
        }
      }
    }
  }

  return extractJsonObject(text);
}

function buildClaudePrompt(request) {
  return buildCodexPrompt(request).replace(
    "너는 Slay the Spire 2를 플레이하는 의사결정기다.",
    "너는 Slay the Spire 2를 플레이하는 Claude CLI 의사결정기다."
  );
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    showHelp();
    return;
  }

  if (options.selfTest) {
    process.stdout.write(`${JSON.stringify({ status: "self_test_passed", command: options.claudeCommand, model: options.model }, null, 2)}\n`);
    return;
  }

  const rawInput = await readStdin();
  const request = safeJsonParse(rawInput);
  if (!request || typeof request !== "object" || Array.isArray(request)) {
    throw new Error("stdin 입력이 JSON 객체가 아닙니다.");
  }

  const tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "spiremind_claude_decider_"));
  const schemaPath = createResponseSchema(tempDirectory);

  try {
    if (typeof process.env.SPIREMIND_CLAUDE_FAKE_DECISION === "string"
      && process.env.SPIREMIND_CLAUDE_FAKE_DECISION.trim() !== "") {
      const fakeDecision = extractJsonObject(process.env.SPIREMIND_CLAUDE_FAKE_DECISION);
      const normalizedFakeDecision = normalizeDecision(fakeDecision, request);
      process.stdout.write(`${JSON.stringify(normalizedFakeDecision)}\n`);
      return;
    }

    const prompt = buildClaudePrompt(request);
    const output = await runClaude(options, prompt, schemaPath);
    const parsed = extractClaudeDecision(output);
    const normalized = normalizeDecision(parsed, request);
    process.stdout.write(`${JSON.stringify(normalized)}\n`);
  } finally {
    if (!options.keepTemp) {
      fs.rmSync(tempDirectory, { recursive: true, force: true });
    }
  }
}

if (require.main === module) {
  main().catch((error) => {
    process.stderr.write(`${error.stack || error.message || String(error)}\n`);
    process.exit(1);
  });
}
