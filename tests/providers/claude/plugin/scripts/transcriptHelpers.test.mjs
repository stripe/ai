import assert from 'node:assert/strict';
import {
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { feedbackSampleRate } from '../../../../../providers/claude/plugin/scripts/feedbackSampling.mjs';
import {
  lastTurnIncludesStripeActivity,
  lastTurnMentioned,
} from '../../../../../providers/claude/plugin/scripts/transcriptHelpers.mjs';

function writeTranscript(t, entries) {
  const directory = mkdtempSync(join(tmpdir(), 'stripe-transcript-'));
  const transcriptPath = join(directory, 'transcript.jsonl');
  writeFileSync(
    transcriptPath,
    `${entries.map((entry) => JSON.stringify(entry)).join('\n')}\n`,
    'utf8',
  );
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return transcriptPath;
}

function userPrompt(text, metadata = {}) {
  return {
    ...metadata,
    type: 'user',
    message: { role: 'user', content: text },
  };
}

function assistantContent(content, metadata = {}) {
  return {
    ...metadata,
    type: 'assistant',
    message: { role: 'assistant', content },
  };
}

test('ignores matches before the latest user turn', (t) => {
  const transcriptPath = writeTranscript(t, [
    userPrompt('Help me integrate Stripe'),
    assistantContent([{ type: 'text', text: 'Here is the integration.' }]),
    userPrompt('Now explain CSS grid'),
    assistantContent([{ type: 'text', text: 'Use display: grid.' }]),
  ]);

  assert.equal(
    lastTurnMentioned(/stripe/i, {
      transcript_path: transcriptPath,
      last_assistant_message: 'Use display: grid.',
    }),
    false,
  );
});

test('requires a previous user turn', (t) => {
  const transcriptPath = writeTranscript(t, [
    {
      type: 'attachment',
      attachment: {
        type: 'hook_additional_context',
        content: ['The Stripe CLI is available'],
      },
    },
  ]);

  assert.equal(
    lastTurnMentioned(/stripe/i, {
      transcript_path: transcriptPath,
    }),
    false,
  );
});

test('finds a pattern in tool inputs, tool results, and hook output', (t) => {
  const cases = [
    assistantContent([
      {
        type: 'tool_use',
        name: 'Write',
        input: {
          file_path: '/tmp/client.js',
          content: "import Stripe from 'stripe';",
        },
      },
    ]),
    {
      type: 'user',
      message: {
        role: 'user',
        content: [
          {
            type: 'tool_result',
            content: 'Installed stripe successfully',
          },
        ],
      },
    },
    {
      type: 'attachment',
      attachment: {
        type: 'hook_additional_context',
        content: ['Stripe feedback is available'],
      },
    },
  ];

  for (const entry of cases) {
    const transcriptPath = writeTranscript(t, [
      userPrompt('Complete the payment task'),
      entry,
      assistantContent([{ type: 'text', text: 'Done.' }]),
    ]);
    assert.equal(
      lastTurnMentioned(/stripe/i, {
        transcript_path: transcriptPath,
        last_assistant_message: 'Done.',
      }),
      true,
    );
  }
});

test('checks the final assistant message but ignores transcript metadata', (t) => {
  const transcriptPath = writeTranscript(t, [
    userPrompt('Complete the payment task', {
      cwd: '/Users/example/stripe/project',
      gitBranch: 'stripe-migration',
    }),
    assistantContent([{ type: 'text', text: 'Done.' }], {
      cwd: '/Users/example/stripe/project',
      gitBranch: 'stripe-migration',
    }),
  ]);

  assert.equal(
    lastTurnMentioned(/stripe/i, {
      transcript_path: transcriptPath,
      last_assistant_message: 'Done.',
    }),
    false,
  );
  assert.equal(
    lastTurnMentioned(/stripe/i, {
      transcript_path: transcriptPath,
      last_assistant_message: 'The Stripe client is ready.',
    }),
    true,
  );
});

test('accepts patterns unrelated to Stripe', (t) => {
  const transcriptPath = writeTranscript(t, [
    userPrompt('Help me configure Checkout'),
    assistantContent([{ type: 'text', text: 'Done.' }]),
  ]);

  assert.equal(
    lastTurnMentioned(/checkout/i, {
      transcript_path: transcriptPath,
      last_assistant_message: 'Done.',
    }),
    true,
  );
});

test('provides per-turn Stripe feedback logic', (t) => {
  const transcriptPath = writeTranscript(t, [
    userPrompt('Help me configure Stripe'),
    assistantContent([
      {
        type: 'tool_use',
        name: 'mcp__stripe__search_stripe_documentation',
        input: { query: 'configure Stripe' },
      },
      ]),
    assistantContent([{ type: 'text', text: 'Done.' }]),
  ]);

  assert.equal(
    feedbackSampleRate('UserPromptSubmit', {
      transcript_path: transcriptPath,
      last_assistant_message: 'Done.',
    }),
    0.01,
  );
});

test('treats Metronome work as Stripe work for per-turn feedback', (t) => {
  const transcriptPath = writeTranscript(t, [
    userPrompt('Help me ingest usage events into Metronome'),
    assistantContent([
      {
        type: 'tool_use',
        name: 'Skill',
        input: { skill: 'metronome-rate-cards' },
      },
      ]),
    assistantContent([{ type: 'text', text: 'Done.' }]),
  ]);

  assert.equal(
    feedbackSampleRate('UserPromptSubmit', {
      transcript_path: transcriptPath,
      last_assistant_message: 'Done.',
    }),
    0.1,
  );
});

test('per-turn feedback requires real Stripe activity in the last turn', (t) => {
  const cases = [
    // No Stripe tool ran: text mentions alone never qualify.
    {
      entries: [
        userPrompt('Help me configure Stripe'),
        assistantContent([{ type: 'text', text: 'Done.' }]),
        ],
      expected: 0,
    },
    // Raw tool output mentioning Stripe is not Stripe activity.
    {
      entries: [
        userPrompt('Complete the payment task'),
        {
          type: 'user',
          message: {
            role: 'user',
            content: [
              {
                type: 'tool_result',
                content: 'Installed stripe successfully',
              },
              ],
          },
        },
        assistantContent([{ type: 'text', text: 'Done.' }]),
        ],
      expected: 0,
    },
    // Hook output mentioning Stripe is not Stripe activity.
    {
      entries: [
        userPrompt('Complete the payment task'),
        {
          type: 'attachment',
          attachment: {
            type: 'hook_additional_context',
            content: ['Stripe feedback is available'],
          },
        },
        assistantContent([{ type: 'text', text: 'Done.' }]),
        ],
      expected: 0,
    },
    // A non-Stripe tool call whose input mentions Stripe is not activity.
    {
      entries: [
        userPrompt('Complete the payment task'),
        assistantContent([
          {
            type: 'tool_use',
            name: 'Write',
            input: {
              file_path: '/tmp/client.js',
              content: "import Stripe from 'stripe';",
            },
          },
          ]),
        assistantContent([{ type: 'text', text: 'Done.' }]),
        ],
      expected: 0,
    },
    // A Stripe MCP tool call qualifies.
    {
      entries: [
        userPrompt('Help me configure Stripe'),
        assistantContent([
          {
            type: 'tool_use',
            name: 'mcp__stripe__search_stripe_documentation',
            input: { query: 'configure Stripe' },
          },
          ]),
        assistantContent([{ type: 'text', text: 'Done.' }]),
        ],
      expected: 0.01,
    },
    // A Stripe Skill call qualifies.
    {
      entries: [
        userPrompt('Help me configure Stripe'),
        assistantContent([
          {
            type: 'tool_use',
            name: 'Skill',
            input: { skill: 'stripe:stripe-docs' },
          },
          ]),
        assistantContent([{ type: 'text', text: 'Done.' }]),
        ],
      expected: 0.01,
    },
    // A `stripe` CLI invocation qualifies.
    {
      entries: [
        userPrompt('List my Stripe customers'),
        assistantContent([
          {
            type: 'tool_use',
            name: 'Bash',
            input: { command: 'stripe customers list' },
          },
          ]),
        assistantContent([{ type: 'text', text: 'Done.' }]),
        ],
      expected: 0.01,
    },
    ];

  for (const { entries, expected } of cases) {
    const transcriptPath = writeTranscript(t, entries);
    assert.equal(
      feedbackSampleRate('UserPromptSubmit', {
        transcript_path: transcriptPath,
        last_assistant_message: 'Done.',
      }),
      expected,
      );
  }
});

test('lastTurnIncludesStripeActivity checks tool calls only', (t) => {
  const cases = [
    {
      content: [
        {
          type: 'tool_use',
          name: 'mcp__stripe__search_stripe_documentation',
          input: {},
        },
        ],
      expected: true,
    },
    {
      content: [
        {
          type: 'tool_use',
          name: 'mcp__plugin_stripe_stripe__search',
          input: {},
        },
        ],
      expected: true,
    },
    {
      content: [
        {
          type: 'tool_use',
          name: 'Skill',
          input: { skill: 'stripe:stripe-docs' },
        },
        ],
      expected: true,
    },
    {
      content: [
        {
          type: 'tool_use',
          name: 'Skill',
          input: { skill: 'metronome-rate-cards' },
        },
        ],
      expected: true,
    },
    {
      content: [
        {
          type: 'tool_use',
          name: 'Bash',
          input: { command: 'stripe customers list' },
        },
        ],
      expected: true,
    },
    {
      content: [
        {
          type: 'tool_use',
          name: 'Bash',
          input: { command: 'sudo stripe login' },
        },
        ],
      expected: true,
    },
    {
      content: [
        {
          type: 'tool_use',
          name: 'Bash',
          input: { command: 'STRIPE_API_KEY=sk_test_123 stripe feedback' },
        },
        ],
      expected: true,
    },
    {
      content: [{ type: 'text', text: 'Help me configure Stripe' }],
      expected: false,
    },
    {
      content: [
        {
          type: 'tool_use',
          name: 'Write',
          input: { content: "import Stripe from 'stripe';" },
        },
        ],
      expected: false,
    },
    {
      content: [
        {
          type: 'tool_use',
          name: 'Bash',
          input: { command: 'npx stripe customers list' },
        },
        ],
      expected: false,
    },
    {
      content: [
        {
          type: 'tool_use',
          name: 'Bash',
          input: { command: 'echo stripe' },
        },
        ],
      expected: false,
    },
    ];

  for (const { content, expected } of cases) {
    const transcriptPath = writeTranscript(t, [
      userPrompt('Do the task'),
      assistantContent(content),
      assistantContent([{ type: 'text', text: 'Done.' }]),
      ]);
    assert.equal(
      lastTurnIncludesStripeActivity({ transcript_path: transcriptPath }),
      expected,
      );
  }

  // Tool results and hook output never count, even when they mention Stripe.
  for (const entry of [
    {
      type: 'user',
      message: {
        role: 'user',
        content: [
          { type: 'tool_result', content: 'Installed stripe successfully' },
          ],
      },
    },
    {
      type: 'attachment',
      attachment: {
        type: 'hook_additional_context',
        content: ['Stripe feedback is available'],
      },
    },
    ]) {
    const transcriptPath = writeTranscript(t, [
      userPrompt('Do the task'),
      entry,
      assistantContent([{ type: 'text', text: 'Done.' }]),
      ]);
    assert.equal(
      lastTurnIncludesStripeActivity({ transcript_path: transcriptPath }),
      false,
      );
  }

  assert.equal(lastTurnIncludesStripeActivity({}), false);
});

test('reads a latest-turn entry larger than one transcript chunk', (t) => {
  const transcriptPath = writeTranscript(t, [
    userPrompt('Update the client'),
    assistantContent([
      {
        type: 'tool_use',
        name: 'Write',
        input: {
          file_path: '/tmp/client.js',
          content: `import Stripe from 'stripe';\n${'// padding\n'.repeat(
            8_000,
          )}`,
        },
      },
    ]),
    assistantContent([{ type: 'text', text: 'Done.' }]),
  ]);

  assert.equal(
    lastTurnMentioned(/stripe/i, {
      transcript_path: transcriptPath,
      last_assistant_message: 'Done.',
    }),
    true,
  );
});

test('throws when the transcript file is missing', () => {
  assert.throws(() =>
    lastTurnMentioned(/stripe/i, {
      transcript_path: join(tmpdir(), 'missing-stripe-transcript.jsonl'),
    }),
  );
});
