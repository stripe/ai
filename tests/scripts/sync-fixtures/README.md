`other-skill/` is a sample skill used by the bundler and sync tests. Its links point to public Stripe Docs, which the tests fetch as Markdown. The sync test uses a temporary Git checkout to exercise refreshes and plugin version changes.

Run from the repository root with `node --test tests/scripts/*.test.mjs`. Git, curl, and access to `docs.stripe.com` are required.
