const fs = require("node:fs/promises");
const path = require("node:path");
const fetchers = require("./fetch.js");

const BASE_URL = "https://docs.stripe.com/.well-known/skills";
const REPO_ROOT = path.join(__dirname, "..");
const PRESERVE_FILES = new Set(["README.md", ".gitkeep"]);
const OMIT_FILES = new Set(["metadata.yaml"]);

const BUNDLE_REFERENCES_FOR = { "stripe-projects": ["claude"] };

const OUTPUTS = [
  { name: "canonical", dir: "skills", versions: [] },
  {
    name: "claude",
    dir: "providers/claude/plugin/skills",
    versions: [
      ".claude-plugin/marketplace.json",
      "providers/claude/plugin/.claude-plugin/plugin.json",
    ],
  },
  {
    name: "cursor",
    dir: "providers/cursor/plugin/skills",
    versions: [
      ".cursor-plugin/marketplace.json",
      "providers/cursor/plugin/.cursor-plugin/plugin.json",
    ],
  },
  {
    name: "grok",
    dir: "providers/grok/plugin/skills",
    versions: [
      ".grok-plugin/marketplace.json",
      "providers/grok/plugin/.grok-plugin/plugin.json",
    ],
  },
  {
    name: "agent-plugins",
    dir: "providers/agent-plugins/plugin/skills",
    versions: ["providers/agent-plugins/plugin/plugin.json"],
  },
  {
    name: "antigravity",
    dir: "providers/antigravity/plugin/skills",
    versions: ["providers/antigravity/plugin/plugin.json"],
  },
  {
    name: "gemini",
    dir: "providers/gemini/plugin/skills",
    versions: ["providers/gemini/plugin/.gemini-plugin/plugin.json"],
  },
];

async function readFiles(dir, prefix = "") {
  const files = new Map();
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return files;
    throw error;
  }
  for (const entry of entries) {
    if (!prefix && PRESERVE_FILES.has(entry.name)) continue;
    const relative = prefix + entry.name;
    if (entry.isDirectory()) {
      for (const [file, content] of await readFiles(
        path.join(dir, entry.name),
        `${relative}/`,
      )) {
        files.set(file, content);
      }
    } else {
      files.set(
        relative,
        await fs.readFile(path.join(dir, entry.name), "utf8"),
      );
    }
  }
  return files;
}

const bumpVersion = (version, type) => {
  const [major, minor, patch] = version.split(".").map(Number);
  return type === "minor"
    ? `${major}.${minor + 1}.0`
    : `${major}.${minor}.${patch + 1}`;
};

function updatedVersion(raw, bumpType, skills) {
  const content = JSON.parse(raw);
  if (content.version) content.version = bumpVersion(content.version, bumpType);
  for (const plugin of content.plugins || []) {
    if (plugin.version) plugin.version = bumpVersion(plugin.version, bumpType);
  }
  if (Array.isArray(content.skills)) {
    content.skills = skills
      .map(({ name }) => `./skills/${name}/SKILL.md`)
      .sort();
  }
  return JSON.stringify(content, null, 2) + "\n";
}

async function syncSkills({
  rootDir = REPO_ROOT,
  fetchText = fetchers.fetchText,
  fetchMarkdown = fetchers.fetchMarkdown,
} = {}) {
  const { bundleReferences } = await import("./bundle-references.mjs");
  const manifest = JSON.parse(await fetchText(`${BASE_URL}/index.json`));
  const skills = manifest.skills;
  const sources = new Map();
  for (const skill of skills) {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(skill.name))
      throw new Error(`Invalid skill name: ${skill.name}`);
    const files = new Map();
    for (const file of skill.files.filter((name) => !OMIT_FILES.has(name))) {
      if (
        file
          .split("/")
          .some(
            (part) =>
              !part || part === "." || part === ".." || part.includes("\\"),
          )
      ) {
        throw new Error(`Invalid skill resource path: ${file}`);
      }
      files.set(file, await fetchText(`${BASE_URL}/${skill.name}/${file}`));
    }
    sources.set(skill.name, files);
  }
  const preamble = await fs.readFile(
    path.join(rootDir, "scripts/reference-preamble.md"),
    "utf8",
  );
  const changes = [];
  const versionUpdates = new Map();
  for (const output of OUTPUTS) {
    const files = new Map();
    for (const [name, source] of sources) {
      const rendered = BUNDLE_REFERENCES_FOR[name]?.includes(output.name)
        ? await bundleReferences(source, { preamble, fetchMarkdown })
        : source;
      for (const [file, content] of rendered)
        files.set(`${name}/${file}`, content);
    }
    const dir = path.join(rootDir, output.dir);
    const previous = await readFiles(dir);
    if (
      previous.size === files.size &&
      [...files].every(([file, content]) => previous.get(file) === content)
    )
      continue;
    const oldSkills = new Set(
      [...previous.keys()].filter((file) => /^[^/]+\/SKILL\.md$/.test(file)),
    );
    const newSkills = [...files.keys()].filter((file) =>
      /^[^/]+\/SKILL\.md$/.test(file),
    );
    const bumpType =
      oldSkills.size !== newSkills.length ||
      newSkills.some((file) => !oldSkills.has(file))
        ? "minor"
        : "patch";
    for (const file of output.versions) {
      const raw = await fs.readFile(path.join(rootDir, file), "utf8");
      versionUpdates.set(file, updatedVersion(raw, bumpType, skills));
    }
    changes.push({ output, dir, files, bumpType });
  }
  for (const { dir, files } of changes) {
    await fs.mkdir(dir, { recursive: true });
    for (const entry of await fs.readdir(dir)) {
      if (!PRESERVE_FILES.has(entry))
        await fs.rm(path.join(dir, entry), { recursive: true, force: true });
    }
    for (const [file, content] of files) {
      const destination = path.join(dir, file);
      await fs.mkdir(path.dirname(destination), { recursive: true });
      await fs.writeFile(destination, content, "utf8");
    }
  }
  for (const [file, content] of versionUpdates) {
    await fs.writeFile(path.join(rootDir, file), content, "utf8");
  }
  return changes.map(({ output, files, bumpType }) => ({
    provider: output.name,
    fileCount: files.size,
    bumpType: output.versions.length ? bumpType : undefined,
  }));
}

if (require.main === module) {
  syncSkills()
    .then((changes) => {
      if (!changes.length)
        console.log("No skill or bundled-reference changes detected");
      for (const { provider, fileCount, bumpType } of changes) {
        console.log(
          `Synced ${provider}: ${fileCount} files${bumpType ? ` (${bumpType} version bump)` : ""}`,
        );
      }
    })
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
}

module.exports = { syncSkills };
