import assert from "node:assert/strict";
import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { fetchResource } from "../../scripts/fetch.js";

const require = createRequire(import.meta.url);
const repo = fileURLToPath(new URL("../../", import.meta.url));
const catalog = "https://docs.stripe.com/.well-known/skills/";
const name = "other-skill";
const files = ["SKILL.md", "references/setup.md"];
const claude = "providers/claude/plugin";
const claudeSkill = `${claude}/skills/${name}`;
const reference = `${claudeSkill}/references/projects/mcp.md`;
const claudeManifests = [
  ".claude-plugin/marketplace.json",
  `${claude}/.claude-plugin/plugin.json`,
];
const geminiManifest = "providers/gemini/plugin/.gemini-plugin/plugin.json";
const manifests = [
  ...claudeManifests,
  ".cursor-plugin/marketplace.json",
  "providers/cursor/plugin/.cursor-plugin/plugin.json",
  ".grok-plugin/marketplace.json",
  "providers/grok/plugin/.grok-plugin/plugin.json",
  "providers/agent-plugins/plugin/plugin.json",
  "providers/antigravity/plugin/plugin.json",
  geminiManifest,
];

test("syncs opted-in providers and versions their reference refreshes independently", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "stripe-ai-sync-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  execFileSync("git", [
    "clone",
    "--quiet",
    "--local",
    "--no-hardlinks",
    repo,
    root,
  ]);
  // Run the current scripts in the checkout, including any uncommitted edits.
  for (const file of [
    "sync.js",
    "sync-bundled-references.mjs",
    "bundle-references.mjs",
    "fetch.js",
    "reference-preamble.md",
  ]) {
    await copyFile(
      path.join(repo, "scripts", file),
      path.join(root, "scripts", file)
    );
  }
  const git = (...args) =>
    execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).trim();
  const outputs = ["skills", "providers", ...manifests];
  const commit = () => {
    git("add", "--", ...outputs);
    git(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "-qm",
      "Commit sync outputs"
    );
  };
  const read = (file) => readFile(path.join(root, file), "utf8");
  const versions = () =>
    Promise.all(
      manifests.map(async (file) => {
        const manifest = JSON.parse(await read(file));
        return manifest.version ?? manifest.plugins[0].version;
      })
    );
  const assertVersions = async (before, bump) => {
    const after = await versions();
    for (const [i, file] of manifests.entries()) {
      const [major, minor, patch] = before[i].split(".").map(Number);
      const change = bump(file);
      const expected =
        change === "minor"
          ? `${major}.${minor + 1}.0`
          : change === "patch"
          ? `${major}.${minor}.${patch + 1}`
          : before[i];
      assert.equal(after[i], expected, file);
    }
  };

  const sources = new Map([
    ["index.json", JSON.stringify({ skills: [{ name, files }] })],
  ]);
  for (const file of files) {
    sources.set(
      `${name}/${file}`,
      await readFile(
        new URL(`./sync-fixtures/${name}/${file}`, import.meta.url),
        "utf8"
      )
    );
  }
  const { run } = require(path.join(root, "scripts/sync.js"));
  const providers = ["claude"];
  const refresh = (fetchDoc = fetchResource) =>
    run({
      bundleReferencesFor: { [name]: providers },
      fetch: (url) => {
        if (!url.startsWith(catalog)) return fetchDoc(url);
        const text = sources.get(url.slice(catalog.length));
        assert.notEqual(text, undefined, url);
        return { text, url };
      },
    });
  const source = sources.get(`${name}/SKILL.md`);
  const checkReference = async () => {
    const preamble = (await read("scripts/reference-preamble.md")).trim();
    const header = preamble.replaceAll(
      "{{source_url}}",
      "https://docs.stripe.com/projects/mcp.md"
    );
    assert.ok((await read(reference)).startsWith(header + "\n\n"));
  };

  const initial = await versions();
  await refresh();
  await assertVersions(initial, () => "minor");
  assert.deepEqual(JSON.parse(await read(geminiManifest)).skills, [
    `./skills/${name}/SKILL.md`,
  ]);
  for (const dir of [
    "skills",
    ...manifests
      .filter(
        (file) => file.startsWith("providers/") && !file.startsWith(claude)
      )
      .map((file) => file.split("/").slice(0, 3).join("/") + "/skills"),
  ]) {
    assert.equal(await read(`${dir}/${name}/SKILL.md`), source);
    await assert.rejects(read(`${dir}/${name}/references/projects/mcp.md`), {
      code: "ENOENT",
    });
  }
  assert.ok(
    (await read(`${claudeSkill}/SKILL.md`)).includes(
      "(references/projects/mcp.md)"
    )
  );
  await checkReference();
  commit();

  await refresh();
  assert.equal(git("status", "--porcelain", "--", ...outputs), "");

  // Replace a committed stale snapshot even though the canonical skill is unchanged.
  const stale = "Stale snapshot\n";
  await writeFile(path.join(root, reference), stale);
  commit();
  const beforeDocs = await versions();
  await refresh();
  await checkReference();
  await assertVersions(
    beforeDocs,
    (file) => claudeManifests.includes(file) && "patch"
  );
  commit();

  const beforePreamble = await versions();
  await writeFile(
    path.join(root, "scripts/reference-preamble.md"),
    "> Updated preamble\n"
  );
  await refresh();
  await checkReference();
  await assertVersions(
    beforePreamble,
    (file) => claudeManifests.includes(file) && "patch"
  );
  commit();

  // Opt another provider in through configuration alone.
  providers.push("gemini");
  const geminiSkill = `providers/gemini/plugin/skills/${name}`;
  const geminiReference = `${geminiSkill}/references/projects/mcp.md`;
  const beforeGemini = await versions();
  await refresh();
  assert.equal(await read(geminiReference), await read(reference));
  assert.equal(
    await read(`${geminiSkill}/SKILL.md`),
    await read(`${claudeSkill}/SKILL.md`)
  );
  await assertVersions(beforeGemini, (file) => file === geminiManifest && "patch");
  commit();

  await refresh();
  assert.equal(git("status", "--porcelain", "--", ...outputs), "");

  await writeFile(path.join(root, geminiReference), stale);
  commit();
  const beforeGeminiDocs = await versions();
  await refresh();
  assert.equal(await read(geminiReference), await read(reference));
  await assertVersions(
    beforeGeminiDocs,
    (file) => file === geminiManifest && "patch"
  );
  commit();

  const beforeSource = await versions();
  sources.set(
    `${name}/SKILL.md`,
    source.replace(
      "https://docs.stripe.com/projects/mcp.md",
      "https://docs.stripe.com/checkout/quickstart"
    )
  );
  await assert.rejects(
    refresh(() => {
      throw new Error("Docs unavailable");
    }),
    /Docs unavailable/
  );
  await assertVersions(beforeSource, () => undefined);

  await refresh();
  await assert.rejects(read(reference), { code: "ENOENT" });
  await assert.rejects(read(geminiReference), { code: "ENOENT" });
  await assertVersions(beforeSource, () => "patch");
});
