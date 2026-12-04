import fs from "node:fs/promises";
import path from "node:path";
import { bundleReferences } from "./bundle-references.mjs";

const BUNDLE_REFERENCES_FOR = { "stripe-projects": ["claude"] };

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
    const file = prefix + entry.name;
    const location = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      for (const [name, content] of await readFiles(location, file + "/"))
        files.set(name, content);
    } else {
      files.set(file, await fs.readFile(location, "utf8"));
    }
  }
  return files;
}

export async function syncBundledReferences({
  skillsDir,
  pluginSkillsDir,
  fetch,
  bundleReferencesFor = BUNDLE_REFERENCES_FOR,
}) {
  const preamble = await fs.readFile(
    new URL("./reference-preamble.md", import.meta.url),
    "utf8"
  );
  for (const [skill, providers] of Object.entries(bundleReferencesFor)) {
    if (!providers.includes("claude")) continue;
    const source = await readFiles(path.join(skillsDir, skill));
    if (!source.size) continue;
    const bundled = await bundleReferences(source, { preamble, fetch });
    for (const [file, content] of bundled) {
      const destination = path.join(pluginSkillsDir, skill, file);
      await fs.mkdir(path.dirname(destination), { recursive: true });
      await fs.writeFile(destination, content, "utf8");
    }
  }
}
