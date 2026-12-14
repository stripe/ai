import fs from "node:fs/promises";
import path from "node:path";
import { bundleReferences, isAuthoredMarkdown } from "./bundle-references.mjs";

const BUNDLE_REFERENCES_FOR = { "stripe-projects": ["claude"] };

export async function syncBundledReferences({
  skills,
  skillsDir,
  pluginSkillsDirs,
  fetch,
  bundleReferencesFor = BUNDLE_REFERENCES_FOR,
}) {
  const preamble = await fs.readFile(
    new URL("./reference-preamble.md", import.meta.url),
    "utf8",
  );
  for (const [name, providers] of Object.entries(bundleReferencesFor)) {
    const destinations = pluginSkillsDirs.filter((dir) =>
      providers.some((provider) => dir.split(path.sep).includes(provider)),
    );
    if (!destinations.length) continue;
    const skill = skills.find((skill) => skill.name === name);
    if (!skill) continue;
    const source = new Map();
    for (const file of skill.files.filter(isAuthoredMarkdown)) {
      source.set(
        file,
        await fs.readFile(path.join(skillsDir, name, file), "utf8"),
      );
    }
    const bundled = await bundleReferences(source, { preamble, fetch });
    for (const [file, content] of bundled) {
      if (source.get(file) === content) continue;
      for (const dir of destinations) {
        const destination = path.join(dir, name, file);
        await fs.mkdir(path.dirname(destination), { recursive: true });
        await fs.writeFile(destination, content, "utf8");
      }
    }
  }
}
