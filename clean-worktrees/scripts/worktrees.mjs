#!/usr/bin/env node
// Find git worktrees, say which are safe to delete, and delete only those.
//
//   node worktrees.mjs scan [roots...] [--idle-days N] [--json] [--no-size]
//   node worktrees.mjs remove [--idle-days N] <worktree path...>
//   node worktrees.mjs trim <worktree path...>
//
// scan     Read-only. Finds every repository under the roots (default: the usual code folders
//          and the worktree folders of T3 Code, Conductor, Codex and Cursor that exist), lists
//          their linked worktrees and classifies each one:
//            removable  clean, every commit is on a remote, not locked, no process inside, and
//                       idle for at least --idle-days (default 3), so an open session keeps its checkout
//            keep       anything else, with the reason
//            prunable   registered with git but the folder is gone (removing just prunes it)
//            orphan     a worktree folder whose repository is gone; git can't vouch for it
//          and measures the git-ignored dependency and build folders that `trim` would delete.
// remove   Re-checks each path and removes it with `git worktree remove` only if it is still
//          removable or prunable. Never forces. Branches are left alone.
// trim     Deletes git-ignored dependency and build folders (node_modules, .next, dist, ...)
//          inside a worktree, keeping the code. Refuses if a process is running inside.
//
// Exit status: 0 ok, 1 something was refused or failed, 2 bad usage.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";

const HOME = homedir();
const DEFAULT_ROOTS = [
  "Code", "code", "src", "dev", "Developer", "projects", "Projects", "repos", "work", "git",
  ".t3/worktrees", "conductor/workspaces", ".codex/worktrees", ".cursor/worktrees", ".claude/worktrees",
].map((p) => join(HOME, p));
const TOOLS = [
  [`${sep}.t3${sep}worktrees${sep}`, "T3 Code"],
  [`${sep}conductor${sep}workspaces${sep}`, "Conductor"],
  [`${sep}.claude${sep}worktrees${sep}`, "Claude Code"],
  [`${sep}.codex${sep}worktrees${sep}`, "Codex"],
  [`${sep}.cursor${sep}worktrees${sep}`, "Cursor"],
];
// Regenerable folders. `trim` deletes one only when git also reports it as ignored.
const TRIMMABLE = new Set([
  "node_modules", ".next", ".nuxt", ".svelte-kit", ".astro", ".turbo", ".output", ".vercel", ".wrangler",
  ".expo", ".parcel-cache", ".vite", "dist", "build", "out", "coverage", "target", ".venv", "venv",
  "DerivedData", ".build", "Pods", ".gradle",
]);
const JUNK = new Set([".DS_Store", "__pycache__", ".pytest_cache", ".mypy_cache", ".ruff_cache", ".eslintcache", "tsconfig.tsbuildinfo", "next-env.d.ts", ".cache"]);
const SKIP_WALK = new Set(["node_modules", ".git", "Library", ".Trash"]);
const MAX_DEPTH = 4;

const git = (cwd, args) =>
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" }, // don't let `status` touch the index
  }).trim();
const tryGit = (cwd, args) => {
  try {
    return git(cwd, args);
  } catch {
    return undefined;
  }
};
const real = (p) => {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
};
const toolOf = (path) => TOOLS.find(([marker]) => (path + sep).includes(marker))?.[1] ?? "git";
const isInside = (child, parent) => child === parent || child.startsWith(parent + sep);
const mtime = (p) => {
  try {
    return statSync(p).mtimeMs;
  } catch {
    return 0;
  }
};

// Every folder that has a `.git` (a repository or a worktree), without descending into one.
const findGitFolders = (roots) => {
  const found = [];
  const walk = (dir, depth) => {
    if (existsSync(join(dir, ".git"))) return found.push(dir);
    if (depth >= MAX_DEPTH) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isDirectory() && !SKIP_WALK.has(entry.name)) walk(join(dir, entry.name), depth + 1);
    }
  };
  for (const root of roots) if (existsSync(root)) walk(root, 0);
  return found;
};

