import path from "node:path";
import fetchers from "./fetch.js";

const URL_PATTERN = /https:\/\/[^\s<>"'`)*]+/g;

function documentTarget(value) {
  if (!URL.canParse(value)) return;
  const url = new URL(value);
  if (!fetchers.DOCUMENT_HOSTS.has(url.host)) return;
  if (value.includes("("))
    throw new Error(
      `Documentation URLs must percent-encode parentheses: ${value}`,
    );
  let pathname = url.pathname.replace(/\/$/, "") || "/index";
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

function replaceReferences(markdown, rewrite) {
  const frontmatter =
    markdown.match(/^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/)?.[0] || "";
  const body = markdown.slice(frontmatter.length);
  return (
    frontmatter +
    body.replace(URL_PATTERN, (match, offset) => {
      if (body.slice(offset - 5, offset) === "curl ") return match;
      const value = match.replace(/[.,;:!?]+$/, "");
      const target = documentTarget(value);
      const replacement = target && rewrite(target);
      return replacement === undefined
        ? match
        : replacement + match.slice(value.length);
    })
  );
}

export async function bundleReferences(
  files,
  { preamble, fetchMarkdown = fetchers.fetchMarkdown },
) {
  const authored = [...files].filter(
    ([file]) =>
      file.endsWith(".md") &&
      (file === "SKILL.md" || file.startsWith("references/")),
  );
  const targets = new Map();
  for (const [, content] of authored) {
    replaceReferences(content, (target) => {
      targets.set(target.url, target);
    });
  }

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

  const documents = [];
  for (const target of targets.values()) {
    const response = await fetchMarkdown(target.url);
    documents.push({
      ...target,
      text: response.text,
      resolvedURL: response.url,
    });
  }
  const bundled = new Map(files);
  for (const [file, content] of authored) {
    bundled.set(
      file,
      replaceReferences(content, (target) => {
        const destination = targets.get(target.url).file;
        const relative = path.posix.relative(
          path.posix.dirname(file),
          destination,
        );
        const link = relative
          .split("/")
          .map((part) =>
            encodeURIComponent(part)
              .replaceAll("(", "%28")
              .replaceAll(")", "%29"),
          )
          .join("/");
        return link + target.fragment;
      }),
    );
  }
  for (const doc of documents) {
    const header = preamble
      .replaceAll("{{source_url}}", doc.resolvedURL)
      .trim();
    bundled.set(doc.file, `${header}\n\n${doc.text.trimEnd()}\n`);
  }
  return bundled;
}
