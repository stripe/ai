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
import { lastTurnMentioned } from '../../../../../providers/claude/plugin/scripts/transcriptHelpers.mjs';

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

test('falls back to the default chunk size for invalid values', (t) => {
  const transcriptPath = writeTranscript(t, [
    userPrompt('Help me integrate Stripe'),
  ]);
  const event = { transcript_path: transcriptPath };

  // 0 would never advance through the file.
  for (const transcriptReadChunkBytes of [0, -1, 1.5, '64', null]) {
    assert.equal(
      lastTurnMentioned(/stripe/i, event, { transcriptReadChunkBytes }),
      true,
    );
  }
});

test('feedbackSampleRate reads the transcript with the remote chunk size', (t) => {
  const transcriptPath = writeTranscript(t, [
    userPrompt('Help me integrate Stripe'),
  ]);
  const event = { transcript_path: transcriptPath };

  assert.equal(
    feedbackSampleRate('UserPromptSubmit', event, {
      misc_constants: { transcript_read_chunk_bytes: 3 },
    }),
    0.01,
  );
});
