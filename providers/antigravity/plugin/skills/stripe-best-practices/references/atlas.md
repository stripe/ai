# Stripe Atlas

## Critical rules

- Check for an existing Atlas application before creating one. If creation returns an ambiguous error, list and retrieve applications before retrying. Another create request starts another application.
- Finish incorporation in the Dashboard, where the user reviews documents, pays, signs, and submits. Preparing or validating a draft doesn’t submit an application or form a company.
- Never ask for personal tax identifiers, such as an SSN or ITIN, in chat. The user provides these in the Dashboard when applicable.
- Let the user make company-type, ownership, vesting, legal, and tax decisions. Atlas doesn’t provide legal or tax advice.

## Documentation routing

Resolve documentation links relative to **https://docs.stripe.com**.

- If you want to incorporate a company, reference [How to incorporate your company](https://docs.stripe.com/atlas/signup.md) for requirements and application details.
- If you want to choose between a C corporation and an LLC, reference [Company types](https://docs.stripe.com/atlas/company-types.md).
- If you want to start, prepare, or resume an Atlas application without opening the Dashboard, reference [Stripe MCP](https://docs.stripe.com/mcp.md) for MCP setup and [Use an AI assistant](https://docs.stripe.com/atlas/agents.md#use-an-ai-assistant) for the agent workflow. For CLI installation and Atlas commands, reference [Stripe CLI](https://docs.stripe.com/cli.md) and [Use the Stripe CLI](https://docs.stripe.com/atlas/agents.md#use-the-stripe-cli).
- If you want to choose founder equity vesting terms, reference [Founder equity terms](https://docs.stripe.com/atlas/equity-terms.md).
- If you want to understand Section 83(b) elections, reference [Section 83(b) elections](https://docs.stripe.com/atlas/83b-election.md).
- If you want to understand tax obligations after incorporation, reference [Business taxes](https://docs.stripe.com/atlas/business-taxes.md).