// The main repository a folder belongs to, or undefined if its repository is gone.
const mainRepoOf = (dir) => {
  const common = tryGit(dir, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  return common && existsSync(common) ? real(dirname(common)) : undefined;
};

const listWorktrees = (repo) => {
  const out = tryGit(repo, ["worktree", "list", "--porcelain"]) ?? "";
  return out.split("\n\n").filter(Boolean).map((block, index) => {
    const fields = Object.fromEntries(block.split("\n").map((line) => {
      const space = line.indexOf(" ");
      return space < 0 ? [line, true] : [line.slice(0, space), line.slice(space + 1)];
    }));
    return {
      path: real(fields.worktree),
      isMain: index === 0,
      branch: typeof fields.branch === "string" ? fields.branch.replace(/^refs\/heads\//, "") : fields.detached ? "(detached)" : "",
      locked: "locked" in fields,
      prunable: "prunable" in fields || !existsSync(fields.worktree),
    };
  });
};

// Working directories of every process this user can see.
const processCwds = () => {
  try {
    const out = execFileSync("lsof", ["-a", "-d", "cwd", "-u", process.env.USER ?? "", "-Fpcn"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      maxBuffer: 64 * 1024 * 1024,
    });
    const cwds = [];
    let command = "";
    for (const line of out.split("\n")) {
      if (line[0] === "c") command = line.slice(1);
      if (line[0] === "n") cwds.push({ command, path: line.slice(1) });
    }
    return cwds;
  } catch {
    return undefined; // lsof missing: can't tell, so nothing is called removable
  }
};

const findTrimmable = (worktree) => {
  const candidates = [];
  const walk = (dir, depth) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name === ".git") continue;
      const path = join(dir, entry.name);
      if (TRIMMABLE.has(entry.name)) candidates.push(path);
      else if (depth < 6) walk(path, depth + 1);
    }
  };
  walk(worktree, 0);
  if (candidates.length === 0) return [];
  // Keep only folders git ignores, so nothing tracked or untracked-but-wanted is touched.
  const ignored = tryGitInput(worktree, ["check-ignore", "--stdin"], candidates.map((c) => c.slice(worktree.length + 1) + "/").join("\n"));
  const set = new Set((ignored ?? "").split("\n").filter(Boolean).map((p) => join(worktree, p.replace(/\/$/, ""))));
  return candidates.filter((c) => set.has(c));
};
const tryGitInput = (cwd, args, input) => {
  try {
    return execFileSync("git", args, { cwd, input, encoding: "utf8", stdio: ["pipe", "pipe", "ignore"] }).trim();
  } catch (error) {
    return error.stdout?.toString().trim(); // check-ignore exits 1 when nothing matches
  }
};

const duKb = (paths) =>
  new Promise((done) => {
    if (paths.length === 0) return done(0);
    const child = spawn("du", ["-sk", ...paths], { stdio: ["ignore", "pipe", "ignore"] });
    let out = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.on("close", () => done(out.split("\n").reduce((sum, line) => sum + (parseInt(line, 10) || 0), 0)));
    child.on("error", () => done(0));
  });
const pool = async (items, size, work) => {
  let next = 0;
  await Promise.all(Array.from({ length: size }, async () => {
    while (next < items.length) {
      const item = items[next++];
      await work(item);
    }
  }));
};

// Everything that decides whether one worktree may be deleted.
const inspect = (wt, cwds, idleDays) => {
  const info = { ...wt, tool: toolOf(wt.path), reasons: [] };
  if (wt.isMain) return { ...info, status: "main", reasons: ["the main checkout, never removed"] };
  if (wt.prunable) return { ...info, status: "prunable", reasons: [`folder is gone; run \`git -C ${tildify(wt.repo)} worktree prune\``] };
  const gitDir = tryGit(wt.path, ["rev-parse", "--path-format=absolute", "--git-dir"]);
  info.lastActive = Math.max(mtime(join(gitDir ?? "", "index")), mtime(join(gitDir ?? "", "logs", "HEAD")), mtime(join(gitDir ?? "", "HEAD")));
  const status = tryGit(wt.path, ["status", "--porcelain", "--untracked-files=normal"]);
  if (status === undefined) info.reasons.push("git status failed");
  else if (status) info.reasons.push(`${status.split("\n").length} uncommitted changes`);
  const hasRemote = Boolean(tryGit(wt.path, ["remote"]));
  const unpushed = tryGit(wt.path, ["rev-list", "--count", "HEAD", "--not", "--remotes"]);
  if (!hasRemote) info.reasons.push("repository has no remote");
  else if (unpushed === undefined) info.reasons.push("could not compare with remotes");
  else if (unpushed !== "0") info.reasons.push(`${unpushed} commits on no remote`);
  if (wt.locked) info.reasons.push("locked");
  const idle = (Date.now() - info.lastActive) / 86400000;
  if (idle < idleDays) info.reasons.push(`used ${formatAge(info.lastActive)}${idle < 1 ? "" : " ago"}, under ${idleDays} days idle`);
  if (!cwds) info.reasons.push("lsof unavailable, can't tell if it's in use");
  else {
    const users = [...new Set(cwds.filter((c) => isInside(real(c.path), wt.path)).map((c) => c.command))];
    if (users.length) info.reasons.push(`in use by ${users.join(", ")}`);
  }
  // Ignored files that aren't build output (.env, local config) go with the folder. Say so.
  const ignored = (tryGit(wt.path, ["ls-files", "--others", "--ignored", "--exclude-standard", "--directory"]) ?? "")
    .split("\n")
    .filter((p) => p && !p.split("/").some((part) => TRIMMABLE.has(part) || JUNK.has(part)));
  if (ignored.length) {
    info.ignored = ignored;
    info.notes = [`ignored files would go too: ${ignored.slice(0, 4).join(", ")}${ignored.length > 4 ? ` +${ignored.length - 4}` : ""}`];
  }
  return { ...info, status: info.reasons.length ? "keep" : "removable" };
};

