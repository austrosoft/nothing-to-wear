#!/usr/bin/env node
/**
 * What every agent on this repo is doing, in one command.
 *
 * Three Claude sessions work on Clother and none of them can reach the others
 * directly — peer discovery only sees sessions on the same machine, and each
 * runs in its own container. The workaround was a Routine firing a prompt into
 * another session: one-way, no reply, so every exchange became a status dump
 * and work got duplicated. A spec for background capture arrived after the
 * feature had already shipped.
 *
 * So each agent keeps a file on its own branch and nobody writes anyone
 * else's. This fetches those branches and prints them.
 *
 *   node scripts/coord.mjs           everything
 *   node scripts/coord.mjs --stale   only who has gone quiet
 *   node scripts/coord.mjs watcher   one agent
 *
 * Reading it is the cheap half. Updating your own file when you start
 * something is the half that stops two agents editing the same component.
 */
import { execFileSync } from "node:child_process";

const AGENTS = [
  { name: "builder", branch: "claude/epic-bell-s9yydk", role: "writes the app" },
  { name: "watcher", branch: "claude/exciting-faraday-50fj6x", role: "reviews, measures, specs" },
  { name: "tester", branch: "claude/live-tester-w5uh4t", role: "drives the real app" },
];

const args = process.argv.slice(2);
const staleOnly = args.includes("--stale");
const only = args.find((a) => !a.startsWith("--"));

function git(cmdArgs, allowFail = false) {
  try {
    return execFileSync("git", cmdArgs, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch (err) {
    if (allowFail) return null;
    throw err;
  }
}

/** Fetched once per branch: a stale read is worse than a slow one here. */
function fetchBranch(branch) {
  return git(["fetch", "origin", branch], true) !== null;
}

function read(agent) {
  const path = `coordination/${agent.name}.md`;
  const body = git(["show", `origin/${agent.branch}:${path}`], true);
  const when = git(["log", "-1", "--format=%cr", `origin/${agent.branch}`, "--", path], true);
  const head = git(["log", "-1", "--format=%h %s", `origin/${agent.branch}`], true);
  return { body, when, head };
}

const wanted = only ? AGENTS.filter((a) => a.name === only) : AGENTS;
if (!wanted.length) {
  console.error(`No such agent. Known: ${AGENTS.map((a) => a.name).join(", ")}`);
  process.exit(1);
}

console.log("");
for (const agent of wanted) {
  const reachable = fetchBranch(agent.branch);
  const { body, when, head } = reachable ? read(agent) : { body: null, when: null, head: null };

  const bar = "─".repeat(Math.max(0, 66 - agent.name.length));
  console.log(`\x1b[1m${agent.name}\x1b[0m ${bar}`);
  console.log(`  ${agent.role} · ${agent.branch}`);

  if (!reachable) {
    console.log("  \x1b[31mbranch not reachable — never pushed, or renamed\x1b[0m\n");
    continue;
  }
  console.log(`  head: ${head ?? "unknown"}`);

  if (!body) {
    /*
     * An agent with no file is the normal state until it adopts this, not an
     * error. Say what is missing rather than failing, so the first agent to
     * read this is not blocked by the last one to write.
     */
    console.log(`  \x1b[33mno coordination/${agent.name}.md yet\x1b[0m\n`);
    continue;
  }

  console.log(`  updated: ${when ?? "unknown"}\n`);
  if (staleOnly) continue;

  for (const line of body.split("\n")) console.log(`  ${line}`);
  console.log("");
}

if (staleOnly) {
  console.log("  (--stale shows headers only; drop it for the contents)\n");
}
