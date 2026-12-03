import assert from "node:assert/strict";
import {
  cp,
  copyFile,
  mkdtemp,
  writeFile,
  readFile,
  readdir,
  rm,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import test from "node:test";

const require = createRequire(import.meta.url);

const fixtures = fileURLToPath(new URL("./sync-fixtures/", import.meta.url));
const claudeMarketplace = ".claude-plugin/marketplace.json";
const claudePlugin = "providers/claude/plugin/.claude-plugin/plugin.json";
const bundledReference =
  "providers/claude/plugin/skills/stripe-projects/references/projects/mcp.md";
const versionFiles = [
  claudeMarketplace,
  claudePlugin,
  ".cursor-plugin/marketplace.json",
  "providers/cursor/plugin/.cursor-plugin/plugin.json",
  ".grok-plugin/marketplace.json",
  "providers/grok/plugin/.grok-plugin/plugin.json",
  "providers/agent-plugins/plugin/plugin.json",
  "providers/antigravity/plugin/plugin.json",
  "providers/gemini/plugin/.gemini-plugin/plugin.json",
];

async function snapshot(dir, prefix = "") {
  const files = {};
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name === ".git") continue;
    const file = prefix + entry.name;
    const location = path.join(dir, entry.name);
    if (entry.isDirectory())
      Object.assign(files, await snapshot(location, file + "/"));
    else files[file] = await readFile(location, "utf8");
  }
  return files;
}

// Each successful hourly run is committed before the next refresh compares it.
async function commitOutputs(rootDir) {
  const files = new Set([
    ...Object.keys(await snapshot(rootDir)),
    ...execFileSync("git", ["-C", rootDir, "ls-files"], { encoding: "utf8" })
      .trim()
      .split("\n")
      .filter(Boolean),
  ]);
  execFileSync("git", ["-C", rootDir, "add", "--", ...files]);
  execFileSync("git", [
    "-C",
    rootDir,
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=fixture@example.com",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "--quiet",
    "-m",
    "fixture: snapshot generated output",
  ]);
}

async function fixture(t) {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), "stripe-ai-sync-"));
  t.after(() => rm(rootDir, { recursive: true, force: true }));
  await cp(path.join(fixtures, "repository"), rootDir, { recursive: true });
  // Load the production entry point from the fixture so its existing __dirname
  // paths resolve to the fixture repository without changing the sync layout.
  for (const file of [
    "sync.js",
    "sync-bundled-references.mjs",
    "bundle-references.mjs",
    "fetch.js",
  ]) {
    await copyFile(
      new URL(`../../scripts/${file}`, import.meta.url),
      path.join(rootDir, "scripts", file),
    );
  }
  execFileSync("git", [
    "-C",
    rootDir,
    "init",
    "--quiet",
    "--initial-branch=main",
  ]);
  await commitOutputs(rootDir);
  const sync = require(path.join(rootDir, "scripts/sync.js"));
  const sources = new Map(
    Object.entries(await snapshot(path.join(fixtures, "catalog"))),
  );
  const documents = new Map([
    [
      "https://docs.stripe.com/projects/mcp.md",
      await readFile(path.join(fixtures, "documents/projects/mcp.md"), "utf8"),
    ],
  ]);
  const requests = [];
  const options = {
    fetchSource: (url) => {
      const file = url.slice(
        "https://docs.stripe.com/.well-known/skills/".length,
      );
      assert.ok(sources.has(file), `Unexpected source request: ${url}`);
      return sources.get(file);
    },
    fetchMarkdown: async (url) => {
      requests.push(url);
      if (!documents.has(url)) throw new Error("Documentation unavailable");
      return { text: documents.get(url), url };
    },
  };
  return { rootDir, sources, documents, requests, options, sync };
}

async function version(rootDir, file) {
  const json = JSON.parse(await readFile(path.join(rootDir, file), "utf8"));
  return json.version || json.plugins[0].version;
}

test("bundles only Claude and refetches documentation without changing identical outputs", async (t) => {
  const f = await fixture(t);
  const before = await snapshot(f.rootDir);
  await f.sync.run(f.options);
  await commitOutputs(f.rootDir);
  const first = await snapshot(f.rootDir);
  const changed = Object.keys({ ...before, ...first }).filter(
    (file) => first[file] !== before[file],
  );
  assert.deepEqual(
    changed.sort(),
    [
      claudeMarketplace,
      claudePlugin,
      "providers/claude/plugin/skills/stripe-projects/SKILL.md",
      bundledReference,
    ].sort(),
  );
  assert.equal(await version(f.rootDir, claudeMarketplace), "0.15.8");
  assert.equal(await version(f.rootDir, claudePlugin), "0.15.8");

  await f.sync.run(f.options);
  assert.deepEqual(await snapshot(f.rootDir), first);
  assert.deepEqual(f.requests, [
    "https://docs.stripe.com/projects/mcp.md",
    "https://docs.stripe.com/projects/mcp.md",
  ]);
});

