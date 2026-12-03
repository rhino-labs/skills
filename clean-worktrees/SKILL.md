---
name: clean-worktrees
description: Free disk space by cleaning up local git worktrees left behind by coding agents and tools (T3 Code, Conductor, Claude Code, Codex, Cursor) or by `git worktree add`. Scans for every linked worktree, shows its size, how long it has been idle and whether it is safe to delete (clean, every commit on a remote, not in use), removes only the safe ones, and can trim git-ignored dependency and build folders (node_modules, .next, dist, target…) from the worktrees that must stay. Use when the user wants to clean up, prune or delete worktrees, reclaim disk space from old agent checkouts, or asks what is taking up space in their worktree folders.
---

# Clean Worktrees

Agent tools make a worktree per task and rarely delete it. Each one carries its own `node_modules` and build output, so a few dozen can take tens of gigabytes. Most of that space comes back in two ways:

- **Remove** a worktree that holds nothing unique: no uncommitted changes, and every commit already on a remote.
- **Trim** a worktree that must stay: delete its git-ignored dependency and build folders, and keep the code. A reinstall brings them back.

`scripts/worktrees.mjs` makes every safety decision. It needs Node and git only.

```bash
node scripts/worktrees.mjs scan                          # read-only report
node scripts/worktrees.mjs scan ~/work --idle-days 7     # other roots, stricter idle rule
node scripts/worktrees.mjs remove <path> <path>          # re-checks each one first
node scripts/worktrees.mjs trim <path> <path>
```

## Rules

1. **Scan before anything is deleted, and get the user's go-ahead on the list.** Deleting is permanent. Show what will go and how much it frees, then wait for a yes.
2. **Delete only through the script.** `remove` checks each worktree again right before deleting it and refuses anything that isn't safe. Never use `rm -rf` or `git worktree remove --force` on a worktree the script refused. Tell the user why it was refused.
3. **Branches stay.** Removing a worktree leaves its branch, which costs almost nothing. Delete branches only if the user asks, and only with `git branch -d`, which refuses unmerged ones.

## Steps

1. **Scan.** Run `scan`. With no roots it searches the usual code folders (`~/Code`, `~/src`, `~/dev`, `~/Developer`, `~/projects`…) and the worktree folders of T3 Code, Conductor, Codex and Cursor. Claude Code's `.claude/worktrees` sit inside repositories, so they're found through those. If the user keeps repositories somewhere else, pass that folder as a root. A full scan measures every folder and can take a minute. Add `--no-size` for a quick look.

2. **Report.** Summarize the table, don't paste it: how many worktrees are REMOVABLE and the space they free, how much trimming the KEEP ones frees, and anything unusual. Group by tool and repository. The statuses:

   | Status | Meaning | Action |
   | --- | --- | --- |
   | REMOVABLE | Clean, all commits on a remote, unlocked, no process inside, idle at least `--idle-days` (default 3) | `remove` |
   | KEEP | Something would be lost or something is using it. WHY / NOTES says what | `trim` at most |
   | PRUNABLE | Git still lists it but the folder is gone | the `git worktree prune` command in its note |
   | ORPHAN | A worktree folder whose repository was deleted, so git can't check it | ask the user (see below) |

   Point out every note that says **ignored files would go too**. These are files like `.env.local` or `.dev.vars` that git doesn't track, and they're deleted with the worktree. Usually a copy exists in the main checkout. If it might not, check before removing.

3. **Ask, then act.** Offer the choices that fit, largest saving first: remove every REMOVABLE worktree, remove the ones idle longer than some number of days, trim the KEEP ones, or a hand-picked list. Run `remove` and `trim` with explicit paths. Report what each run freed, and every REFUSED line with its reason.

4. **Verify.** Run `scan --no-size` again, or `df -h ~`, and give the before and after.

## Edge cases

- **Kept for "N commits on no remote", but the user says the branch was merged.** Squash and rebase merges leave the branch's own commits on no remote. Check with `gh pr list --head <branch> --state merged`. If it was merged and the user confirms, run `git worktree remove <path>` from the main repository. That is the one case to step outside the script, and only for those paths.
- **A tool manages it** (the TOOL column). The tool's thread, workspace or session for that worktree loses its checkout. The tool may still list it, and reopening it may fail. If the tool has its own archive or delete action, mention it. The idle rule keeps recently used ones, so a session the user is still using is kept. Lower `--idle-days` only when the user asks.
- **ORPHAN.** The folder may hold the only copy of uncommitted work, and there's no git to ask. List its newest files (`ls -lt`) and let the user decide. If they say delete it, `rm -rf` that folder only.
- **In use.** A process's working directory is inside the worktree: a dev server, a shell, an agent. Ask the user to stop it, or leave the worktree. `trim` refuses these too, because deleting `node_modules` under a running server breaks it.
- **Trim scope.** `trim` deletes only folders named `node_modules`, `.next`, `.nuxt`, `.svelte-kit`, `.astro`, `.turbo`, `.output`, `.vercel`, `.wrangler`, `.expo`, `.parcel-cache`, `.vite`, `dist`, `build`, `out`, `coverage`, `target`, `.venv`, `venv`, `DerivedData`, `.build`, `Pods` or `.gradle`, and only when git reports them as ignored. A tracked `dist/` stays.
