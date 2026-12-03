# Sync fixtures

- `repository/` is the starting checkout, including canonical skills, every provider's skill copies, version manifests, and the reference preamble. Each test copies it into its own temporary directory.
- `catalog/` is the remote skills catalog and its source files, returned by the test's `fetchText` stub.
- `documents/` contains remote documentation bodies, returned by the test's `fetchMarkdown` stub.

Tests call the real `syncSkills` function with those two network functions replaced. Bundling, file comparison, filesystem writes, cleanup, and version updates run normally. Individual tests change the remote responses or preamble to simulate the next hourly refresh.
