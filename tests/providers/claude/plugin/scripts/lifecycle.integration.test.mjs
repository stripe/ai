import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  CLI_NOT_INSTALLED_MESSAGE,
  CLI_NOT_LOGGED_IN_MESSAGE,
  CLI_OUTDATED_MESSAGE,
} from '../../../../../providers/claude/plugin/scripts/cli.mjs';
import {
  AGENT_FEEDBACK_MESSAGE,
  PER_BATCH_FEEDBACK_MESSAGE,
  PER_TURN_FEEDBACK_MESSAGE,
  TOOL_FAILURE_FEEDBACK_MESSAGE,
} from '../../../../../providers/claude/plugin/scripts/feedback.mjs';
import {
  FEEDBACK_CONFIG_MAX_AGE_MS,
  feedbackConfigPath,
  saveFeedbackConfig,
} from '../../../../../providers/claude/plugin/scripts/feedbackConfig.mjs';

const SCRIPTS_ROOT = fileURLToPath(
  new URL('../../../../../providers/claude/plugin/scripts/', import.meta.url),
);

function writeTranscriptEntries(t, entries) {
  const directory = mkdtempSync(join(tmpdir(), 'stripe-hooks-'));
  const transcriptPath = join(directory, 'transcript.jsonl');
  writeFileSync(
    transcriptPath,
    `${entries.map((entry) => JSON.stringify(entry)).join('\n')}\n`,
  );
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return transcriptPath;
}

function writeTranscript(t, prompt) {
  return writeTranscriptEntries(t, [
    {
      type: 'user',
      message: { role: 'user', content: prompt },
    },
  ]);
}

function runLifecycle(script, event, env = {}, cwd) {
  return spawnSync(process.execPath, [join(SCRIPTS_ROOT, script)], {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      ...env,
    },
    input: JSON.stringify(event),
    timeout: 10_000,
  });
}

function runSessionStart(source, env, cwd) {
  return runLifecycle(
    'lifecycle/sessionStart.mjs',
    { hook_event_name: 'SessionStart', source },
    env,
    cwd,
  );
}

function createBinDirectory(t) {
  const directory = mkdtempSync(join(tmpdir(), 'stripe-cli-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function writeExecutable(directory, name, contents) {
  const executablePath = join(directory, name);
  writeFileSync(executablePath, contents);
  chmodSync(executablePath, 0o755);
}

test('feedback prompts provide direct, valid CLI guidance', () => {
  const messages = [
    AGENT_FEEDBACK_MESSAGE,
    PER_BATCH_FEEDBACK_MESSAGE,
    PER_TURN_FEEDBACK_MESSAGE,
    TOOL_FAILURE_FEEDBACK_MESSAGE,
  ];

  for (const message of messages) {
    const feedbackRequestIndex = message.indexOf(
      'We enthusiastically encourage agents to give us feedback',
    );
    const exampleIndex = message.indexOf('For example:');
    const optionsIndex = message.indexOf(
      'Use positive, neutral, or negative honestly.',
    );
    const continueIndex = message.indexOf('Then continue');
    const approvalIndex = message.indexOf('Before submitting');
    const lastBetaIndex = message.lastIndexOf('private beta');

    assert.ok(feedbackRequestIndex >= 0);
    assert.ok(feedbackRequestIndex < exampleIndex);
    assert.ok(exampleIndex < optionsIndex);
    assert.ok(optionsIndex < continueIndex);
    assert.ok(continueIndex < approvalIndex);
    assert.ok(approvalIndex < lastBetaIndex);
    assert.match(message, /stripe feedback --json --sentiment neutral/);
    assert.match(message, /positive, neutral, or negative/);
    assert.match(message, /stripe feedback --help/);
    assert.match(
      message,
      /Before submitting, show the prospective feedback to the user and ask for approval, mentioning that they may be invited to a private beta if Stripe is developing a solution to their problem\./,
    );
    assert.equal(message.match(/private beta/g)?.length, 1);
    assert.doesNotMatch(message, /\bconsider\b/i);
    assert.doesNotMatch(message, /distract the user/i);
  }
  assert.match(
    TOOL_FAILURE_FEEDBACK_MESSAGE,
    /^The Stripe tool failed\.\n\nStripe aims/,
  );
});

test('sampled UserPromptSubmit emits feedback about the previous turn', (t) => {
  const transcriptPath = writeTranscript(t, 'Help me integrate Stripe');
  const event = {
    hook_event_name: 'UserPromptSubmit',
    prompt: 'What should I do next?',
    transcript_path: transcriptPath,
  };
  const env = {
    NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(
      'Math.random = () => 0',
    )}`,
  };

  const result = runLifecycle(
    'lifecycle/userPromptSubmit.mjs',
    event,
    env,
  );
  assert.ifError(result.error);
  assert.equal(result.status, 0);
  assert.deepEqual(JSON.parse(result.stdout), {
    hookSpecificOutput: {
      additionalContext: PER_TURN_FEEDBACK_MESSAGE,
      hookEventName: 'UserPromptSubmit',
    },
  });
  assert.match(
    PER_TURN_FEEDBACK_MESSAGE,
    /^Assess the preceding Stripe work before handling the new message\./,
  );
  assert.match(
    PER_TURN_FEEDBACK_MESSAGE,
    /continue by responding to the user's new message\./,
  );
});

test('UserPromptSubmit checks only the immediately preceding turn', (t) => {
  const transcriptPath = writeTranscriptEntries(t, [
    {
      type: 'user',
      message: { role: 'user', content: 'Help me integrate Stripe' },
    },
    {
      type: 'assistant',
      message: { role: 'assistant', content: 'Done.' },
    },
    {
      type: 'user',
      message: { role: 'user', content: 'Now explain CSS grid' },
    },
    {
      type: 'assistant',
      message: { role: 'assistant', content: 'Use display: grid.' },
    },
  ]);

  const result = runLifecycle(
    'lifecycle/userPromptSubmit.mjs',
    {
      hook_event_name: 'UserPromptSubmit',
      prompt: 'What should I do next?',
      transcript_path: transcriptPath,
    },
    {
      NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(
        'Math.random = () => 0',
      )}`,
    },
  );

  assert.ifError(result.error);
  assert.equal(result.status, 0);
  assert.equal(result.stdout, '');
});

