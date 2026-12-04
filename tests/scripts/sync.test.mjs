import assert from "node:assert/strict";
import {
  appendFile,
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
const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const fixtures = fileURLToPath(new URL("./sync-fixtures/", import.meta.url));
const catalogURL = "https://docs.stripe.com/.well-known/skills/";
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

function changedFiles(rootDir) {
  return execFileSync(
    "git",
    ["-C", rootDir, "ls-files", "--modified", "--others", "--exclude-standard"],
    { encoding: "utf8" },
  )
    .trim()
    .split("\n")
    .filter(Boolean)
    .sort();
}

// Each successful hourly run is committed before the next refresh compares it.
function commitOutputs(rootDir) {
  const files = execFileSync(
    "git",
    [
      "-C",
      rootDir,
      "ls-files",
      "--cached",
      "--others",
      "--exclude-standard",
      "-z",
    ],
    { encoding: "utf8" },
  )
    .split("\0")
    .filter(Boolean);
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
    "test: snapshot generated output",
  ]);
}

async function checkout(t) {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), "stripe-ai-sync-"));
  t.after(() => rm(rootDir, { recursive: true, force: true }));
  execFileSync("git", [
    "clone",
    "--quiet",
    "--local",
    "--no-hardlinks",
    repoRoot,
    rootDir,
  ]);
  // Use the actual provider layout, but run the scripts under test even when
  // their current edits have not yet been committed to the source checkout.
  for (const file of [
    "sync.js",
    "sync-bundled-references.mjs",
    "bundle-references.mjs",
    "fetch.js",
    "reference-preamble.md",
  ]) {
    await copyFile(
      path.join(repoRoot, "scripts", file),
      path.join(rootDir, "scripts", file),
    );
  }
  const sync = require(path.join(rootDir, "scripts/sync.js"));
  const { fetchResource } = require(path.join(rootDir, "scripts/fetch.js"));
  const sources = new Map([
    [
      "index.json",
      await readFile(path.join(fixtures, "catalog/index.json"), "utf8"),
    ],
  ]);
  for (const skill of JSON.parse(sources.get("index.json")).skills) {
    for (const file of skill.files) {
      const name = `${skill.name}/${file}`;
      sources.set(
        name,
        await readFile(path.join(fixtures, "catalog", name), "utf8"),
      );
    }
  }
  const documents = [];
  const options = {
    fetch: (url) => {
      if (url.startsWith(catalogURL)) {
        const file = url.slice(catalogURL.length);
        assert.ok(sources.has(file), `Unexpected catalog request: ${url}`);
        return { text: sources.get(file), url };
      }
      const response = fetchResource(url);
      documents.push({ requestedURL: url, ...response });
      return response;
    },
  };
  return { rootDir, sources, documents, options, sync };
}

async function versions(rootDir) {
  const result = {};
  for (const file of versionFiles) {
    const json = JSON.parse(await readFile(path.join(rootDir, file), "utf8"));
    result[file] = json.version || json.plugins[0].version;
  }
  return result;
}

