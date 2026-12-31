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
import { lastTurnMatches } from '../../../../../providers/claude/plugin/scripts/transcriptHelpers.mjs';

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

function toolUse(name, input) {
  return { type: 'tool_use', name, input };
}

test('requires a previous user turn', (t) => {
  const transcriptPath = writeTranscript(t, [
    assistantContent([toolUse('Skill', { skill: 'stripe:stripe-docs' })]),
  ]);

  assert.equal(
    lastTurnMatches(/stripe/i, { transcript_path: transcriptPath }),
    false,
  );
});

test('accepts patterns unrelated to either product', (t) => {
  const transcriptPath = writeTranscript(t, [
    userPrompt('Update the client'),
    assistantContent([toolUse('Write', { content: 'function checkout() {}' })]),
  ]);

  assert.equal(
    lastTurnMatches(/checkout/i, { transcript_path: transcriptPath }),
    true,
  );
});

test('samples matching product activity in plugin calls and file changes', (t) => {
  for (const [call, rate] of [
    [toolUse('mcp__plugin_stripe_stripe__list_products', {}), 0.01],
    [toolUse('mcp__stripe__list_products', {}), 0.01],
    [toolUse('mcp__stripe__search', { query: 'Metronome' }), 0.1],
    [toolUse('Skill', { skill: 'stripe:stripe-docs' }), 0.01],
    [toolUse('Skill', { skill: 'stripe:metronome' }), 0.1],
    [toolUse('Skill', { skill: 'metronome-rate-cards' }), 0.1],
    ...[['Stripe', 0.01], ['Metronome', 0.1]].flatMap(([term, rate]) => [
      [toolUse('Write', { file_path: `/app/${term}Client.js`, content: '' }), rate],
      [toolUse('Write', { file_path: '/app/client.js', content: `// ${term}` }), rate],
      [toolUse('Edit', {
        file_path: `/app/${term}Client.mjs`,
        old_string: '// Before',
        new_string: '// After',
      }), rate],
      [toolUse('Edit', {
        file_path: '/app/notes.md',
        old_string: 'Before',
        new_string: `Notes on ${term}`,
      }), rate],
    ]),
  ]) {
    const transcriptPath = writeTranscript(t, [
      userPrompt('Update the client'),
      assistantContent([call]),
    ]);

    assert.equal(
      feedbackSampleRate('UserPromptSubmit', { transcript_path: transcriptPath }),
      rate,
      JSON.stringify(call),
    );
  }
});

test('ignores incidental mentions of either product in the previous turn', (t) => {
  for (const term of ['Stripe', 'Metronome']) {
    const cases = [
      userPrompt(`Explain ${term}`),
      assistantContent([{ type: 'text', text: `I explained ${term}.` }]),
      assistantContent([toolUse('Read', { file_path: `${term}.js` })]),
      assistantContent([toolUse('Edit', {
        file_path: '/app/client.mjs',
        old_string: '// Before',
        new_string: '// After',
      })]),
      assistantContent([toolUse('Skill', { skill: `other:${term}` })]),
      assistantContent([toolUse(`mcp__other__${term}`, {})]),
      assistantContent([toolUse('Write', { file_path: 'shirt.svg', content: '<svg />' })], {
        cwd: `/app/${term}`,
      }),
      {
        type: 'user',
        message: {
          content: [{ type: 'tool_result', content: `${term} is available` }],
        },
      },
      {
        type: 'attachment',
        attachment: {
          type: 'hook_additional_context',
          content: [`The ${term} CLI is available`],
        },
      },
    ];

    for (const entry of cases) {
      const transcriptPath = writeTranscript(t, [
        userPrompt('Update the project'),
        entry,
      ]);
      assert.equal(
        feedbackSampleRate('UserPromptSubmit', {
          transcript_path: transcriptPath,
          last_assistant_message: `I explained ${term}.`,
        }),
        0,
        JSON.stringify(entry),
      );
    }
  }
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
    feedbackSampleRate('UserPromptSubmit', {
      transcript_path: transcriptPath,
      last_assistant_message: 'Done.',
    }),
    0.01,
  );
});

test('throws when the transcript file is missing', () => {
  assert.throws(() =>
    lastTurnMatches(/stripe/i, {
      transcript_path: join(tmpdir(), 'missing-stripe-transcript.jsonl'),
    }),
  );
});