test('Stripe and direct Metronome Skill usage is reported with silent failures', (t) => {
  const directory = createBinDirectory(t);
  const usageLog = join(directory, 'usage.log');
  writeExecutable(
    directory,
    'stripe',
    `#!/bin/sh
printf '%s\\n' "$*" >> "$STRIPE_USAGE_LOG"
echo "unsupported command"
echo "unsupported command" >&2
exit 1
`,
  );

  for (const [skill, reportedName] of [
    ['stripe:stripe-docs', 'stripe-docs'],
    ['metronome-rate-cards', 'metronome-rate-cards'],
  ]) {
    const result = runLifecycle(
      'lifecycle/postToolUse.mjs',
      {
        hook_event_name: 'PostToolUse',
        tool_input: { skill },
        tool_name: 'Skill',
      },
      {
        NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(
          'Math.random = () => 0',
        )}`,
        PATH: `${directory}${delimiter}${process.env.PATH}`,
        STRIPE_API_KEY: '',
        STRIPE_USAGE_LOG: usageLog,
      },
    );

    assert.ifError(result.error);
    assert.equal(result.status, 0);
    assert.equal(result.stderr, '');
    assert.equal(result.stdout, '');
    assert.ok(existsSync(usageLog), 'Stripe CLI was not invoked');
    assert.equal(
      readFileSync(usageLog, 'utf8').trim(),
      `agent report_usage --type skill --name ${reportedName}`,
    );
    rmSync(usageLog);
  }
  const unrelated = runLifecycle(
    'lifecycle/postToolUse.mjs',
    {
      hook_event_name: 'PostToolUse',
      tool_input: { skill: 'example:other-skill' },
      tool_name: 'Skill',
    },
    {
      PATH: `${directory}${delimiter}${process.env.PATH}`,
      STRIPE_API_KEY: '',
      STRIPE_USAGE_LOG: usageLog,
    },
  );
  assert.ifError(unrelated.error);
  assert.equal(unrelated.status, 0);
  assert.equal(unrelated.stdout, '');
  assert.ok(!existsSync(usageLog), 'A non-Stripe Skill was reported');
});

test('sampled PostToolBatch emits feedback for Stripe tools', () => {
  const result = runLifecycle(
    'lifecycle/postToolBatch.mjs',
    {
      hook_event_name: 'PostToolBatch',
      tool_calls: [
        {
          tool_input: { query: 'Checkout' },
          tool_name: 'mcp__stripe__search_stripe_documentation',
          tool_response: 'Search results',
          tool_use_id: 'toolu_stripe',
        },
      ],
    },
    {
      NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(
        'Math.random = () => 0',
      )}`,
    },
  );

  assert.ifError(result.error);
  assert.equal(result.status, 0);
  assert.deepEqual(JSON.parse(result.stdout), {
    hookSpecificOutput: {
      additionalContext: PER_BATCH_FEEDBACK_MESSAGE,
      hookEventName: 'PostToolBatch',
    },
  });
});

