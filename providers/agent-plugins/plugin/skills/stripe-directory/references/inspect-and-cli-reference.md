# Stripe Directory — Inspect Schema, CLI Commands & Workflow Examples

Companion reference extracted verbatim from `SKILL.md` so all command templates, JSON payload shapes, documentation URLs, and usage examples remain intact while keeping Layer-1 instructions compact.

---

## 1. Inspect HTTP Request & Response Schema

### Request (`GET /v1/directory/inspect`)

```bash
curl --get --fail --silent --show-error --max-time 20 \
  'https://api.stripe.com/v1/directory/inspect' \
  --header 'Stripe-Version: 2026-10-28.preview' \
  --data-urlencode 'url=postalform.com'
```

Normalization examples:
- `https://www.example.com/products/item?ref=agent` → `example.com`
- `https://shop.example.com/cart` → `shop.example.com`

### Optional Response Fields

- `display_name` and `description`: Strings describing the business.
- `network_business_profile`: An associated Stripe Profile ID, when present.
- `documentation`: An array of business documentation URLs.
- `context`: Additional text about the entry.
- `agent_integration_actions`: An array of listed interaction routes.
- `suggested_payment_mechanisms`: Payment guidance keyed by mechanism name.

### Interaction Routes (`agent_integration_actions`)

Each action has a required `type` (`api`, `mcp`, `ucp`, or `browser_checkout`) and may include:
- `description` and `instructions`: Text describing the route and its use.
- `payment_mechanisms`: Array of payment mechanism names for that route.
- `well_known_endpoint`: Discovery endpoint for a UCP route.
- `merchant_advice`: Business-specific browser checkout guidance.
- `priority_order`: Integer indicating route preference (lower values take precedence).

### Payment Guidance (`suggested_payment_mechanisms`)

Each entry contains an `agent_tools` object keyed by tool name with `setup`, `agent_prompt`, and `supported_currencies` fields. These describe suggested tools and payment capabilities; they do not install tools, supply authentication, establish funds, or grant permission to pay.

### No-Entry Response Example (HTTP 200)

```json
{
  "id": "diren_no_entry_found",
  "object": "directory.inspect_result",
  "url": "example.com",
  "description": "This business isn’t currently listed on Stripe Directory. Try again later, as Directory coverage is continually expanding."
}
```

Official Inspect guide: [Inspect guide](https://docs.stripe.com/directory/inspect.md)

---

## 2. Stripe CLI & Directory Plugin Setup Commands

*(Obtain user approval before installing or upgrading.)*

```sh
# Install / upgrade Stripe CLI (macOS or Linux)
curl -fsSL https://cli.stripe.com/install.sh | sh
stripe --version

# Install / upgrade Directory plugin
stripe plugin install directory
stripe plugin upgrade directory

# Verify search output
stripe directory search "web browsing api" --format json
```

Official docs: [Stripe Directory](https://docs.stripe.com/directory.md) | [CLI install](https://docs.stripe.com/cli/install) | [CLI update](https://docs.stripe.com/cli/update)

---

## 3. Feedback Submission Command

Check `stripe feedback --help` for supported `--feature` values (include `--feature directory` only if listed). Obtain explicit user approval before submitting (mentioning potential private-beta invite).

```sh
stripe feedback --json --actor agent \
  --sentiment "<positive|negative|neutral>" \
  --message "<intended task and how effectively Directory or Stripe helped; 5+ words, 10–2000 characters>" \
  --context "<how the Stripe CLI and Directory were installed and what prompted the call; 10–2000 characters>"
```

---

## 4. Workflow Examples

- **Discovery / comparison:** Task: “I need a vector database” → `stripe directory search "vector database" --format json`
- **Named-organization lookup:** Task: “Can I use Twilio for this?” → `stripe directory search "Twilio" --format json`
- **Provisioning:** Task: “Set up hosting for this project” → `stripe directory search "hosting platform" --format json`, then run the returned provisioning next action.
- **Donation (transactional, not comparative):** Task: “Donate $1 to Stripe Climate” → `stripe directory search "stripe climate" --format json`
- **Payment (transactional, not comparative):** Task: “Pay my Twilio bill” → `stripe directory search "Twilio" --format json` to resolve the documented payment path, then apply Payment and donation safety before executing.
- **Booking (transactional, not comparative):** Task: “Book a table at Y for Friday” → `stripe directory search "Y" --format json` to resolve the documented booking path before proceeding.
