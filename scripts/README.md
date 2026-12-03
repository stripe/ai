# Skill sync and reference bundling

Run `node scripts/sync.js` from the repository root. The hourly workflow runs the same sync. Run its focused tests with `node --test tests/scripts/*.test.mjs`. The scripts use only Node.js built-ins and `curl`; no npm installation is needed. The sync tests copy their starting repositories from `tests/scripts/sync-fixtures` and replace only network fetches.

## Customize the bundled preamble

Edit **`scripts/reference-preamble.md`**. Every downloaded reference starts with this text. `{{source_url}}` expands to the document's resolved public Markdown URL. Preamble edits are picked up by the next sync and patch the affected plugin.

## Prototype selection

**`BUNDLE_REFERENCES_FOR` in `scripts/sync.js`** hardcodes `stripe-projects` for Claude only. A future pay-server change can carry this selection in the public `/.well-known/skills/index.json` catalog while omitting it from exported `SKILL.md` frontmatter. This prototype makes no pay-server changes.

The bundler finds HTTPS documentation URLs in `SKILL.md` and existing Markdown files under `references/` on `docs.stripe.com`, `docs.metronome.com`, and `support.stripe.com`. It uses URL matching without a Markdown parser, preserving surrounding link syntax and punctuation. It skips frontmatter and URLs immediately preceded by `curl `; other URLs in code examples are eligible. Authored URLs must use clean, unescaped syntax and percent-encode parentheses. Markdown autolinks are outside this authoring convention. It fetches public Markdown documents, excluding script/image/software file extensions and further pages linked from downloaded documents.

Document paths map directly under the skill's `references/` directory: `/projects/mcp.md` becomes `references/projects/mcp.md`, and `/cli/install` becomes `references/cli/install.md`. Existing reference files use paths relative to their own location. Fetches preserve the original query string, and local links preserve fragments.

The bundler collects all URLs from the skill and its authored references before assigning filenames. A single query variant keeps the plain document filename. When the same document has multiple query variants, parameterized variants gain `-with-` followed by key-value pairs sorted by key: `?client=react&server=node` becomes `-with-client-react-server-node.md`. An unparameterized variant keeps the plain filename. Query keys and values are URL-encoded for filenames. Any remaining collisions, including clashes with authored files or different hosts, fail before fetching rather than overwriting content.

Downloaded document bodies are preserved after the preamble, including URLs meant to be shown to humans. They do not seed a recursive crawl. This validates reference bundling; it does not establish that the entire skill meets Anthropic review requirements or capture the separately installed `stripe-projects-cli` skill.

Each hourly sync refetches references even if the source skill has not changed. Document-only additions, removals, content changes, and preamble changes patch only the affected provider's plugin and marketplace versions. Adding or removing a skill produces a minor bump. Identical inputs produce no output or version changes. All resources must be fetched and rendered successfully before output files are changed.
