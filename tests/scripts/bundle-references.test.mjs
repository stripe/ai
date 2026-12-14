import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { bundleReferences } from "../../scripts/bundle-references.mjs";

const fixture = new URL("./sync-fixtures/other-skill/", import.meta.url);
const files = new Map(
  await Promise.all(
    ["SKILL.md", "references/setup.md"].map(async (file) => [
      file,
      await readFile(new URL(file, fixture), "utf8"),
    ])
  )
);
const preamble = "> Bundled for reference.\n> Source: {{source_url}}";

test("bundles live docs from the skill and its authored reference", async () => {
  const bundled = await bundleReferences(files, { preamble });
  const expected = {
    "projects/mcp.md": "projects/mcp.md",
    "checkout/quickstart.md": "checkout/quickstart.md",
    "checkout/quickstart-with-client-react-server-node.md":
      "checkout/quickstart.md?server=node&client=react",
    "checkout/quickstart-with-client-html-server-ruby.md":
      "checkout/quickstart.md?client=html&server=ruby",
  };
  assert.deepEqual(
    [...bundled.keys()].filter((file) => !files.has(file)).sort(),
    Object.keys(expected)
      .map((file) => `references/${file}`)
      .sort()
  );
  for (const [file, source] of Object.entries(expected)) {
    const header = preamble.replace(
      "{{source_url}}",
      `https://docs.stripe.com/${source}`
    );
    const markdown = bundled.get(`references/${file}`);
    assert.ok(markdown.startsWith(header + "\n\n"), file);
    assert.match(markdown.slice(header.length), /\S/);
  }

  const skill = bundled.get("SKILL.md");
  assert.ok(skill.includes("(references/projects/mcp.md)"));
  assert.ok(
    skill.includes(
      "(references/checkout/quickstart-with-client-react-server-node.md#setup)"
    )
  );
  assert.ok(
    skill.includes(
      "description: Sample skill for the [Stripe CLI](https://docs.stripe.com/cli/install)."
    )
  );
  assert.ok(skill.includes("curl https://docs.stripe.com/cli/install.md"));
  assert.ok(
    bundled
      .get("references/setup.md")
      .includes("(checkout/quickstart-with-client-html-server-ruby.md)")
  );
  assert.ok(
    bundled.get("references/setup.md").includes("(checkout/quickstart.md)")
  );
});

test("uses the plain path for a lone query variant", async () => {
  const bundled = await bundleReferences(
    new Map([["SKILL.md", files.get("SKILL.md")]]),
    { preamble }
  );
  assert.ok(
    bundled
      .get("SKILL.md")
      .includes("(references/checkout/quickstart.md#setup)")
  );
});

test("rejects a reference that would overwrite an authored file", async () => {
  const occupied = new Map(files).set(
    "references/projects/mcp.md",
    "# Authored reference"
  );
  await assert.rejects(
    bundleReferences(occupied, {
      preamble,
      fetch: () => assert.fail("Unexpected fetch"),
    }),
    /Reference path collision at references\/projects\/mcp.md/
  );
});

test("preserves each link's fragment and surrounding punctuation when sharing a snapshot", async () => {
  const url = "https://docs.stripe.com/projects/mcp.md";
  const source = new Map([
    ["SKILL.md", `See [setup](${url}#setup), or **${url}#tools**.`],
    ["references/setup.md", `Read <${url}#usage>.`],
  ]);
  const fetched = [];
  const bundled = await bundleReferences(source, {
    preamble,
    fetch: (url) => {
      fetched.push(url);
      return { url, text: `# Documentation\n\nSee ${url}#more.\n` };
    },
  });
  assert.deepEqual(fetched, [url]);
  assert.equal(
    bundled.get("SKILL.md"),
    "See [setup](references/projects/mcp.md#setup), or **references/projects/mcp.md#tools**."
  );
  assert.equal(bundled.get("references/setup.md"), "Read <projects/mcp.md#usage>.");
  assert.ok(bundled.get("references/projects/mcp.md").endsWith(`See ${url}#more.\n`));
});
