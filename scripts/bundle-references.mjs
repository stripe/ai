import path from "node:path";
import { fromMarkdown } from "mdast-util-from-markdown";
import fetchers from "./fetch.js";

const { DOCUMENT_HOSTS } = fetchers;
const PROSE_URL =
  /https:\/\/(?:docs\.stripe\.com|docs\.metronome\.com|support\.stripe\.com)(?=[/?#\s]|$)[^\s<>"'`]*/g;

function documentTarget(value) {
  if (!value.startsWith("https://")) return;
  let url;
  try {
    url = new URL(value);
  } catch {
    return;
  }
  if (
    url.protocol !== "https:" ||
    !DOCUMENT_HOSTS.has(url.host) ||
    url.username ||
    url.password
  )
    return;
  if (/^\/(?:_endpoint|\.well-known\/skills)(?:\/|$)/.test(url.pathname))
    return;
  let pathname = url.pathname.replace(/\/$/, "") || "/index";
  if (path.posix.extname(pathname) && !pathname.endsWith(".md")) return;
  if (!pathname.endsWith(".md")) pathname += ".md";
  const parts = pathname.slice(1).split("/").map(decodeURIComponent);
  if (
    parts.some(
      (part) => !part || part === "." || part === ".." || /[\\/\0]/.test(part),
    )
  ) {
    throw new Error(`Unsafe documentation path: ${value}`);
  }
  const fragment = url.hash;
  url.hash = "";
  url.pathname = pathname;
  return { url: url.href, file: `references/${parts.join("/")}`, fragment };
}

function destinationRange(raw, start) {
  while (/\s/.test(raw[start] || "") && start < raw.length) start++;
  if (raw[start] === "<") return [start + 1, raw.indexOf(">", start + 1)];
  let depth = 0;
  let end = start;
  for (; end < raw.length; end++) {
    if (raw[end] === "\\") {
      end++;
      continue;
    }
    if (raw[end] === "(") depth++;
    else if (raw[end] === ")") {
      if (depth === 0) break;
      depth--;
    } else if (/\s/.test(raw[end]) && depth === 0) break;
  }
  return [start, end];
}

function referenceEdits(markdown, rewrite) {
  const frontmatter =
    markdown.match(/^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/)?.[0] || "";
  const body = markdown.slice(frontmatter.length);
  const edits = [];
  function visit(node) {
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (node.type === "link" || node.type === "definition") {
      const replacement = rewrite(node.url);
      if (replacement === undefined || replacement === node.url) return;
      const raw = body.slice(start, end);
      if (raw.startsWith("<")) {
        edits.push({ start, end, text: replacement });
        return;
      }
      let destinationStart;
      if (node.type === "definition") {
        destinationStart = raw.match(/^ {0,3}\[[^\n]+\]:\s*/)?.[0].length;
      } else {
        const labelEnd = node.children.at(-1)?.position.end.offset - start;
        const marker = raw.indexOf(
          "](",
          Number.isFinite(labelEnd) ? labelEnd : 0,
        );
        if (marker !== -1) destinationStart = marker + 2;
      }
      if (destinationStart === undefined)
        throw new Error(`Cannot rewrite documentation link: ${raw}`);
      const [a, b] = destinationRange(raw, destinationStart);
      if (b < a) throw new Error(`Cannot rewrite documentation link: ${raw}`);
      edits.push({ start: start + a, end: start + b, text: replacement });
      return;
    }
    if (node.type === "text") {
      const raw = body.slice(start, end);
      for (const match of raw.matchAll(PROSE_URL)) {
        let value = match[0].replace(/[.,;:!?]+$/, "");
        while (
          /[)\]]$/.test(value) &&
          ((value.match(/\)/g)?.length || 0) >
            (value.match(/\(/g)?.length || 0) ||
            (value.match(/\]/g)?.length || 0) >
              (value.match(/\[/g)?.length || 0))
        )
          value = value.slice(0, -1);
        const replacement = rewrite(value);
        if (replacement !== undefined && replacement !== value) {
          edits.push({
            start: start + match.index,
            end: start + match.index + value.length,
            text: replacement,
          });
        }
      }
      return;
    }
    if (
      [
        "code",
        "inlineCode",
        "html",
        "image",
        "imageReference",
        "linkReference",
      ].includes(node.type)
    )
      return;
    for (const child of node.children || []) visit(child);
  }
  visit(fromMarkdown(body));
  let result = body;
  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    result = result.slice(0, edit.start) + edit.text + result.slice(edit.end);
  }
  return frontmatter + result;
}

export async function bundleReferences(
  files,
  { preamble, fetchMarkdown = fetchers.fetchMarkdown },
) {
  const targets = new Map();
  for (const [file, content] of files) {
    if (file !== "SKILL.md" && !file.startsWith("references/")) continue;
    if (!file.endsWith(".md")) continue;
    referenceEdits(content, (value) => {
      const target = documentTarget(value);
      if (target && !targets.has(target.url)) targets.set(target.url, target);
    });
  }
  if (targets.size > 50)
    throw new Error(
      "A skill cannot bundle more than 50 documentation references",
    );
  const occupied = new Map(
    [...files.keys()].map((file) => [file, "authored skill file"]),
  );
  const documents = [];
  let bytes = 0;
  for (const target of targets.values()) {
    if (occupied.has(target.file)) {
      throw new Error(
        `Reference path collision at ${target.file}: ${occupied.get(target.file)} and ${target.url}`,
      );
    }
    occupied.set(target.file, target.url);
    const response = await fetchMarkdown(target.url);
    bytes += Buffer.byteLength(response.text);
    if (bytes > 10 * 1024 * 1024)
      throw new Error("Bundled references exceed 10 MB for one skill");
    documents.push({
      ...target,
      text: response.text,
      resolvedURL: response.url,
    });
  }
  const lookup = new Map(documents.map((doc) => [doc.url, doc]));
  function rewrite(file, content) {
    return referenceEdits(content, (value) => {
      const target = documentTarget(value);
      const doc = target && lookup.get(target.url);
      if (doc) {
        const relative =
          path.posix.relative(path.posix.dirname(file), doc.file) ||
          path.posix.basename(doc.file);
        return (
          relative.split("/").map(encodeURIComponent).join("/") +
          target.fragment
        );
      }
    });
  }
  const bundled = new Map(
    [...files].map(([file, content]) => [
      file,
      file.endsWith(".md") &&
      (file === "SKILL.md" || file.startsWith("references/"))
        ? rewrite(file, content)
        : content,
    ]),
  );
  for (const doc of documents) {
    const header = preamble
      .replaceAll("{{source_url}}", doc.resolvedURL)
      .trim();
    bundled.set(doc.file, `${header}\n\n${doc.text.trimEnd()}\n`);
  }
  return bundled;
}
