import assert from "node:assert/strict";
import test from "node:test";
import { bundleReferences } from "../../scripts/bundle-references.mjs";

test("bundles prose, links, and existing references without fetching code or crawling downloaded pages", async () => {
  const skill = `---
name: stripe-projects
description: https://docs.stripe.com/not-a-reference
---

**https://docs.stripe.com/projects/mcp.md**

Read [install](https://docs.stripe.com/cli/install#start "Install") and <https://docs.metronome.com/guides/start>.
See [refunds][support].

[support]: <https://support.stripe.com/questions/refunds> "Support"

Keep \`https://docs.stripe.com/code-only\` unchanged.

\`\`\`sh
curl https://docs.stripe.com/fenced-code
\`\`\`

[Script](https://docs.stripe.com/install.sh)
![Image](https://docs.stripe.com/image.png)
`;
  const requested = [];
  const documents = new Map([
    [
      "https://docs.stripe.com/projects/mcp.md",
      "# MCP\nSend users to https://docs.stripe.com/projects/mcp (without .md).\nSee [self](https://docs.stripe.com/projects/mcp.md#setup), [install](../cli/install.md), and [more](/uncaptured.md).\n",
    ],
    [
      "https://docs.stripe.com/cli/install.md",
      "# Install\nInstall instructions.\n",
    ],
    ["https://docs.metronome.com/guides/start.md", "# Metronome\n"],
    ["https://support.stripe.com/questions/refunds.md", "# Refunds\n"],
  ]);
  const bundled = await bundleReferences(
    new Map([
      ["SKILL.md", skill],
      [
        "references/setup.md",
        "Read [installation](https://docs.stripe.com/cli/install.md).\n",
      ],
      ["scripts/setup.sh", "curl https://docs.stripe.com/software\n"],
    ]),
    {
      preamble:
        "> Human reference. Ask permission before setup.\n> Source: {{source_url}}",
      fetchMarkdown: async (url) => {
        requested.push(url);
        assert.ok(documents.has(url), `Unexpected download: ${url}`);
        return { text: documents.get(url), url };
      },
    },
  );
  assert.equal(requested.length, 4);
  const rewritten = bundled.get("SKILL.md");
  assert.ok(rewritten.startsWith(skill.slice(0, skill.indexOf("**"))));
  assert.ok(rewritten.includes("**references/projects/mcp.md**"));
  assert.ok(
    rewritten.includes('[install](references/cli/install.md#start "Install")'),
  );
  assert.ok(rewritten.includes("references/guides/start.md"));
  assert.ok(
    rewritten.includes(
      '[support]: <references/questions/refunds.md> "Support"',
    ),
  );
  assert.ok(rewritten.includes("`https://docs.stripe.com/code-only`"));
  assert.ok(rewritten.includes("curl https://docs.stripe.com/fenced-code"));
  assert.ok(rewritten.includes("https://docs.stripe.com/install.sh"));
  assert.ok(rewritten.includes("https://docs.stripe.com/image.png"));
  assert.equal(
    bundled.get("scripts/setup.sh"),
    "curl https://docs.stripe.com/software\n",
  );
  assert.equal(
    bundled.get("references/setup.md"),
    "Read [installation](cli/install.md).\n",
  );
  const mcp = bundled.get("references/projects/mcp.md");
  assert.ok(
    mcp.startsWith(
      "> Human reference. Ask permission before setup.\n> Source: https://docs.stripe.com/projects/mcp.md\n\n# MCP",
    ),
  );
  assert.ok(
    mcp.endsWith(documents.get("https://docs.stripe.com/projects/mcp.md")),
  );
});

test("preserves documentation query parameters when fetching and fragments in local links", async () => {
  const requested = [];
  const bundled = await bundleReferences(
    new Map([
      [
        "SKILL.md",
        "See [versioned guidance](https://docs.stripe.com/api?api-version=2026-11-18.endive#arguments).",
      ],
    ]),
    {
      preamble: "",
      fetchMarkdown: async (url) => {
        requested.push(url);
        return { text: "# API", url };
      },
    },
  );
  assert.deepEqual(requested, [
    "https://docs.stripe.com/api.md?api-version=2026-11-18.endive",
  ]);
  assert.equal(
    bundled.get("SKILL.md"),
    "See [versioned guidance](references/api.md#arguments).",
  );
});

test("rejects colliding document paths instead of overwriting authored or other-host references", async () => {
  const options = {
    preamble: "",
    fetchMarkdown: async (url) => ({ text: "# Reference", url }),
  };
  await assert.rejects(
    bundleReferences(
      new Map([
        [
          "SKILL.md",
          "Read https://docs.stripe.com/guide and https://docs.metronome.com/guide.",
        ],
      ]),
      options,
    ),
    /Reference path collision at references\/guide.md/,
  );
  await assert.rejects(
    bundleReferences(
      new Map([
        ["SKILL.md", "Read https://docs.stripe.com/guide."],
        ["references/guide.md", "Authored guidance"],
      ]),
      options,
    ),
    /authored skill file/,
  );
});
