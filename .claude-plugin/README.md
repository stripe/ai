# Install the Stripe plugin for Claude directly from GitHub

You can install the Stripe plugin straight from this repository instead of the official marketplace. You get the latest skills and MCP server from `main` without waiting on marketplace review. Builds installed this way are not reviewed by Anthropic.

## Before you install

The plugin is named `stripe` in both places. If you already have it from the official marketplace, remove it first so you don't end up with duplicate skills and a duplicate MCP server:

```bash
claude plugin uninstall stripe@anthropic-plugin-directory
```

## Claude Code

```bash
claude plugin marketplace add stripe/ai
claude plugin install stripe@stripe-marketplace
```

To update:

```bash
claude plugin marketplace update stripe-marketplace
claude plugin update stripe@stripe-marketplace
```

## Claude on the web and the Claude desktop app

Add `stripe/ai` as a custom marketplace by following Claude's documentation, including any plan or organization requirements:

- [Claude plugins overview](https://claude.com/docs/plugins/overview)
- [Discover and install plugins in Claude Code](https://code.claude.com/docs/en/plugins/install)
