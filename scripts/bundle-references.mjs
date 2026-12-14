import path from "node:path";
import { DOCUMENT_HOSTS, fetchResource } from "./fetch.js";

// Stop at whitespace, HTML/Markdown delimiters, quotes, or code backticks.
const URL_PATTERN = /https:\/\/[^\s<>"'`*]+/g;

export const isAuthoredMarkdown = (file) =>
  file === "SKILL.md" ||
  (file.startsWith("references/") && file.endsWith(".md"));

function documentTarget(value) {
  const url = new URL(value);
  if (!DOCUMENT_HOSTS.has(url.host)) return;
  let pathname = url.pathname.endsWith("/")
    ? url.pathname.slice(0, -1) || "/index"
    : url.pathname;
  if (path.posix.extname(pathname) && !pathname.endsWith(".md")) return;
  if (!pathname.endsWith(".md")) pathname += ".md";
  const file = path.posix.join("references", decodeURIComponent(pathname));
  if (!file.startsWith("references/"))
    throw new Error(`Documentation path escapes references: ${value}`);
  const fragment = url.hash;
  url.hash = "";
  url.pathname = pathname;
  return { url: url.href, file, fragment };
}

function splitFrontmatter(markdown) {
  // Preserve the opening YAML block; only scan the Markdown body for links.
  const frontmatter =
    markdown.match(/^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/)?.[0] || "";
  return { frontmatter, body: markdown.slice(frontmatter.length) };
}

function stripUrlPunctuation(value) {
  // A prose URL may end in punctuation or a Markdown link's closing parenthesis.
  return value.replace(/[.,;:!?)]+$/, "");
}

function replaceReferences(markdown, rewrite) {
  const { frontmatter, body } = splitFrontmatter(markdown);
  return (
    frontmatter +
    body.replace(URL_PATTERN, (match, offset) => {
      if (body.slice(offset - 5, offset) === "curl ") return match;
      const value = stripUrlPunctuation(match);
      const target = documentTarget(value);
      if (!target) return match;
      const replacement = rewrite(target);
      return replacement === undefined
        ? match
        : replacement + match.slice(value.length);
    })
  );
}

function collectReferenceTargets(authored) {
  const targets = new Map();
  for (const [, content] of authored) {
    replaceReferences(content, (target) => {
      targets.set(target.url, target);
    });
  }
  return targets;
}

function assignQueryVariantPaths(targets) {
  // Assign names after scanning every authored file, so later query variants
  // also rename references discovered in earlier files.
  const variants = new Map();
  for (const target of targets.values()) {
    const base = new URL(target.url);
    base.search = "";
    const group = variants.get(base.href) || [];
    group.push(target);
    variants.set(base.href, group);
  }
  for (const group of variants.values()) {
    if (group.length < 2) continue;
    for (const target of group) {
      const params = new URL(target.url).searchParams;
      if (!params.size) continue;
      params.sort();
      const suffix = [...params].flat().map(encodeURIComponent).join("-");
      target.file = `${target.file.slice(0, -3)}-with-${suffix}.md`;
    }
  }
}

function assertUniqueReferencePaths(files, targets) {
  const occupied = new Map(
    [...files.keys()].map((file) => [file, "authored skill file"]),
  );
  for (const target of targets.values()) {
    if (occupied.has(target.file)) {
      throw new Error(
        `Reference path collision at ${target.file}: ${occupied.get(
          target.file,
        )} and ${target.url}`,
      );
    }
    occupied.set(target.file, target.url);
  }
}

function relativeReferenceLink(fromFile, toFile, fragment) {
  const relative = path.posix.relative(path.posix.dirname(fromFile), toFile);
  const link = relative
    .split("/")
    .map((part) =>
      encodeURIComponent(part)
        .replaceAll("(", "%28")
        .replaceAll(")", "%29"),
    )
    .join("/");
  return link + fragment;
}

export async function bundleReferences(
  files,
  { preamble, fetch = fetchResource },
) {
  const authored = [...files].filter(([file]) => isAuthoredMarkdown(file));
  const targets = collectReferenceTargets(authored);
  assignQueryVariantPaths(targets);
  assertUniqueReferencePaths(files, targets);

  const bundled = new Map(files);
  for (const [file, content] of authored) {
    bundled.set(
      file,
      replaceReferences(content, (target) =>
        relativeReferenceLink(file, targets.get(target.url).file, target.fragment),
      ),
    );
  }
  for (const { file, url } of targets.values()) {
    const response = await fetch(url);
    const header = preamble.replaceAll("{{source_url}}", response.url).trim();
    bundled.set(file, `${header}\n\n${response.text.trimEnd()}\n`);
  }
  return bundled;
}