const collect = (roots) => {
  const folders = findGitFolders(roots);
  const repos = new Set();
  const orphans = [];
  for (const folder of folders) {
    const repo = mainRepoOf(folder);
    if (repo) repos.add(repo);
    else if (statSync(join(folder, ".git")).isFile()) orphans.push(real(folder));
  }
  const worktrees = new Map();
  for (const repo of repos) for (const wt of listWorktrees(repo)) worktrees.set(wt.path, { ...wt, repo });
  return { worktrees: [...worktrees.values()], orphans };
};

const formatSize = (kb) => (kb >= 1048576 ? `${(kb / 1048576).toFixed(1)}G` : kb >= 1024 ? `${Math.round(kb / 1024)}M` : `${kb}K`);
const formatAge = (ms) => {
  if (!ms) return "";
  const days = Math.floor((Date.now() - ms) / 86400000);
  return days < 1 ? "today" : `${days}d`;
};
const tildify = (p) => (p.startsWith(HOME) ? "~" + p.slice(HOME.length) : p);

// Pulls `--idle-days N` out of the arguments. 0 turns the check off.
const takeIdleDays = (args) => {
  const index = args.indexOf("--idle-days");
  if (index < 0) return 3;
  const days = Number(args[index + 1]);
  if (!Number.isFinite(days) || days < 0) throw new Error("--idle-days takes a number of days");
  args.splice(index, 2);
  return days;
};

const scan = async (args) => {
  const idleDays = takeIdleDays(args);
  const json = args.includes("--json");
  const sizes = !args.includes("--no-size");
  const given = args.filter((a) => !a.startsWith("--")).map((a) => resolve(a));
  const roots = [...new Set((given.length ? given : DEFAULT_ROOTS.filter(existsSync)).map(real))];
  const { worktrees, orphans } = collect(roots);
  const cwds = processCwds();
  const rows = worktrees.filter((wt) => !wt.isMain).map((wt) => inspect(wt, cwds, idleDays));
  for (const path of orphans) {
    rows.push({ path, tool: toolOf(path), status: "orphan", branch: "", reasons: ["its repository is gone; check by hand"], lastActive: mtime(path) });
  }
  if (sizes) {
    await pool(rows.filter((r) => existsSync(r.path)), 6, async (row) => {
      row.trimmable = row.status === "orphan" ? [] : findTrimmable(row.path);
      [row.sizeKb, row.trimKb] = await Promise.all([duKb([row.path]), duKb(row.trimmable)]);
    });
  }
  const order = { removable: 0, prunable: 1, keep: 2, orphan: 3 };
  rows.sort((a, b) => order[a.status] - order[b.status] || (b.sizeKb ?? 0) - (a.sizeKb ?? 0));

  if (json) {
    console.log(JSON.stringify({ roots, worktrees: rows }, null, 2));
    return 0;
  }
  console.log(`Scanned ${roots.map(tildify).join(", ")}\n`);
  if (rows.length === 0) {
    console.log("No linked worktrees found.");
    return 0;
  }
  const table = rows.map((r) => [
    r.status.toUpperCase(),
    r.sizeKb === undefined ? "" : formatSize(r.sizeKb),
    r.trimKb ? formatSize(r.trimKb) : "",
    formatAge(r.lastActive),
    r.tool,
    r.branch,
    tildify(r.path),
    [...r.reasons, ...(r.notes ?? [])].join("; "),
  ]);
  const head = ["STATUS", "SIZE", "TRIM", "IDLE", "TOOL", "BRANCH", "PATH", "WHY / NOTES"];
  const widths = head.map((h, i) => Math.min(48, Math.max(h.length, ...table.map((row) => row[i].length))));
  const line = (cells) => cells.map((c, i) => (i === cells.length - 1 ? c : c.padEnd(widths[i]))).join("  ").trimEnd();
  console.log(line(head));
  for (const row of table) console.log(line(row));
  if (sizes) {
    const sum = (status, key) => rows.filter((r) => status.includes(r.status)).reduce((s, r) => s + (r[key] ?? 0), 0);
    console.log(`\nRemoving every REMOVABLE worktree frees ${formatSize(sum(["removable"], "sizeKb"))}.`);
    console.log(`Trimming the KEEP worktrees frees ${formatSize(sum(["keep"], "trimKb"))} more, keeping their code.`);
  }
  return 0;
};

