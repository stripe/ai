import assert from "node:assert/strict";
import test from "node:test";
import { bundleReferences } from "../../scripts/bundle-references.mjs";
import { fetchResource } from "../../scripts/fetch.js";

test("bundles live documentation URLs, skips curl commands, and preserves downloaded bodies", async () => {
  const skill = `---
name: stripe-projects
description: https://docs.stripe.com/not-a-reference
---

**https://docs.stripe.com/projects/mcp.md**

Read [install](https://docs.stripe.com/cli/install#start "Install") and [Metronome](https://docs.metronome.com/guides/get-started/api-quickstart).
See [API keys][support].

[support]: https://support.stripe.com/questions/protecting-against-compromised-api-keys "Support"

Read \`https://docs.stripe.com/cli/install\`.
Keep \`curl https://docs.stripe.com/inline-curl\` unchanged.

\`\`\`sh
curl https://docs.stripe.com/fenced-code
\`\`\`

[Script](https://docs.stripe.com/install.sh)
![Image](https://docs.stripe.com/image.png)
`;
  const documents = new Map();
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
      fetch: (url) => {
        assert.ok(!documents.has(url), `Duplicate download: ${url}`);
        const response = fetchResource(url);
        documents.set(url, response.text);
        return response;
      },
    },
  );
  assert.deepEqual(
    [...documents.keys()].sort(),
    [
      "https://docs.stripe.com/projects/mcp.md",
      "https://docs.stripe.com/cli/install.md",
      "https://docs.metronome.com/guides/get-started/api-quickstart.md",
      "https://support.stripe.com/questions/protecting-against-compromised-api-keys.md",
    ].sort(),
  );
  const rewritten = bundled.get("SKILL.md");
  assert.ok(rewritten.startsWith(skill.slice(0, skill.indexOf("**"))));
  assert.ok(rewritten.includes("**references/projects/mcp.md**"));
  assert.ok(
    rewritten.includes('[install](references/cli/install.md#start "Install")'),
  );
  assert.ok(
    rewritten.includes(
      "[Metronome](references/guides/get-started/api-quickstart.md)",
    ),
  );
  assert.ok(
    rewritten.includes(
      '[support]: references/questions/protecting-against-compromised-api-keys.md "Support"',
    ),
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
      "> Human reference. Ask permission before setup.\n> Source: https://docs.stripe.com/projects/mcp.md\n\n# ",
    ),
  );
  // The live body, including its own links, is copied without further crawling
  // or rewriting. The same holds for each supported documentation host.
  for (const [url, text] of documents) {
    const file = `references${new URL(url).pathname}`;
    assert.match(text, /^#+ .+/m);
    assert.ok(bundled.get(file).endsWith(text.trimEnd() + "\n"));
  }
});

test("keeps the plain filename for a lone query variant and preserves its fetch query and link fragment", async () => {
  const requested = [];
  const bundled = await bundleReferences(
    new Map([
      [
        "SKILL.md",
        "See [React guidance](https://docs.stripe.com/checkout/quickstart?server=node&client=react#setup).",
      ],
    ]),
    {
      preamble: "",
      fetch: (url) => {
        requested.push(url);
        return fetchResource(url);
      },
    },
  );
  assert.deepEqual(requested, [
    "https://docs.stripe.com/checkout/quickstart.md?server=node&client=react",
  ]);
  assert.equal(
    bundled.get("SKILL.md"),
    "See [React guidance](references/checkout/quickstart.md#setup).",
  );
  assert.ok(bundled.has("references/checkout/quickstart.md"));
});

test("names query variants after scanning the skill and all authored references", async () => {
  const documents = new Map();
  const bundled = await bundleReferences(
    new Map([
      [
        "SKILL.md",
        "[React](https://docs.stripe.com/checkout/quickstart?server=node&client=react#setup)",
      ],
      [
        "references/setup.md",
        "[HTML](https://docs.stripe.com/checkout/quickstart?client=html&server=ruby) and [default](https://docs.stripe.com/checkout/quickstart).",
      ],
      [
        "references/more.md",
        "Read https://docs.stripe.com/checkout/quickstart.md?server=node&client=react#other.",
      ],
    ]),
    {
      preamble: "",
      fetch: (url) => {
        assert.ok(!documents.has(url), `Duplicate download: ${url}`);
        const response = fetchResource(url);
        documents.set(url, response.text);
        return response;
      },
    },
  );
  assert.deepEqual(
    [...documents.keys()].sort(),
    [
      "https://docs.stripe.com/checkout/quickstart.md?server=node&client=react",
      "https://docs.stripe.com/checkout/quickstart.md?client=html&server=ruby",
      "https://docs.stripe.com/checkout/quickstart.md",
    ].sort(),
  );
  assert.equal(
    bundled.get("SKILL.md"),
    "[React](references/checkout/quickstart-with-client-react-server-node.md#setup)",
  );
  assert.equal(
    bundled.get("references/setup.md"),
    "[HTML](checkout/quickstart-with-client-html-server-ruby.md) and [default](checkout/quickstart.md).",
  );
  assert.equal(
    bundled.get("references/more.md"),
    "Read checkout/quickstart-with-client-react-server-node.md#other.",
  );
  assert.ok(
    bundled
      .get("references/checkout/quickstart-with-client-react-server-node.md")
      .endsWith(
        documents
          .get(
            "https://docs.stripe.com/checkout/quickstart.md?server=node&client=react",
          )
          .trimEnd() + "\n",
      ),
  );
  assert.ok(
    bundled
      .get("references/checkout/quickstart-with-client-html-server-ruby.md")
      .endsWith(
        documents
          .get(
            "https://docs.stripe.com/checkout/quickstart.md?client=html&server=ruby",
          )
          .trimEnd() + "\n",
      ),
  );
  assert.ok(bundled.has("references/checkout/quickstart.md"));
});

test("accepts percent-encoded parentheses and rejects literal parentheses in documentation URLs", async () => {
  const options = { preamble: "" };
  const bundled = await bundleReferences(
    new Map([
      [
        "SKILL.md",
        "[APAC](https://support.stripe.com/questions/default-start-of-day-for-asia-pacific-%28apac%29-payouts)",
      ],
    ]),
    options,
  );
  assert.equal(
    bundled.get("SKILL.md"),
    "[APAC](references/questions/default-start-of-day-for-asia-pacific-%28apac%29-payouts.md)",
  );
  assert.ok(
    bundled.has(
      "references/questions/default-start-of-day-for-asia-pacific-(apac)-payouts.md",
    ),
  );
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
  const options = {
    preamble: "",
    fetch: () => assert.fail("Collisions must fail before fetching"),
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
});
