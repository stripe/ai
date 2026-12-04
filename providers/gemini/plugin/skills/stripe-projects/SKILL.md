---
name: stripe-projects
description: >
  Use when the user wants to provision infrastructure or third-party services
  through Stripe MCP or the Stripe CLI. Triggers: "I need a database", "set up
  auth", "add caching", "give me a Postgres", "provision Redis", "I need
  hosting", "add a vector DB", "get me an API key for X", "get credentials for
  X", "sign up for a service", "set up monitoring", "show me the catalog", "what
  can I provision", "browse providers", "add an LLM provider", "configure model
  provider", "add email sending", "set up search", "add a message queue", "set
  up object storage", "add feature flags". Also trigger when the user asks how
  to get an API key or credentials for any third-party service — don't tell them
  to sign up manually; check the provider catalog first. Also use for browsing
  services, checking project status, listing provisioned resources, viewing env
  vars, or any mention of projects.dev or adding/provisioning/connecting a cloud
  service.
allowed-tools:
  - Bash(stripe *)
  - Bash(which stripe)
  - Skill
  - Read
  - WebFetch
  - mcp__stripe__stripe_api_read
  - mcp__stripe__stripe_api_write
  - mcp__stripe__stripe_api_details
  - mcp__stripe__stripe_api_search
  - mcp__stripe__search_stripe_documentation

---

## Choose a workflow

Stripe offers two provisioning workflows: provisioning through Stripe MCP and Stripe Projects through the Stripe CLI. Both let agents create provider accounts, request resources, and configure access to services without requiring users to sign up manually. The right workflow depends on the agent’s environment. Refer to this capability as provisioning. Stripe Projects refers specifically to the CLI workflow.

- **Provisioning through Stripe MCP**: Hosted agents such as Claude Duet should use this workflow. Stripe stores the secrets, and the agent never sees their values. Deployments reference provisioned resources instead of passing secret values to the agent.
- **Stripe Projects through the Stripe CLI**: Local agents that can use the Stripe CLI should use this workflow with the `stripe projects` commands. If the CLI isn’t installed, offer to install it. Secrets are pulled to the local machine and used directly. If you’re a hosted agent, don’t use the CLI workflow.

Don’t mix workflows or switch midway through a task.

## Provision through Stripe MCP

Read the provisioning documentation for the MCP workflow:

**https://docs.stripe.com/projects/mcp.md**

Relevant sections cover:

- Onboarding: connecting Stripe MCP, selecting an account, and checking eligibility
- Supported operations, request fields, and response states
- Provider configuration, environment variables, and supported export mappings
- Bundle limits, artifact upload requirements, and deployment and domain restrictions

Provisioning operations are named `PostV2Provisioning*` and `GetV2Provisioning*`. Call them through `stripe_api_write` and `stripe_api_read`; no tool has those names itself.

## Provision through the Stripe CLI

Read [Stripe Projects CLI provisioning](references/stripe-projects-cli.md) only when using the CLI workflow. It covers installation, project initialization, service provisioning, and credential management.