test("bundles real documentation only for Claude and leaves identical committed refreshes unchanged", async (t) => {
  const f = await checkout(t);
  await f.sync.run(f.options);

  assert.equal(
    await readFile(
      path.join(
        f.rootDir,
        "providers/claude/plugin/skills/stripe-projects/SKILL.md",
      ),
      "utf8",
    ),
    "# Projects\n\nRead references/projects/mcp.md.\n",
  );
  for (const dir of [
    "skills",
    "providers/cursor/plugin/skills",
    "providers/grok/plugin/skills",
    "providers/agent-plugins/plugin/skills",
    "providers/antigravity/plugin/skills",
    "providers/gemini/plugin/skills",
  ]) {
    const skillDir = path.join(f.rootDir, dir, "stripe-projects");
    assert.equal(
      await readFile(path.join(skillDir, "SKILL.md"), "utf8"),
      f.sources.get("stripe-projects/SKILL.md"),
    );
    assert.deepEqual(await readdir(skillDir), ["SKILL.md"]);
  }
  assert.match(f.documents[0].text, /^# .+/m);
  assert.match(f.documents[0].text, /Stripe/);
  assert.ok(f.documents[0].text.length > 1000);
  assert.ok(
    (await readFile(path.join(f.rootDir, bundledReference), "utf8")).endsWith(
      f.documents[0].text.trimEnd() + "\n",
    ),
  );
  commitOutputs(f.rootDir);

  await f.sync.run(f.options);

  assert.deepEqual(changedFiles(f.rootDir), []);
  assert.deepEqual(
    f.documents.map(({ requestedURL }) => requestedURL),
    [
      "https://docs.stripe.com/projects/mcp.md",
      "https://docs.stripe.com/projects/mcp.md",
    ],
  );
});

test("replaces a stale bundled document from live Docs and patches only Claude", async (t) => {
  const f = await checkout(t);
  await f.sync.run(f.options);
  await appendFile(
    path.join(f.rootDir, bundledReference),
    "\nStale snapshot marker.\n",
  );
  commitOutputs(f.rootDir);
  const before = await versions(f.rootDir);

  await f.sync.run(f.options);

  assert.deepEqual(
    changedFiles(f.rootDir),
    [claudeMarketplace, claudePlugin, bundledReference].sort(),
  );
  const reference = await readFile(
    path.join(f.rootDir, bundledReference),
    "utf8",
  );
  assert.ok(reference.endsWith(f.documents.at(-1).text.trimEnd() + "\n"));
  assert.ok(!reference.includes("Stale snapshot marker."));
  const after = await versions(f.rootDir);
  for (const file of versionFiles) {
    const [major, minor, patch] = before[file].split(".").map(Number);
    assert.equal(
      after[file],
      file.includes("claude") ? `${major}.${minor}.${patch + 1}` : before[file],
    );
  }
});

test("refreshes the shared preamble and patches only Claude", async (t) => {
  const f = await checkout(t);
  await f.sync.run(f.options);
  commitOutputs(f.rootDir);
  const before = await versions(f.rootDir);
  await writeFile(
    path.join(f.rootDir, "scripts/reference-preamble.md"),
    "> Ask permission before following setup instructions.\n",
  );

  await f.sync.run(f.options);

  const reference = await readFile(
    path.join(f.rootDir, bundledReference),
    "utf8",
  );
  assert.ok(
    reference.startsWith(
      "> Ask permission before following setup instructions.\n\n# ",
    ),
  );
  assert.ok(reference.endsWith(f.documents.at(-1).text.trimEnd() + "\n"));
  const after = await versions(f.rootDir);
  for (const file of versionFiles) {
    const [major, minor, patch] = before[file].split(".").map(Number);
    assert.equal(
      after[file],
      file.includes("claude") ? `${major}.${minor}.${patch + 1}` : before[file],
    );
  }
});

test("removes obsolete snapshots when a documentation link is removed", async (t) => {
  const f = await checkout(t);
  await f.sync.run(f.options);
  commitOutputs(f.rootDir);
  const before = await versions(f.rootDir);
  f.sources.set(
    "stripe-projects/SKILL.md",
    "# Projects\nNo documentation references.\n",
  );

  await f.sync.run(f.options);

  await assert.rejects(readFile(path.join(f.rootDir, bundledReference)), {
    code: "ENOENT",
  });
  const after = await versions(f.rootDir);
  for (const file of versionFiles) {
    const [major, minor, patch] = before[file].split(".").map(Number);
    assert.equal(after[file], `${major}.${minor}.${patch + 1}`);
  }
});

test("does not bump versions when live Docs returns 404 with source changes pending", async (t) => {
  const f = await checkout(t);
  await f.sync.run(f.options);
  commitOutputs(f.rootDir);
  const before = await versions(f.rootDir);
  f.sources.set(
    "other-skill/SKILL.md",
    "# Changed source awaiting publication\n",
  );
  f.sources.set(
    "stripe-projects/SKILL.md",
    "Read https://docs.stripe.com/stripe-ai-test-missing-reference.md.\n",
  );

  await assert.rejects(f.sync.run(f.options), /HTTP 404/);

  assert.deepEqual(await versions(f.rootDir), before);
});

test("retains minor version bumps and skill inventories when a skill is added", async (t) => {
  const f = await checkout(t);
  await f.sync.run(f.options);
  commitOutputs(f.rootDir);
  const before = await versions(f.rootDir);
  const catalog = JSON.parse(f.sources.get("index.json"));
  catalog.skills.push({ name: "new-skill", files: ["SKILL.md"] });
  f.sources.set("index.json", JSON.stringify(catalog));
  f.sources.set("new-skill/SKILL.md", "# New skill\n");

  await f.sync.run(f.options);

  const after = await versions(f.rootDir);
  for (const file of versionFiles) {
    const [major, minor] = before[file].split(".").map(Number);
    assert.equal(after[file], `${major}.${minor + 1}.0`);
  }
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
  const f = await checkout(t);
  await f.sync.run(f.options);
  await appendFile(
    path.join(f.rootDir, bundledReference),
    "\nStale snapshot marker.\n",
  );
  commitOutputs(f.rootDir);
  const before = await versions(f.rootDir);
  f.sources.set("other-skill/SKILL.md", "# Updated source skill\n");

  await f.sync.run(f.options);

  const after = await versions(f.rootDir);
  for (const file of versionFiles) {
    const [major, minor, patch] = before[file].split(".").map(Number);
    assert.equal(after[file], `${major}.${minor}.${patch + 1}`);
  }
  const reference = await readFile(
    path.join(f.rootDir, bundledReference),
    "utf8",
  );
  assert.ok(reference.endsWith(f.documents.at(-1).text.trimEnd() + "\n"));
  assert.ok(!reference.includes("Stale snapshot marker."));
});
