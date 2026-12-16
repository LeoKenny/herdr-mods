import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BUNDLE_ASSET, BUNDLE_LIMIT, bundleHeader, VERSION } from "../src/version.ts";
import { run } from "./cli.ts";

const MAIN = "refs/heads/main";
const BUNDLE = `mods/git/${BUNDLE_ASSET}`;
const SEMVER_TAG = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
interface ReleaseInfo {
  body: string;
  isDraft: boolean;
  isPrerelease: boolean;
}

function capture(args: string[]) {
  return Bun.spawnSync(args, { stdout: "pipe", stderr: "pipe" });
}

function git(...args: string[]): string {
  const result = capture(["git", ...args]);
  if (result.exitCode !== 0) throw new Error(result.stderr.toString().trim() || `git ${args[0]} failed.`);
  return result.stdout.toString().trim();
}

function checked(...args: string[]): void {
  const result = Bun.spawnSync(args, { stdout: "inherit", stderr: "inherit" });
  if (result.exitCode !== 0) throw new Error(`${args.join(" ")} failed.`);
}

function releaseInfo(repo: string, tag: string): ReleaseInfo | null {
  const result = capture(["gh", "release", "view", tag, "--repo", repo, "--json", "body,isDraft,isPrerelease"]);
  if (result.exitCode !== 0) return null;
  const release: unknown = JSON.parse(result.stdout.toString());
  if (
    typeof release !== "object" ||
    release === null ||
    !("body" in release) ||
    typeof release.body !== "string" ||
    !("isDraft" in release) ||
    typeof release.isDraft !== "boolean" ||
    !("isPrerelease" in release) ||
    typeof release.isPrerelease !== "boolean"
  ) {
    throw new Error(`GitHub returned unexpected release metadata for ${tag}.`);
  }
  return { body: release.body, isDraft: release.isDraft, isPrerelease: release.isPrerelease };
}

async function publish(repo: string, tag: string, marker: string, draft?: ReleaseInfo): Promise<void> {
  const note = `<!-- ${marker} -->`;
  if (draft && !draft.body.includes(note)) {
    throw new Error(`Cannot resume a release draft for ${tag} created for a different release commit.`);
  }
  const bundle = capture(["git", "show", `${tag}:${BUNDLE}`]);
  if (bundle.exitCode !== 0) throw new Error(bundle.stderr.toString().trim());
  const directory = await mkdtemp(join(tmpdir(), "herdr-git-release-"));
  try {
    const asset = join(directory, BUNDLE_ASSET);
    await Bun.write(asset, bundle.stdout);
    if (draft) {
      checked("gh", "release", "upload", tag, "--repo", repo, "--clobber", asset);
      checked("gh", "release", "edit", tag, "--repo", repo, "--draft=false", "--latest");
    } else {
      checked(
        "gh",
        "release",
        "create",
        tag,
        "--repo",
        repo,
        "--title",
        tag,
        "--verify-tag",
        "--generate-notes",
        "--notes",
        note,
        "--latest",
        asset,
      );
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function verifyFiles(version: string): Promise<void> {
  for (const path of ["RECIPE.md", "preview.png", "keys.json", BUNDLE, "mods/git/mod.json", "mods/git/git.svg"]) {
    const file = Bun.file(path);
    if (!(await file.exists()) || !file.size) throw new Error(`Missing or empty release file: ${path}`);
  }
  if (Bun.file("RECIPE.md").size > 64 * 1024) throw new Error("RECIPE.md exceeds the gallery's 64 KB limit.");
  const bundle = Bun.file(BUNDLE);
  if (bundle.size > BUNDLE_LIMIT || !(await bundle.text()).startsWith(bundleHeader(version))) {
    throw new Error(`${BUNDLE} must fit Herdr's file read limit and identify version v${version}.`);
  }
}

function verifyPreviousRelease(repo: string, tag: string, main: string): void {
  git("merge-base", "--is-ancestor", `${tag}^{commit}`, main);
  const release = releaseInfo(repo, tag);
  if (!release || release.isDraft || release.isPrerelease) {
    throw new Error(`${tag} has no published stable release. Re-run its original Release job.`);
  }
}

function verifyTarget(tag: string, sha: string, main: string, exists: boolean): void {
  if (git("rev-parse", "HEAD") !== sha || (!exists && main !== sha)) {
    throw new Error("main changed after dispatch. Start a new Release run from main.");
  }
  if (exists && git("rev-parse", `${tag}^{commit}`) !== sha) {
    throw new Error(`${tag} already points to another commit. Update VERSION before releasing.`);
  }
  if (git("status", "--porcelain")) throw new Error("The release checkout must be clean.");
  git("merge-base", "--is-ancestor", sha, main);
}

await run(async () => {
  const { GITHUB_REPOSITORY: repo, GITHUB_SHA: sha } = process.env;
  if (!repo || !sha) throw new Error("Run this script from the Release workflow.");
  const tag = `v${VERSION}`;
  if (!SEMVER_TAG.test(tag)) throw new Error("VERSION must be a stable major.minor.patch version.");

  git("fetch", "--prune", "origin", `+${MAIN}:refs/remotes/origin/main`, "+refs/tags/*:refs/tags/*");
  const main = git("rev-parse", "refs/remotes/origin/main");
  const latest = git("tag", "--sort=-version:refname")
    .split("\n")
    .find((name) => SEMVER_TAG.test(name));
  const exists = git("tag", "--list", tag) === tag;
  verifyTarget(tag, sha, main, exists);
  if (latest && latest !== tag) {
    if (Bun.semver.order(VERSION, latest.slice(1)) < 0) throw new Error(`${tag} precedes the latest tag ${latest}.`);
    verifyPreviousRelease(repo, latest, main);
  }
  const release = releaseInfo(repo, tag);
  if (release?.isPrerelease) throw new Error(`${tag} is already a prerelease.`);
  if (exists && release && !release.isDraft) {
    console.log(`${tag} is already published.`);
    return;
  }

  await verifyFiles(VERSION);
  checked("bun", "run", "ci");
  if (!exists) {
    git("tag", tag, sha);
    git("push", "origin", `refs/tags/${tag}`);
  }
  await publish(repo, tag, `Release commit: ${sha}`, release ?? undefined);
});
