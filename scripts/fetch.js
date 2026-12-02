const { execFileSync } = require("node:child_process");

const DOCUMENT_HOSTS = new Set([
  "docs.stripe.com",
  "docs.metronome.com",
  "support.stripe.com",
]);

const fetchResource = (url, { markdownOnly = false } = {}) => {
  let current = url;
  for (let redirects = 0; redirects <= 5; redirects++) {
    const target = new URL(current);
    if (
      target.protocol !== "https:" ||
      !DOCUMENT_HOSTS.has(target.host) ||
      target.username ||
      target.password
    ) {
      throw new Error(`Unsupported documentation URL: ${current}`);
    }
    if (markdownOnly && !target.pathname.endsWith(".md")) {
      throw new Error(`Expected a Markdown documentation path: ${current}`);
    }
    const output = execFileSync(
      "curl",
      [
        "--silent",
        "--show-error",
        "--max-time",
        "30",
        "--max-filesize",
        "2097152",
        "--user-agent",
        "github.com/stripe/ai/skills",
        "--write-out",
        "\n%{json}",
        current,
      ],
      { encoding: "utf8", maxBuffer: 3 * 1024 * 1024 },
    );
    const metadataStart = output.lastIndexOf("\n");
    const metadata = JSON.parse(output.slice(metadataStart + 1));
    if (
      metadata.http_code >= 300 &&
      metadata.http_code < 400 &&
      metadata.redirect_url
    ) {
      current = metadata.redirect_url;
      continue;
    }
    if (metadata.http_code !== 200) {
      throw new Error(`Failed to fetch ${current}: HTTP ${metadata.http_code}`);
    }
    return {
      text: output.slice(0, metadataStart),
      url: current,
      contentType: metadata.content_type?.split(";")[0],
    };
  }
  throw new Error(`Too many documentation redirects: ${url}`);
};

const fetchText = (url) => fetchResource(url).text;

const fetchMarkdown = (url) => {
  const result = fetchResource(url, { markdownOnly: true });
  if (
    !["text/markdown", "text/x-markdown", "text/plain"].includes(
      result.contentType,
    ) ||
    /^\s*(?:<!doctype html|<html)/i.test(result.text)
  ) {
    throw new Error(
      `Expected Markdown from ${url}, received ${result.contentType}`,
    );
  }
  return result;
};

module.exports = { DOCUMENT_HOSTS, fetchText, fetchMarkdown };