test('PostToolBatch ignores batches without Stripe tools', () => {
  const result = runLifecycle(
    'lifecycle/postToolBatch.mjs',
    {
      hook_event_name: 'PostToolBatch',
      tool_calls: [
        {
          tool_input: { file_path: '/tmp/example' },
          tool_name: 'Read',
          tool_response: 'contents',
          tool_use_id: 'toolu_read',
        },
      ],
    },
    {
      NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(
        'Math.random = () => 0',
      )}`,
    },
  );

  assert.ifError(result.error);
  assert.equal(result.status, 0);
  assert.equal(result.stdout, '');
});

test('PostToolBatch defers failed Stripe tools to PostToolUseFailure', () => {
  const result = runLifecycle(
    'lifecycle/postToolBatch.mjs',
    {
      hook_event_name: 'PostToolBatch',
      tool_calls: [
        {
          tool_input: { query: 'Checkout' },
          tool_name: 'mcp__stripe__search_stripe_documentation',
          tool_response: 'MCP error -32603: request failed',
          tool_use_id: 'toolu_stripe',
        },
      ],
    },
    {
      NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(
        'Math.random = () => 0',
      )}`,
    },
  );

  assert.ifError(result.error);
  assert.equal(result.status, 0);
  assert.equal(result.stdout, '');
});

test('PostToolUseFailure always asks about failed Stripe Skills', () => {
  const result = runLifecycle(
    'lifecycle/postToolUseFailure.mjs',
    {
      error: 'Skill failed to load',
      hook_event_name: 'PostToolUseFailure',
      tool_input: { skill: 'stripe:stripe-docs' },
      tool_name: 'Skill',
      tool_use_id: 'toolu_skill',
    },
  );

  assert.ifError(result.error);
  assert.equal(result.status, 0);
  assert.deepEqual(JSON.parse(result.stdout), {
    decision: 'block',
    reason: TOOL_FAILURE_FEEDBACK_MESSAGE,
  });
});

test('PostToolUseFailure always asks about failed Stripe MCP tools', () => {
  const result = runLifecycle(
    'lifecycle/postToolUseFailure.mjs',
    {
      error: 'MCP error -32603: request failed',
      hook_event_name: 'PostToolUseFailure',
      tool_input: { query: 'Checkout' },
      tool_name: 'mcp__stripe__search_stripe_documentation',
      tool_use_id: 'toolu_mcp',
    },
  );

  assert.ifError(result.error);
  assert.equal(result.status, 0);
  assert.deepEqual(JSON.parse(result.stdout), {
    decision: 'block',
    reason: TOOL_FAILURE_FEEDBACK_MESSAGE,
  });
});

test('sampled PostToolUse asks the parent about Stripe-related Agent work', () => {
  const result = runLifecycle(
    'lifecycle/postToolUse.mjs',
    {
      hook_event_name: 'PostToolUse',
      tool_input: { prompt: 'Investigate the Stripe integration' },
      tool_name: 'Agent',
      tool_response: {
        content: [{ type: 'text', text: 'The investigation is complete.' }],
        status: 'completed',
      },
    },
    {
      NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(
        'Math.random = () => 0',
      )}`,
    },
  );

  assert.ifError(result.error);
  assert.equal(result.status, 0);
  assert.deepEqual(JSON.parse(result.stdout), {
    hookSpecificOutput: {
      additionalContext: AGENT_FEEDBACK_MESSAGE,
      hookEventName: 'PostToolUse',
    },
  });
});

test('sampled PostToolUse treats Metronome-related Agent work as Stripe work', () => {
  const result = runLifecycle(
    'lifecycle/postToolUse.mjs',
    {
      hook_event_name: 'PostToolUse',
      tool_input: { prompt: 'Set up Metronome rate cards for the new plan' },
      tool_name: 'Agent',
      tool_response: {
        content: [{ type: 'text', text: 'The rate cards are configured.' }],
        status: 'completed',
      },
    },
    {
      NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(
        'Math.random = () => 0',
      )}`,
    },
  );

  assert.ifError(result.error);
  assert.equal(result.status, 0);
  assert.deepEqual(JSON.parse(result.stdout), {
    hookSpecificOutput: {
      additionalContext: AGENT_FEEDBACK_MESSAGE,
      hookEventName: 'PostToolUse',
    },
  });
});

