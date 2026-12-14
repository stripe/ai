const { execFileSync } = require("node:child_process");

const DOCUMENT_HOSTS = new Set([
  "docs.stripe.com",
  "docs.metronome.com",
  "support.stripe.com",
]);

const fetchResource = (url) => {
  const output = execFileSync(
    "curl",
    [
      "--fail",
      "--silent",
      "--show-error",
      "--location",
      "--max-redirs", "5",
      "--max-time", "30",
      "--user-agent", "github.com/stripe/ai/skills",
      "--write-out", "\n%{url_effective}",
      url,
    ],
    { encoding: "utf8", maxBuffer: 3 * 1024 * 1024 },
  );
  const urlStart = output.lastIndexOf("\n");
  return { text: output.slice(0, urlStart), url: output.slice(urlStart + 1) };
};

module.exports = { DOCUMENT_HOSTS, fetchResource };
