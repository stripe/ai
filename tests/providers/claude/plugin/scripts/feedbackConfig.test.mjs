import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  FEEDBACK_CONFIG_MAX_AGE_MS,
  feedbackConfigPath,
  loadFeedbackConfig,
  saveFeedbackConfig,
} from '../../../../../providers/claude/plugin/scripts/feedbackConfig.mjs';

const CONFIG = {
  claude: {
    sampled_events: { per_turn: { base_rate: 0.5, message_id: 'per_turn' } },
  },
  shared: { feedback_messages: { per_turn: 'hello' } },
};

function withDataDir(t) {
  const dataDir = mkdtempSync(join(tmpdir(), 'stripe-plugin-data-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  return { dataDir, env: { CLAUDE_PLUGIN_DATA: dataDir } };
}

test('saves and loads a config per session, creating the directory', (t) => {
  const { dataDir, env } = withDataDir(t);

  assert.equal(saveFeedbackConfig('session-1', CONFIG, { env }), true);
  assert.deepEqual(loadFeedbackConfig('session-1', env), CONFIG);
  assert.equal(loadFeedbackConfig('session-2', env), undefined);
  // No temp files are left behind.
  assert.deepEqual(readdirSync(join(dataDir, 'feedback-config')), [
    'session-1.json',
  ]);
});

test('overwrites an existing config for the same session', (t) => {
  const { env } = withDataDir(t);
  const updated = { ...CONFIG, shared: { feedback_messages: { per_turn: 'updated' } } };

  saveFeedbackConfig('session-1', CONFIG, { env });
  saveFeedbackConfig('session-1', updated, { env });

  assert.deepEqual(loadFeedbackConfig('session-1', env), updated);
});

test('does nothing without CLAUDE_PLUGIN_DATA', () => {
  assert.equal(feedbackConfigPath('session-1', {}), undefined);
  assert.equal(saveFeedbackConfig('session-1', CONFIG, { env: {} }), false);
  assert.equal(loadFeedbackConfig('session-1', {}), undefined);
});

test('keeps sanitized session ids inside the config directory', (t) => {
  const { dataDir, env } = withDataDir(t);

  for (const sessionId of ['../escape', 'a/b', 'a\\b', '.', '..']) {
    assert.equal(saveFeedbackConfig(sessionId, CONFIG, { env }), true);
    assert.deepEqual(loadFeedbackConfig(sessionId, env), CONFIG);
  }
  assert.deepEqual(readdirSync(dataDir), ['feedback-config']);
  assert.deepEqual(readdirSync(join(dataDir, 'feedback-config')).sort(), [
    '---escape.json',
    '--.json',
    '-.json',
    'a-b.json',
  ]);
});

test('only saves plain object configs', (t) => {
  const { env } = withDataDir(t);

  for (const config of [undefined, null, [], 'config']) {
    assert.equal(saveFeedbackConfig('session-1', config, { env }), false);
  }
  assert.equal(loadFeedbackConfig('session-1', env), undefined);
});

test('treats corrupt or non-object files as missing', (t) => {
  const { env } = withDataDir(t);
  const file = feedbackConfigPath('session-1', env);
  mkdirSync(join(file, '..'), { recursive: true });

  for (const contents of ['not json', '[]', 'null', '"config"']) {
    writeFileSync(file, contents);
    assert.equal(loadFeedbackConfig('session-1', env), undefined);
  }
});

test('returns false when the data directory cannot be written', (t) => {
  const { dataDir } = withDataDir(t);
  // A file where the directory should be makes mkdir fail.
  const blocked = join(dataDir, 'blocked');
  writeFileSync(blocked, '');

  assert.equal(
    saveFeedbackConfig('session-1', CONFIG, {
      env: { CLAUDE_PLUGIN_DATA: blocked },
    }),
    false,
  );
});

test('saving removes configs older than the max age', (t) => {
  const { env } = withDataDir(t);
  saveFeedbackConfig('old', CONFIG, { env });
  saveFeedbackConfig('recent', CONFIG, { env });
  const now = Date.now();
  const oldSeconds = (now - FEEDBACK_CONFIG_MAX_AGE_MS - 1000) / 1000;
  utimesSync(feedbackConfigPath('old', env), oldSeconds, oldSeconds);

  saveFeedbackConfig('new', CONFIG, { env, now });

  assert.equal(existsSync(feedbackConfigPath('old', env)), false);
  assert.deepEqual(loadFeedbackConfig('recent', env), CONFIG);
  assert.deepEqual(loadFeedbackConfig('new', env), CONFIG);
});

test('loading marks a config as in use so cleanup keeps it', (t) => {
  const { env } = withDataDir(t);
  saveFeedbackConfig('long-running', CONFIG, { env });
  const file = feedbackConfigPath('long-running', env);
  const now = Date.now();
  const oldSeconds = (now - FEEDBACK_CONFIG_MAX_AGE_MS - 1000) / 1000;
  utimesSync(file, oldSeconds, oldSeconds);

  assert.deepEqual(loadFeedbackConfig('long-running', env), CONFIG);
  assert.ok(now - statSync(file).mtimeMs < FEEDBACK_CONFIG_MAX_AGE_MS);

  saveFeedbackConfig('other', CONFIG, { env, now });
  assert.deepEqual(loadFeedbackConfig('long-running', env), CONFIG);
});

test('loading does not refresh corrupt configs', (t) => {
  const { env } = withDataDir(t);
  const file = feedbackConfigPath('corrupt', env);
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, 'not json');
  const oldSeconds = (Date.now() - FEEDBACK_CONFIG_MAX_AGE_MS - 1000) / 1000;
  utimesSync(file, oldSeconds, oldSeconds);

  assert.equal(loadFeedbackConfig('corrupt', env), undefined);
  saveFeedbackConfig('other', CONFIG, { env });
  assert.equal(existsSync(file), false);
});