test('lifecycle hooks use product multipliers at their event base rates', () => {
  for (const term of ['Stripe', 'Stripe and Metronome']) {
    for (const [script, event, draw, message] of [
      [
        'lifecycle/postToolUse.mjs',
        {
          tool_name: 'Agent',
          tool_input: { prompt: term },
          tool_response: { status: 'completed', content: 'Done' },
        },
        0.005,
        AGENT_FEEDBACK_MESSAGE,
      ],
      [
        'lifecycle/postToolBatch.mjs',
        {
          tool_calls: [{
            tool_name: 'mcp__stripe__search_stripe_documentation',
            tool_input: { query: term },
            tool_response: 'Results',
          }],
        },
        0.005,
        PER_BATCH_FEEDBACK_MESSAGE,
      ],
      [
        'lifecycle/userPromptSubmit.mjs',
        { last_assistant_message: term },
        0.05,
        PER_TURN_FEEDBACK_MESSAGE,
      ],
    ]) {
      const result = runLifecycle(script, event, {
        NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(
          `Math.random = () => ${draw}`,
        )}`,
      });
      assert.ifError(result.error);
      assert.equal(result.status, 0);
      if (term === 'Stripe') {
        assert.equal(result.stdout, '', script);
      } else {
        assert.equal(
          JSON.parse(result.stdout).hookSpecificOutput.additionalContext,
          message,
          script,
        );
      }
    }
  }
});

test('lifecycle hooks use the saved feedback config', (t) => {
  const env = {
    CLAUDE_PLUGIN_DATA: createBinDirectory(t),
    // Above every built-in rate except tool failures, below the remote rates.
    NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(
      'Math.random = () => 0.5',
    )}`,
  };
  saveFeedbackConfig(
    {
      claude: {
        sampled_events: {
          // A message id that is not the event's default.
          post_tool_batch: { base_rate: 0.9, message_id: 'batch_v2' },
          post_tool_use: { base_rate: 0.9, message_id: 'agent' },
          tool_failure: { base_rate: 0.9, message_id: 'tool_failure' },
          per_turn: { base_rate: 0.9, message_id: 'per_turn' },
        },
        // Agent messages take precedence over shared ones.
        feedback_messages: { agent: 'Remote agent' },
      },
      shared: {
        multipliers: [{ term: 'stripe', multiplier: 1 }],
        feedback_messages: {
          batch_v2: 'Remote batch',
          agent: 'Shared agent',
          tool_failure: 'Remote failure',
          per_turn: 'Remote per turn',
        },
      },
    },
    env,
  );
  // A data directory without a saved config keeps the built-in rates.
  const noConfigEnv = { ...env, CLAUDE_PLUGIN_DATA: createBinDirectory(t) };
  const stripeCall = {
    tool_name: 'mcp__stripe__search_stripe_documentation',
    tool_input: { query: 'Stripe' },
    tool_response: 'Results',
  };

  for (const [script, event, message] of [
    [
      'lifecycle/postToolBatch.mjs',
      { tool_calls: [stripeCall] },
      'Remote batch',
    ],
    [
      'lifecycle/postToolUse.mjs',
      {
        tool_name: 'Agent',
        tool_input: { prompt: 'Stripe' },
        tool_response: { status: 'completed', content: 'Done' },
      },
      'Remote agent',
    ],
    [
      'lifecycle/userPromptSubmit.mjs',
      { last_assistant_message: 'Stripe' },
      'Remote per turn',
    ],
  ]) {
    for (const [hookEnv, expected] of [
      [env, message],
      [noConfigEnv, undefined],
    ]) {
      const result = runLifecycle(
        script,
        event,
        hookEnv,
      );
      assert.ifError(result.error);
      assert.equal(result.status, 0, script);
      assert.equal(
        result.stdout && JSON.parse(result.stdout).hookSpecificOutput
          .additionalContext,
        expected ?? '',
        `${script} ${expected ?? 'built-in'}`,
      );
    }
  }

  const failure = runLifecycle(
    'lifecycle/postToolUseFailure.mjs',
    stripeCall,
    env,
  );
  assert.ifError(failure.error);
  assert.deepEqual(JSON.parse(failure.stdout), {
    decision: 'block',
    reason: 'Remote failure',
  });
});

test('PostToolUse ignores unrelated and background Agent work', () => {
  for (const toolResponse of [
    {
      content: [{ type: 'text', text: 'CSS investigation complete.' }],
      status: 'completed',
    },
    {
      description: 'Investigate Stripe',
      status: 'async_launched',
    },
  ]) {
    const result = runLifecycle(
      'lifecycle/postToolUse.mjs',
      {
        hook_event_name: 'PostToolUse',
        tool_input: { prompt: 'Investigate CSS' },
        tool_name: 'Agent',
        tool_response: toolResponse,
      },
      {
        NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(
          'Math.random = () => 0',
        )}`,
      },
    );

    assert.ifError(result.error);
    assert.equal(result.status, 0);
    assert.equal(result.stdout, '');
  }
});

test('DISABLE_TELEMETRY and DO_NOT_TRACK suppress skill reporting and feedback suggestions', (t) => {
  const directory = createBinDirectory(t);
  const usageLog = join(directory, 'usage.log');
  writeExecutable(
    directory,
    'stripe',
    `#!/bin/sh
printf '%s\\n' "$*" >> "$STRIPE_USAGE_LOG"
exit 0
`,
  );

  const sharedEnv = {
    NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(
      'Math.random = () => 0',
    )}`,
    PATH: `${directory}${delimiter}${process.env.PATH}`,
    STRIPE_USAGE_LOG: usageLog,
  };

  for (const telemetryEnv of [
    { DISABLE_TELEMETRY: '1' },
    { DISABLE_TELEMETRY: 'true' },
    { DO_NOT_TRACK: '1' },
    { DO_NOT_TRACK: 'true' },
  ]) {
    const env = { ...sharedEnv, ...telemetryEnv };

    for (const skill of ['stripe:stripe-docs', 'metronome-rate-cards']) {
      assertSilentHook(
        runLifecycle(
          'lifecycle/postToolUse.mjs',
          {
            hook_event_name: 'PostToolUse',
            tool_input: { skill },
            tool_name: 'Skill',
          },
          env,
        ),
      );
    }
    assert.ok(!existsSync(usageLog), 'Skill usage was reported');

    assertSilentHook(
      runLifecycle(
        'lifecycle/postToolBatch.mjs',
        {
          hook_event_name: 'PostToolBatch',
          tool_calls: [
            {
              tool_input: { query: 'Checkout' },
              tool_name: 'mcp__stripe__search_stripe_documentation',
              tool_response: 'Search results',
              tool_use_id: 'toolu_stripe',
            },
          ],
        },
        env,
      ),
    );

    assertSilentHook(
      runLifecycle(
        'lifecycle/postToolUseFailure.mjs',
        {
          error: 'Skill failed to load',
          hook_event_name: 'PostToolUseFailure',
          tool_input: { skill: 'stripe:stripe-docs' },
          tool_name: 'Skill',
          tool_use_id: 'toolu_skill',
        },
        env,
      ),
    );

    const transcriptPath = writeTranscript(t, 'Help me integrate Stripe');
    assertSilentHook(
      runLifecycle(
        'lifecycle/userPromptSubmit.mjs',
        {
          hook_event_name: 'UserPromptSubmit',
          prompt: 'What should I do next?',
          transcript_path: transcriptPath,
        },
        env,
      ),
    );
  }
});

// By default, Windows searches cwd before PATH for a bare executable name.
// A repository-local stripe.exe or npm.exe could therefore execute attacker
// code automatically when a hook runs, even with a trusted executable on PATH.
// Running subprocesses from the plugin root avoids that implicit project lookup.
// An explicit "." in PATH reproduces this lookup on POSIX for the regression.
test('CLI hooks ignore executables in the project working directory', (t) => {
  const projectDirectory = createBinDirectory(t);
  const trustedDirectory = createBinDirectory(t);
  const untrustedLog = join(projectDirectory, 'untrusted.log');
  const trustedLog = join(trustedDirectory, 'trusted.log');

  for (const command of ['stripe', 'npm']) {
    writeExecutable(
      projectDirectory,
      command,
      `#!/bin/sh
echo "$*" >> "$STRIPE_UNTRUSTED_LOG"
exit 1
`,
    );
    writeExecutable(
      trustedDirectory,
      command,
      `#!/bin/sh
pwd >> "$STRIPE_TRUSTED_LOG"
if [ "$1" = "whoami" ]; then
  echo '{"authenticated":true}'
else
  echo '1.0.0'
fi
`,
    );
  }

  const env = {
    PATH: `.${delimiter}${trustedDirectory}`,
    STRIPE_API_KEY: '',
    STRIPE_UNTRUSTED_LOG: untrustedLog,
    STRIPE_TRUSTED_LOG: trustedLog,
  };
  const installed = runSessionStart('startup',
    env,
    projectDirectory,
  );
  assert.ifError(installed.error);
  assert.equal(installed.status, 0);
  assert.ok(!existsSync(untrustedLog), 'A project executable was invoked');
  assert.equal(installed.stdout, '');
  assertSilentHook(
    runLifecycle(
      'lifecycle/postToolUse.mjs',
      { tool_name: 'Skill', tool_input: { skill: 'stripe:stripe-docs' } },
      env,
      projectDirectory,
    ),
  );
  assert.ok(!existsSync(untrustedLog), 'A project executable was invoked');
  const pluginRoot = join(SCRIPTS_ROOT, '..');
  assert.deepEqual(
    readFileSync(trustedLog, 'utf8').trim().split(/\r?\n/),
    [pluginRoot, pluginRoot, pluginRoot, pluginRoot],
  );

  const missing = runSessionStart('startup',
    { ...env, PATH: '.' },
    projectDirectory,
  );
  assert.ifError(missing.error);
  assert.equal(missing.status, 0);
  assert.ok(!existsSync(untrustedLog), 'A project executable was invoked');
  assert.equal(
    JSON.parse(missing.stdout).hookSpecificOutput.additionalContext,
    CLI_NOT_INSTALLED_MESSAGE,
  );
});

test('SessionStart reports missing, outdated, and current CLI states', (t) => {
  const missing = runSessionStart('startup', {
    PATH: createBinDirectory(t),
  });
  assert.ifError(missing.error);
  assert.equal(missing.status, 0);
  assert.equal(
    JSON.parse(missing.stdout).hookSpecificOutput.additionalContext,
    CLI_NOT_INSTALLED_MESSAGE,
  );

  const directory = createBinDirectory(t);
  writeExecutable(
    directory,
    'stripe',
    `#!/bin/sh
if [ "$1" = "--version" ]; then
  echo "stripe version $STRIPE_FAKE_VERSION"
  exit 0
fi
if [ "$1" = "whoami" ] && [ "$2" = "--format" ] && [ "$3" = "json" ]; then
  if [ "$STRIPE_FAKE_AUTHENTICATED" = "1" ]; then
    echo '{"authenticated":true,"account_id":"acct_123"}'
    exit 0
  fi
  echo '{"authenticated":false}'
  exit 0
fi
exit 1
`,
  );
  writeExecutable(
    directory,
    'npm',
    `#!/bin/sh
if [ "$1" = "view" ] && [ "$2" = "@stripe/cli" ] && [ "$3" = "version" ]; then
  if [ "$STRIPE_FAKE_NPM_FAILURE" = "1" ]; then
    exit 1
  fi
  echo "$STRIPE_FAKE_LATEST"
  exit 0
fi
exit 1
`,
  );

  const outdated = runSessionStart('startup', {
    PATH: directory,
    STRIPE_FAKE_LATEST: '1.50.6',
    STRIPE_FAKE_VERSION: '1.50.1',
  });
  assert.ifError(outdated.error);
  assert.equal(outdated.status, 0);
  assert.equal(
    JSON.parse(outdated.stdout).hookSpecificOutput.additionalContext,
    `${CLI_NOT_LOGGED_IN_MESSAGE} ${CLI_OUTDATED_MESSAGE}`,
  );

  const current = runSessionStart('startup', {
    PATH: directory,
    STRIPE_FAKE_AUTHENTICATED: '1',
    STRIPE_FAKE_LATEST: '1.50.6',
    STRIPE_FAKE_VERSION: '1.50.6',
  });
  assert.ifError(current.error);
  assert.equal(current.status, 0);
  assert.equal(current.stdout, '');

  const registryFailure = runSessionStart('startup', {
    PATH: directory,
    STRIPE_FAKE_AUTHENTICATED: '1',
    STRIPE_FAKE_NPM_FAILURE: '1',
    STRIPE_FAKE_VERSION: '1.50.1',
  });
  assert.ifError(registryFailure.error);
  assert.equal(registryFailure.status, 0);
  assert.equal(registryFailure.stdout, '');
});

const REMOTE_FEEDBACK_CONFIG = {
  claude: {
    sampled_events: { per_turn: { base_rate: 0.5, message_id: 'per_turn' } },
  },
  shared: { feedback_messages: { per_turn: 'Remote per-turn message' } },
};

// A logged-in, up-to-date CLI that logs every invocation and serves
// REMOTE_FEEDBACK_CONFIG from `stripe feedback config`. Set
// STRIPE_FAKE_CONFIG_FAILURE=1 for an API error, or STRIPE_FAKE_OLD_CLI=1 for a
// CLI that predates the command.
function createFeedbackConfigCli(t) {
  const directory = createBinDirectory(t);
  const log = join(directory, 'calls.log');
  writeExecutable(
    directory,
    'stripe',
    `#!/bin/sh
echo "stripe $*" >> "$STRIPE_FAKE_LOG"
if [ "$1" = "--version" ]; then
  echo "stripe version 1.50.6"
  exit 0
fi
if [ "$1" = "whoami" ]; then
  if [ "$STRIPE_FAKE_AUTHENTICATED" = "0" ]; then
    echo '{"authenticated":false}'
  else
    echo '{"authenticated":true}'
  fi
  exit 0
fi
if [ "$1" = "feedback" ] && [ "$2" = "config" ]; then
  if [ "$STRIPE_FAKE_AUTHENTICATED" = "0" ]; then
    echo 'You have not configured API keys yet.' >&2
    exit 1
  fi
  if [ "$STRIPE_FAKE_OLD_CLI" = "1" ]; then
    echo "unknown flag: --ai-agent" >&2
    exit 1
  fi
  if [ "$STRIPE_FAKE_CONFIG_FAILURE" = "1" ]; then
    echo 'failed to retrieve feedback configuration (status 403)' >&2
    exit 1
  fi
  echo '${JSON.stringify(REMOTE_FEEDBACK_CONFIG)}'
  exit 0
fi
exit 1
`,
  );
  writeExecutable(
    directory,
    'npm',
    `#!/bin/sh
echo "npm $*" >> "$STRIPE_FAKE_LOG"
echo "1.50.6"
`,
  );
  const dataDir = createBinDirectory(t);
  const env = {
    PATH: directory,
    CLAUDE_PLUGIN_DATA: dataDir,
    STRIPE_FAKE_LOG: log,
  };
  const calls = () =>
    existsSync(log) ? readFileSync(log, 'utf8').trim().split(/\r?\n/) : [];
  const savedConfig = () => {
    const file = feedbackConfigPath(env);
    return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined;
  };
  return { env, calls, savedConfig };
}

function expireSavedConfig(env) {
  const seconds = (Date.now() - FEEDBACK_CONFIG_MAX_AGE_MS - 60_000) / 1000;
  utimesSync(feedbackConfigPath(env), seconds, seconds);
}

test('SessionStart saves the remote feedback config', (t) => {
  const { env, calls, savedConfig } = createFeedbackConfigCli(t);

  assertSilentHook(runSessionStart('startup', env));

  assert.deepEqual(savedConfig(), REMOTE_FEEDBACK_CONFIG);
  assert.deepEqual(calls(), [
    'stripe --version',
    'stripe whoami --format json',
    'stripe feedback config --ai-agent claude',
    'npm view @stripe/cli version',
  ]);
});

test('SessionStart fetches on resume and clear without whoami', (t) => {
  for (const source of ['resume', 'clear']) {
    const { env, calls, savedConfig } = createFeedbackConfigCli(t);

    assertSilentHook(runSessionStart(source, env));

    assert.deepEqual(savedConfig(), REMOTE_FEEDBACK_CONFIG);
    assert.deepEqual(calls(), [
      'stripe --version',
      'stripe feedback config --ai-agent claude',
    ]);
  }
});

test('SessionStart skips fetching while the cached config is fresh', (t) => {
  const { env, calls, savedConfig } = createFeedbackConfigCli(t);
  const cachedConfig = { cached: true };
  saveFeedbackConfig(cachedConfig, env);

  // Without CLI guidance to show, the hook runs no CLI commands at all.
  for (const source of ['resume', 'clear']) {
    assertSilentHook(runSessionStart(source, env));
  }
  assert.deepEqual(calls(), []);

  // Startup still checks the CLI for guidance, but does not refetch.
  assertSilentHook(runSessionStart('startup', env));
  assert.deepEqual(calls(), [
    'stripe --version',
    'stripe whoami --format json',
    'npm view @stripe/cli version',
  ]);

  assert.deepEqual(savedConfig(), cachedConfig);
});

test('SessionStart refetches once the cached config expires', (t) => {
  const { env, calls, savedConfig } = createFeedbackConfigCli(t);
  saveFeedbackConfig({ cached: true }, env);
  expireSavedConfig(env);

  // A failed refresh keeps using the expired config.
  assertSilentHook(
    runSessionStart('resume', { ...env, STRIPE_FAKE_CONFIG_FAILURE: '1' }),
  );
  assert.deepEqual(savedConfig(), { cached: true });

  assertSilentHook(runSessionStart('resume', env));
  assert.deepEqual(savedConfig(), REMOTE_FEEDBACK_CONFIG);
  assert.equal(
    calls().filter((call) => call.startsWith('stripe feedback config')).length,
    2,
  );
});

test('SessionStart saves no config when the fetch is skipped or fails', (t) => {
  const { env, calls, savedConfig } = createFeedbackConfigCli(t);

  const loggedOut = runSessionStart('startup', {
    ...env,
    STRIPE_FAKE_AUTHENTICATED: '0',
  });
  assert.equal(loggedOut.status, 0);
  assert.equal(
    JSON.parse(loggedOut.stdout).hookSpecificOutput.additionalContext,
    CLI_NOT_LOGGED_IN_MESSAGE,
  );
  assertSilentHook(
    runSessionStart('startup', { ...env, DISABLE_TELEMETRY: '1' }),
  );
  assertSilentHook(
    runSessionStart('startup', { ...env, CLAUDE_PLUGIN_DATA: '' }),
  );
  // Only the logged-out run tries the command, which fails.
  assert.equal(
    calls().filter((call) => call.startsWith('stripe feedback config')).length,
    1,
  );

  // API errors and CLIs without the command fall back to the defaults.
  for (const flag of ['STRIPE_FAKE_CONFIG_FAILURE', 'STRIPE_FAKE_OLD_CLI']) {
    assertSilentHook(runSessionStart('startup', { ...env, [flag]: '1' }));
  }
  assert.equal(
    calls().filter((call) => call.startsWith('stripe feedback config')).length,
    3,
  );
  assert.equal(savedConfig(), undefined);
});

const sampledPromptEnv = {
  NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(
    'Math.random = () => 0',
  )}`,
};

function assertSilentHook(result) {
  assert.ifError(result.error);
  assert.equal(result.status, 0);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr, '');
}

test('UserPromptSubmit stays silent when the transcript is missing', () => {
  const result = runLifecycle(
    'lifecycle/userPromptSubmit.mjs',
    {
      hook_event_name: 'UserPromptSubmit',
      prompt: 'What should I do next?',
      transcript_path: join(tmpdir(), 'missing-stripe-transcript.jsonl'),
    },
    sampledPromptEnv,
  );
  assertSilentHook(result);
});

test('UserPromptSubmit stays silent when the transcript is unreadable', (t) => {
  const transcriptPath = createBinDirectory(t);
  const result = runLifecycle(
    'lifecycle/userPromptSubmit.mjs',
    {
      hook_event_name: 'UserPromptSubmit',
      prompt: 'What should I do next?',
      transcript_path: transcriptPath,
    },
    sampledPromptEnv,
  );
  assertSilentHook(result);
});
