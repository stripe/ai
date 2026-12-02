# Skill sync and reference bundling

Run `npm ci --prefix scripts --ignore-scripts`, then `node scripts/sync.js` from the repository root. The hourly workflow runs the same sync. Run its focused tests with `npm test --prefix scripts`.

## Customize the bundled preamble

Edit **`scripts/reference-preamble.md`**. Every downloaded reference starts with this text. `{{source_url}}` expands to the document's resolved public Markdown URL. Preamble edits are picked up by the next sync and patch the affected plugin.

## Prototype selection

**`BUNDLE_REFERENCES_FOR` in `scripts/sync.js`** hardcodes `stripe-projects` for Claude only. A future pay-server change can carry this selection in the public `/.well-known/skills/index.json` catalog while omitting it from exported `SKILL.md` frontmatter. This prototype makes no pay-server changes.

The bundler scans `SKILL.md` and existing Markdown files under `references/` for documentation links and prose URLs on `docs.stripe.com`, `docs.metronome.com`, and `support.stripe.com`. It fetches their public Markdown copies. It preserves code examples and does not fetch scripts, images, software, or further pages linked from downloaded documents.

Document paths map directly under the skill's `references/` directory: `/projects/mcp.md` becomes `references/projects/mcp.md`, and `/cli/install` becomes `references/cli/install.md`. Existing reference files use paths relative to their own location. Two different URLs mapping to the same path, including query variants or different hosts, fail the sync instead of overwriting content. Generated references also cannot overwrite authored files.

Downloaded document bodies are preserved after the preamble, including URLs meant to be shown to humans. They do not seed a recursive crawl. This validates reference bundling; it does not establish that the entire skill meets Anthropic review requirements or capture the separately installed `stripe-projects-cli` skill.

Each hourly sync refetches references even if the source skill has not changed. Document-only additions, removals, content changes, and preamble changes patch only the affected provider's plugin and marketplace versions. Adding or removing a skill produces a minor bump. Identical inputs produce no output or version changes. All resources must be fetched and rendered successfully before output files are changed.