// Find a worktree path among everything git knows about, by re-scanning from the path itself.
const locate = (input) => {
  const path = real(resolve(input));
  if (!existsSync(path)) {
    return undefined;
  }
  const repo = mainRepoOf(path);
  if (!repo) return { path, status: "orphan", reasons: ["its repository is gone; check by hand"] };
  const wt = listWorktrees(repo).find((w) => w.path === path);
  if (!wt) return { path, status: "not-a-worktree", reasons: ["not the root of a linked worktree"] };
  return { ...wt, repo };
};

const remove = (paths) => {
  const idleDays = takeIdleDays(paths);
  const cwds = processCwds();
  let failed = 0;
  for (const input of paths) {
    const found = locate(input);
    if (!found) {
      console.log(`SKIP     ${input}  no such folder (to drop a stale entry, run \`git worktree prune\` in its repository)`);
      failed++;
      continue;
    }
    const row = found.repo ? inspect(found, cwds, idleDays) : found;
    if (row.status !== "removable") {
      console.log(`REFUSED  ${tildify(row.path)}  ${row.status}: ${row.reasons.join("; ")}`);
      failed++;
      continue;
    }
    try {
      git(found.repo, ["worktree", "remove", row.path]);
      console.log(`REMOVED  ${tildify(row.path)}  (branch ${row.branch} kept${row.ignored ? `; deleted ignored ${row.ignored.join(", ")}` : ""})`);
    } catch (error) {
      console.log(`FAILED   ${tildify(row.path)}  ${error.stderr?.toString().trim() || error.message}`);
      failed++;
    }
  }
  return failed ? 1 : 0;
};

const trim = async (paths) => {
  const cwds = processCwds();
  let failed = 0;
  for (const input of paths) {
    const path = real(resolve(input));
    if (!existsSync(path) || !mainRepoOf(path)) {
      console.log(`REFUSED  ${input}  not inside a git repository`);
      failed++;
      continue;
    }
    const users = cwds?.filter((c) => isInside(real(c.path), path)).map((c) => c.command);
    if (!cwds || users.length) {
      console.log(`REFUSED  ${tildify(path)}  ${cwds ? `in use by ${[...new Set(users)].join(", ")}` : "lsof unavailable"}`);
      failed++;
      continue;
    }
    const folders = findTrimmable(path);
    const kb = await duKb(folders);
    for (const folder of folders) rmSync(folder, { recursive: true, force: true });
    console.log(`TRIMMED  ${tildify(path)}  ${formatSize(kb)} in ${folders.length} folders${folders.length ? ": " + [...new Set(folders.map((f) => basename(f)))].join(", ") : ""}`);
  }
  return failed ? 1 : 0;
};

const [command, ...rest] = process.argv.slice(2);
const usage = "usage: node worktrees.mjs scan [roots...] [--idle-days N] [--json] [--no-size] | remove [--idle-days N] <path...> | trim <path...>";
if (command === "scan") process.exitCode = await scan(rest);
else if ((command === "remove" || command === "trim") && rest.length) {
  process.exitCode = command === "remove" ? remove(rest) : await trim(rest);
} else {
  console.error(usage);
  process.exitCode = 2;
}
