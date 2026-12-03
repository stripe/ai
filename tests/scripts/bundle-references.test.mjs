import assert from "node:assert/strict";
import test from "node:test";
import { bundleReferences } from "../../scripts/bundle-references.mjs";

test("bundles authored documentation URLs, skips curl commands, and preserves downloaded bodies", async () => {
  const skill = `---
name: stripe-projects
description: https://docs.stripe.com/not-a-reference
---

**https://docs.stripe.com/projects/mcp.md**

Read [install](https://docs.stripe.com/cli/install#start "Install") and [Metronome](https://docs.metronome.com/guides/start).
See [refunds][support].

[support]: https://support.stripe.com/questions/refunds "Support"

Read \`https://docs.stripe.com/cli/install\`.
Keep \`curl https://docs.stripe.com/inline-curl\` unchanged.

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
  assert.deepEqual(requested.sort(), [...documents.keys()].sort());
  const rewritten = bundled.get("SKILL.md");
  assert.ok(rewritten.startsWith(skill.slice(0, skill.indexOf("**"))));
  assert.ok(rewritten.includes("**references/projects/mcp.md**"));
  assert.ok(
    rewritten.includes('[install](references/cli/install.md#start "Install")'),
  );
  assert.ok(rewritten.includes("[Metronome](references/guides/start.md)"));
  assert.ok(
    rewritten.includes('[support]: references/questions/refunds.md "Support"'),
  );
  assert.ok(rewritten.includes("`references/cli/install.md`"));
  assert.ok(rewritten.includes("`curl https://docs.stripe.com/inline-curl`"));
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

test("keeps the plain filename for a lone query variant and preserves its fetch query and link fragment", async () => {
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
  assert.ok(bundled.has("references/api.md"));
});

test("names query variants after scanning the skill and all authored references", async () => {
  const requested = [];
  const bundled = await bundleReferences(
    new Map([
      [
        "SKILL.md",
        "[React](https://docs.stripe.com/guide?server=node&client=react#setup)",
      ],
      [
        "references/setup.md",
        "[Vue](https://docs.stripe.com/guide?client=vue&server=node) and [default](https://docs.stripe.com/guide).",
      ],
      [
        "references/more.md",
        "Read https://docs.stripe.com/guide.md?server=node&client=react#other.",
      ],
    ]),
    {
      preamble: "",
      fetchMarkdown: async (url) => {
        requested.push(url);
        return { text: `# Guidance for ${url}\n`, url };
      },
    },
  );
  assert.deepEqual(
    requested.sort(),
    [
      "https://docs.stripe.com/guide.md?server=node&client=react",
      "https://docs.stripe.com/guide.md?client=vue&server=node",
      "https://docs.stripe.com/guide.md",
    ].sort(),
  );
  assert.equal(
    bundled.get("SKILL.md"),
    "[React](references/guide-with-client-react-server-node.md#setup)",
  );
  assert.equal(
    bundled.get("references/setup.md"),
    "[Vue](guide-with-client-vue-server-node.md) and [default](guide.md).",
  );
  assert.equal(
    bundled.get("references/more.md"),
    "Read guide-with-client-react-server-node.md#other.",
  );
  assert.ok(
    bundled
      .get("references/guide-with-client-react-server-node.md")
      .endsWith(
        "# Guidance for https://docs.stripe.com/guide.md?server=node&client=react\n",
      ),
  );
  assert.ok(
    bundled
      .get("references/guide-with-client-vue-server-node.md")
      .endsWith(
        "# Guidance for https://docs.stripe.com/guide.md?client=vue&server=node\n",
      ),
  );
  assert.ok(bundled.has("references/guide.md"));
});

test("accepts percent-encoded parentheses and rejects literal parentheses in documentation URLs", async () => {
  const options = {
    preamble: "",
    fetchMarkdown: async (url) => ({ text: "# APAC\n", url }),
  };
  const bundled = await bundleReferences(
    new Map([
      [
        "SKILL.md",
        "[APAC](https://support.stripe.com/questions/%28apac%29-payouts)",
      ],
    ]),
    options,
  );
  assert.equal(
    bundled.get("SKILL.md"),
    "[APAC](references/questions/%28apac%29-payouts.md)",
  );
  assert.ok(bundled.has("references/questions/(apac)-payouts.md"));
  await assert.rejects(
    bundleReferences(
      new Map([
        [
          "SKILL.md",
          "[APAC](https://support.stripe.com/questions/apac)payouts)",
        ],
      ]),
      options,
    ),
    /must percent-encode parentheses/,
  );
  await assert.rejects(
    bundleReferences(
      new Map([
        [
          "SKILL.md",
          "[APAC](https://support.stripe.com/questions/(apac)-payouts)",
        ],
      ]),
      options,
    ),
    /must percent-encode parentheses/,
  );
});

test("rejects remaining collisions with other hosts, authored files, or suffixed filenames before fetching", async () => {
  const requested = [];
  const options = {
    preamble: "",
    fetchMarkdown: async (url) => {
      requested.push(url);
      return { text: "# Reference", url };
    },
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
  await assert.rejects(
    bundleReferences(
      new Map([
        [
          "SKILL.md",
          "Read https://docs.stripe.com/guide?client=react and https://docs.stripe.com/guide?client=vue and https://docs.stripe.com/guide-with-client-react.",
        ],
      ]),
      options,
    ),
    /Reference path collision at references\/guide-with-client-react.md/,
  );
  assert.deepEqual(requested, []);
});
