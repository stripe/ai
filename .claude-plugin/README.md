# Stripe early access marketplace for Claude

The Stripe early access marketplace gives you the latest version of the Stripe plugin, including our skills and the Stripe MCP server, straight from this repository. Updates skip the per-provider review that the official marketplace requires, so changes reach you within about an hour of landing on `main`.

**This is opt-in and meant for people testing new things.** Builds are not reviewed by Anthropic, and skills may change or break between updates. If you want the stable, reviewed version, install the official plugin instead:

```bash
claude plugin install stripe@claude-plugins-official
```

## Before you install

The early access plugin is also named `stripe`. If you already have the official Stripe plugin, remove it first so you don't end up with duplicate skills and a duplicate MCP server:

```bash
claude plugin uninstall stripe@claude-plugins-official
```

## Claude Code (CLI)

```bash
claude plugin marketplace add stripe/ai
claude plugin install stripe@stripe-early-access
```

Or from inside a session:

```
/plugin marketplace add stripe/ai
/plugin install stripe@stripe-early-access
```

To pick up the latest changes:

```bash
claude plugin marketplace update stripe-early-access
claude plugin update stripe@stripe-early-access
```

To go back to the official plugin:

```bash
claude plugin uninstall stripe@stripe-early-access
claude plugin marketplace remove stripe-early-access
claude plugin install stripe@claude-plugins-official
```

## Claude on the web and the Claude desktop app (Cowork)

Add `stripe/ai` (or `https://github.com/stripe/ai`) as a custom marketplace, then install **Stripe (Early Access)**. Claude's documentation covers the current steps, including any organization requirements:

- [Claude plugins overview](https://claude.com/docs/plugins/overview)
- [Discover and install plugins in Claude Code](https://code.claude.com/docs/en/plugins/install)

## Feedback

Found a problem with an early access build? [Open an issue](https://github.com/stripe/ai/issues).
