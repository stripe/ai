# Install the Stripe plugin for Codex directly from GitHub

You can install the Stripe plugin straight from this repository instead of the official marketplace. You get the latest skills and MCP server from `main` without waiting on marketplace review. Builds installed this way are not reviewed by OpenAI.

## Before you install

The plugin is named `stripe` in both places. If you already have it from the official marketplace, remove it first so you don't end up with duplicate skills and a duplicate MCP server:

```bash
codex plugin remove stripe@openai-curated
```

## Codex CLI

```bash
codex plugin marketplace add stripe/ai
codex plugin add stripe@stripe-marketplace
```

To update:

```bash
codex plugin marketplace upgrade stripe-marketplace
```

You can also run `codex`, then `/plugins`, to browse plugins by marketplace. See [Build plugins](https://developers.openai.com/codex/plugins/build) in OpenAI's documentation for how Codex reads marketplaces from a repository.

## Codex app and ChatGPT

In ChatGPT workspaces, a workspace admin imports a GitHub marketplace for the workspace (Admin > Plugins > Add > Import marketplace), then sets each plugin's installation policy. Imported marketplaces sync daily. Members install from the Plugins directory once the admin has made the plugin available. OpenAI's documentation doesn't say whether individual members can add their own custom marketplace, so check the links below for your plan and workspace.

The Codex IDE extension doesn't support plugins.

- [Plugins](https://learn.chatgpt.com/docs/plugins)
- [Import and sync plugins from GitHub](https://learn.chatgpt.com/docs/enterprise/plugin-management) (workspace admins)
- [Plugins in the Help Center](https://help.openai.com/articles/20001256) for plan availability