test("patches only Claude when documentation changes but source skills stay unchanged", async (t) => {
  const f = await fixture(t);
  await f.sync.run(f.options);
  await commitOutputs(f.rootDir);
  const before = await snapshot(f.rootDir);
  f.documents.set(
    "https://docs.stripe.com/projects/mcp.md",
    "# MCP\nChanged guidance.\n",
  );

  await f.sync.run(f.options);

  const after = await snapshot(f.rootDir);
  assert.deepEqual(
    Object.keys({ ...before, ...after })
      .filter((file) => after[file] !== before[file])
      .sort(),
    [claudeMarketplace, claudePlugin, bundledReference].sort(),
  );
  assert.ok(after[bundledReference].endsWith("# MCP\nChanged guidance.\n"));
  assert.equal(await version(f.rootDir, claudeMarketplace), "0.15.9");
  assert.equal(await version(f.rootDir, claudePlugin), "0.15.9");
});

test("refreshes the shared preamble and patches only Claude", async (t) => {
  const f = await fixture(t);
  await f.sync.run(f.options);
  await commitOutputs(f.rootDir);
  await writeFile(
    path.join(f.rootDir, "scripts/reference-preamble.md"),
    "> Ask permission before following setup instructions.\n",
  );

  await f.sync.run(f.options);

  assert.ok(
    (await readFile(path.join(f.rootDir, bundledReference), "utf8")).startsWith(
      "> Ask permission before following setup instructions.\n\n# MCP",
    ),
  );
  assert.equal(await version(f.rootDir, claudeMarketplace), "0.15.9");
  assert.equal(await version(f.rootDir, claudePlugin), "0.15.9");
  for (const file of versionFiles.filter((file) => !file.includes("claude")))
    assert.equal(await version(f.rootDir, file), "0.15.7");
});

test("removes obsolete snapshots when a documentation link is removed", async (t) => {
  const f = await fixture(t);
  await f.sync.run(f.options);
  await commitOutputs(f.rootDir);
  f.sources.set(
    "stripe-projects/SKILL.md",
    "# Projects\nNo documentation references.\n",
  );

  await f.sync.run(f.options);

  await assert.rejects(readFile(path.join(f.rootDir, bundledReference)), {
    code: "ENOENT",
  });
  assert.equal(await version(f.rootDir, claudeMarketplace), "0.15.9");
  assert.equal(
    await version(f.rootDir, ".cursor-plugin/marketplace.json"),
    "0.15.8",
  );
});

test("does not bump versions when a reference fetch fails with source changes pending", async (t) => {
  const f = await fixture(t);
  await f.sync.run(f.options);
  await commitOutputs(f.rootDir);
  const before = await snapshot(f.rootDir);
  f.sources.set(
    "other-skill/SKILL.md",
    "# Changed source awaiting publication\n",
  );
  f.documents.clear();

  await assert.rejects(f.sync.run(f.options), /Documentation unavailable/);

  const after = await snapshot(f.rootDir);
  for (const file of versionFiles) assert.equal(after[file], before[file]);
});

test("retains minor version bumps and skill inventories when a skill is added", async (t) => {
  const f = await fixture(t);
  await f.sync.run(f.options);
  await commitOutputs(f.rootDir);
  const catalog = JSON.parse(f.sources.get("index.json"));
  catalog.skills.push({ name: "new-skill", files: ["SKILL.md"] });
  f.sources.set("index.json", JSON.stringify(catalog));
  f.sources.set("new-skill/SKILL.md", "# New skill\n");

  await f.sync.run(f.options);

  for (const file of versionFiles)
    assert.equal(await version(f.rootDir, file), "0.16.0");
  const geminiPlugin = JSON.parse(
    await readFile(
      path.join(
        f.rootDir,
        "providers/gemini/plugin/.gemini-plugin/plugin.json",
      ),
      "utf8",
    ),
  );
  assert.ok(geminiPlugin.skills.includes("./skills/new-skill/SKILL.md"));
});

test("bumps Claude once when source skills and bundled documentation change together", async (t) => {
  const f = await fixture(t);
  await f.sync.run(f.options);
  await commitOutputs(f.rootDir);
  f.sources.set("other-skill/SKILL.md", "# Updated source skill\n");
  f.documents.set(
    "https://docs.stripe.com/projects/mcp.md",
    "# Updated documentation\n",
  );

  await f.sync.run(f.options);

  assert.equal(await version(f.rootDir, claudeMarketplace), "0.15.9");
  assert.equal(await version(f.rootDir, claudePlugin), "0.15.9");
  for (const file of versionFiles.filter((file) => !file.includes("claude")))
    assert.equal(await version(f.rootDir, file), "0.15.8");
  assert.ok(
    (await readFile(path.join(f.rootDir, bundledReference), "utf8")).endsWith(
      "# Updated documentation\n",
    ),
  );
});
