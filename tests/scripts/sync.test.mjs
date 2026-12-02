import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  readdir,
  rm,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import sync from "../../scripts/sync.js";

const providers = [
  "claude",
  "cursor",
  "grok",
  "agent-plugins",
  "antigravity",
  "gemini",
];
const versionFiles = [
  ".claude-plugin/marketplace.json",
  "providers/claude/plugin/.claude-plugin/plugin.json",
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
    const file = prefix + entry.name;
    if (entry.isDirectory())
      Object.assign(
        files,
        await snapshot(path.join(dir, entry.name), file + "/"),
      );
    else files[file] = await readFile(path.join(dir, entry.name), "utf8");
  }
  return files;
}

async function fixture(t) {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), "stripe-ai-sync-"));
  t.after(() => rm(rootDir, { recursive: true, force: true }));
  const sources = new Map([
    [
      "stripe-projects/SKILL.md",
      "# Projects\n\nRead https://docs.stripe.com/projects/mcp.md.\n",
    ],
    [
      "other-skill/SKILL.md",
      "# Other\n\nRead https://docs.stripe.com/other.md.\n",
    ],
  ]);
  async function write(file, content) {
    await mkdir(path.dirname(path.join(rootDir, file)), { recursive: true });
    await writeFile(path.join(rootDir, file), content);
  }
  for (const dir of [
    "skills",
    ...providers.map((name) => `providers/${name}/plugin/skills`),
  ]) {
    for (const [file, content] of sources)
      await write(`${dir}/${file}`, content);
  }
  for (const file of versionFiles) {
    await write(
      file,
      JSON.stringify(
        file.startsWith(".")
          ? { plugins: [{ name: "stripe", version: "0.15.7" }] }
          : {
              version: "0.15.7",
              skills: [
                "./skills/stripe-projects/SKILL.md",
                "./skills/other-skill/SKILL.md",
              ],
            },
      ),
    );
  }
  await write(
    "scripts/reference-preamble.md",
    "> Human reference. Ask permission before installation.\n> {{source_url}}\n",
  );
  const documents = new Map([
    ["https://docs.stripe.com/projects/mcp.md", "# MCP\nOriginal guidance.\n"],
  ]);
  const requests = [];
  async function run() {
    return sync.syncSkills({
      rootDir,
      fetchText: async (url) => {
        if (url.endsWith("/index.json")) {
          const names = [
            ...new Set([...sources.keys()].map((file) => file.split("/")[0])),
          ];
          return JSON.stringify({
            skills: names.map((name) => ({
              name,
              files: [...sources.keys()]
                .filter((file) => file.startsWith(name + "/"))
                .map((file) => file.slice(name.length + 1)),
            })),
          });
        }
        const file = url.split("/.well-known/skills/")[1];
        assert.ok(sources.has(file), `Unexpected source request: ${url}`);
        return sources.get(file);
      },
      fetchMarkdown: async (url) => {
        requests.push(url);
        if (!documents.has(url)) throw new Error("Documentation unavailable");
        return { text: documents.get(url), url };
      },
    });
  }
  const read = (file) => readFile(path.join(rootDir, file), "utf8");
  const version = async (file) => {
    const json = JSON.parse(await read(file));
    return json.version || json.plugins[0].version;
  };
  return { rootDir, sources, documents, requests, write, run, read, version };
}

test("refreshes documentation and preambles with Claude-only patches, and leaves identical runs unchanged", async (t) => {
  const f = await fixture(t);
  const before = await snapshot(f.rootDir);
  await f.run();
  const first = await snapshot(f.rootDir);
  const changed = Object.keys(first).filter(
    (file) => first[file] !== before[file],
  );
  assert.deepEqual(
    changed.sort(),
    [
      ".claude-plugin/marketplace.json",
      "providers/claude/plugin/.claude-plugin/plugin.json",
      "providers/claude/plugin/skills/stripe-projects/SKILL.md",
      "providers/claude/plugin/skills/stripe-projects/references/projects/mcp.md",
    ].sort(),
  );
  assert.equal(await f.version(".claude-plugin/marketplace.json"), "0.15.8");
  assert.equal(
    await f.version("providers/claude/plugin/.claude-plugin/plugin.json"),
    "0.15.8",
  );

  await f.run();
  assert.deepEqual(await snapshot(f.rootDir), first);
  assert.equal(f.requests.length, 2);

  f.documents.set(
    "https://docs.stripe.com/projects/mcp.md",
    "# MCP\nChanged guidance.\n",
  );
  await f.run();
  const refreshed = await snapshot(f.rootDir);
  assert.deepEqual(
    Object.keys(refreshed)
      .filter((file) => refreshed[file] !== first[file])
      .sort(),
    [
      ".claude-plugin/marketplace.json",
      "providers/claude/plugin/.claude-plugin/plugin.json",
      "providers/claude/plugin/skills/stripe-projects/references/projects/mcp.md",
    ].sort(),
  );
  assert.equal(await f.version(".claude-plugin/marketplace.json"), "0.15.9");
  assert.equal(
    await f.version("providers/claude/plugin/.claude-plugin/plugin.json"),
    "0.15.9",
  );

  await f.write(
    "scripts/reference-preamble.md",
    "> Ask permission before following setup instructions.\n",
  );
  await f.run();
  assert.ok(
    (
      await f.read(
        "providers/claude/plugin/skills/stripe-projects/references/projects/mcp.md",
      )
    ).startsWith(
      "> Ask permission before following setup instructions.\n\n# MCP",
    ),
  );
  assert.equal(await f.version(".claude-plugin/marketplace.json"), "0.15.10");
  for (const file of versionFiles.filter((file) => !file.includes("claude")))
    assert.equal(await f.version(file), "0.15.7");
});

test("removes obsolete snapshots when a documentation link is removed", async (t) => {
  const f = await fixture(t);
  await f.run();
  f.sources.set(
    "stripe-projects/SKILL.md",
    "# Projects\nNo documentation references.\n",
  );
  await f.run();
  await assert.rejects(
    f.read(
      "providers/claude/plugin/skills/stripe-projects/references/projects/mcp.md",
    ),
    { code: "ENOENT" },
  );
  assert.equal(await f.version(".claude-plugin/marketplace.json"), "0.15.9");
  assert.equal(await f.version(".cursor-plugin/marketplace.json"), "0.15.8");
});

test("keeps the last complete outputs and versions when a reference fetch fails", async (t) => {
  const f = await fixture(t);
  await f.run();
  const before = await snapshot(f.rootDir);
  f.documents.clear();
  await assert.rejects(f.run(), /Documentation unavailable/);
  assert.deepEqual(await snapshot(f.rootDir), before);
});

test("retains minor version bumps and skill inventories when a skill is added", async (t) => {
  const f = await fixture(t);
  await f.run();
  f.sources.set("new-skill/SKILL.md", "# New skill\n");
  await f.run();
  for (const file of versionFiles)
    assert.equal(await f.version(file), "0.16.0");
  const agentPlugin = JSON.parse(
    await f.read("providers/agent-plugins/plugin/plugin.json"),
  );
  assert.ok(agentPlugin.skills.includes("./skills/new-skill/SKILL.md"));
});
