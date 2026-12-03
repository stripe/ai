# Sync fixtures

- `repository/` is the starting checkout, including canonical skills, every provider's skill copies, version manifests, and the reference preamble. Each test copies it into its own temporary directory.
- `catalog/` is the remote skills catalog and its source files, returned by the test's `fetchText` stub.
- `documents/` contains remote documentation bodies, returned by the test's `fetchMarkdown` stub.

Tests load the production sync entry point inside a copy of `repository/`, so its existing directory layout resolves to the fixture. They initialize a real Git repository and call `run` with the two network fetches replaced. Bundling, Git change detection, filesystem writes, cleanup, and version updates run normally. Tests commit generated output between refreshes to model the hourly workflow, then change remote responses or the preamble to simulate the next refresh.
