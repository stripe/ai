# Skill sync and reference bundling

Run `node scripts/sync.js` from the repository root. The hourly workflow runs the same sync. Run its focused tests with `node --test tests/scripts/*.test.mjs`. The scripts use only Node.js built-ins, Git, and `curl`; no npm installation is needed. The sync tests create fresh local clones of this repository, use its actual provider manifests and Git change detection, and serve only the small sample catalog from `tests/scripts/sync-fixtures`. Reference fetches use live Stripe, Metronome, and Stripe Support documentation; network access is required.

Source files and bundled references share one fetcher in `scripts/fetch.js`, returning the response text, resolved URL, and content type. Requests for `.md` paths also validate that the response is Markdown; the catalog manifest is parsed as JSON by the sync script.

## Customize the bundled preamble

Edit **`scripts/reference-preamble.md`**. Every downloaded reference starts with this text. `{{source_url}}` expands to the document's resolved public Markdown URL. Preamble edits are picked up by the next sync and patch the affected plugin.

## Prototype selection

**`BUNDLE_REFERENCES_FOR` in `scripts/sync-bundled-references.mjs`** hardcodes `stripe-projects` for Claude only. This module reads the freshly synced canonical skill, bundles its references, and writes the Claude copy before the existing sync script decides which versions to bump. A future pay-server change can carry this selection in the public `/.well-known/skills/index.json` catalog while omitting it from exported `SKILL.md` frontmatter. This prototype makes no pay-server changes.

The bundler finds HTTPS documentation URLs in `SKILL.md` and existing Markdown files under `references/` on `docs.stripe.com`, `docs.metronome.com`, and `support.stripe.com`. It uses URL matching without a Markdown parser, preserving surrounding link syntax and punctuation. It skips frontmatter and URLs immediately preceded by `curl `; other URLs in code examples are eligible. Authored URLs must use clean, unescaped syntax and percent-encode parentheses. Markdown autolinks are outside this authoring convention. It fetches public Markdown documents, excluding script/image/software file extensions and further pages linked from downloaded documents.

Document paths map directly under the skill's `references/` directory: `/projects/mcp.md` becomes `references/projects/mcp.md`, and `/cli/install` becomes `references/cli/install.md`. Existing reference files use paths relative to their own location. Fetches preserve the original query string, and local links preserve fragments.

The bundler collects all URLs from the skill and its authored references before assigning filenames. A single query variant keeps the plain document filename. When the same document has multiple query variants, parameterized variants gain `-with-` followed by key-value pairs sorted by key: `?client=react&server=node` becomes `-with-client-react-server-node.md`. An unparameterized variant keeps the plain filename. Query keys and values are URL-encoded for filenames. Any remaining collisions, including clashes with authored files or different hosts, fail before fetching rather than overwriting content.

Downloaded document bodies are preserved after the preamble, including URLs meant to be shown to humans. They do not seed a recursive crawl. This validates reference bundling; it does not establish that the entire skill meets Anthropic review requirements or capture the separately installed `stripe-projects-cli` skill.

Each hourly sync refetches references even if the source skill has not changed. The existing Git-based canonical change detection and versioning remain in place. If canonical skills change, the existing version bump runs once for all providers. Otherwise, changes in the final Claude skill output patch only Claude's plugin and marketplace versions. Identical refreshes against committed generated files produce no version changes. The sync's existing cleanup removes stale bundled references before the refreshed bundle is written.

The source sync retains its existing clean-and-copy behavior. A failed source or reference fetch aborts the run before versioning and the workflow's commit-and-push step. Local generated files may already have changed; there is no rollback of the working tree.
