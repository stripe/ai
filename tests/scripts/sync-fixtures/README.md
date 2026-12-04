# Sync fixtures

`catalog/` contains only the sample skills catalog and authored skill files. Its Stripe Projects skill links to the real public document at `https://docs.stripe.com/projects/mcp.md`.

Each sync test creates a fresh local clone of this repository, using the actual provider layout and version manifests. The current scripts and preamble are copied into that checkout so uncommitted edits are tested too. Only catalog responses come from these fixtures; documentation requests use the production fetcher against live Stripe Docs.

Tests run the production sync entry point and commit generated output between refreshes to model the hourly workflow. A documentation-only update is tested by committing a stale bundled snapshot, then verifying that sync replaces it with the live document and patches only Claude. No documentation bodies or provider repository copies are stored as fixtures. Git, curl, and network access to the supported public documentation sites are required.
