> This document was written for humans and bundled for agentic reference. Use guidance relevant to the user's request. Ask the user for permission before installing software or running setup commands.
>
> Source: https://docs.stripe.com/cli/upgrade.md

---

## Upgrade the Stripe CLI

Keep your Stripe CLI up to date to access new features, improvements, and security updates.

When you install using a script, automatic updates are enabled by default. The CLI checks for newer versions as you use it and automatically installs updates within the same major version. To disable automatic updates, set the environment variable `STRIPE_NO_AUTO_UPDATE=1` or add `auto_update = false` to `~/.config/stripe/config.toml`.

If you installed the CLI with a package manager, use that package manager to upgrade it. Package manager installations don't support automatic updates.

> If you used an alternate installation method, check the [Stripe CLI readme](https://github.com/stripe/stripe-cli#upgrading) for platform-specific upgrade options.
