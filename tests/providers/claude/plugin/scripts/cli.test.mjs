import assert from 'node:assert/strict';
import test from 'node:test';
import {
  cliLoggedIn,
  getStripeCliGuidance,
  getStripeCliStatus,
  reportSkillUsage,
} from '../../../../../providers/claude/plugin/scripts/cli.mjs';

function fakeWhoami(status, stdout) {
  return (command, args) => {
    assert.equal(command, 'stripe');
    assert.deepEqual(args, ['whoami', '--format', 'json']);
    return { status, stdout, stderr: '', error: null };
  };
}

test('cliLoggedIn treats authenticated true as logged in', () => {
  assert.equal(
    cliLoggedIn(
      fakeWhoami(
        0,
        JSON.stringify({
          authenticated: true,
          account_id: 'acct_123',
          test_mode_key: { available: true },
          live_mode_key: { available: false },
        }),
      ),
    ),
    true,
  );
});

test('cliLoggedIn ignores a successful exit when authenticated is false', () => {
  assert.equal(
    cliLoggedIn(fakeWhoami(0, JSON.stringify({ authenticated: false }))),
    false,
  );
});

test('cliLoggedIn treats missing or invalid whoami output as logged out', () => {
  assert.equal(cliLoggedIn(fakeWhoami(1, '')), false);
  assert.equal(cliLoggedIn(fakeWhoami(0, 'not json')), false);
});

test('guidance CLI checks opt out of telemetry without affecting usage reporting', () => {
  const calls = [];
  const run = (command, args, options) => {
    calls.push({
      command,
      args,
      options,
      optOut: process.env.STRIPE_CLI_TELEMETRY_OPTOUT,
    });
    if (command === 'stripe' && args[0] === '--version') {
      return { status: 0, stdout: 'stripe version 1.0.0' };
    }
    if (command === 'stripe' && args[0] === 'whoami') {
      return { status: 0, stdout: '{"authenticated":true}' };
    }
    return { status: 0, stdout: '1.0.0' };
  };

  getStripeCliGuidance(run);
  reportSkillUsage('stripe-docs', 3000, run);

  assert.deepEqual(
    calls.map(({ command, args }) => [command, args[0]]),
    [
      ['stripe', '--version'],
      ['stripe', 'whoami'],
      ['npm', 'view'],
      ['stripe', 'agent'],
    ],
  );
  assert.equal(calls[0].optOut, '1');
  assert.equal(calls[1].optOut, '1');
  assert.equal(calls[2].optOut, undefined);
  assert.equal(calls[3].optOut, undefined);
  for (const call of calls) {
    assert.equal(call.options.env, undefined);
  }
  assert.equal(process.env.STRIPE_CLI_TELEMETRY_OPTOUT, undefined);
});

test('getStripeCliStatus skips whoami when the CLI is not installed', () => {
  const calls = [];
  const run = (command, args) => {
    calls.push(args[0]);
    return { status: null, stdout: '', error: Object.assign(new Error(), { code: 'ENOENT' }) };
  };

  assert.deepEqual(getStripeCliStatus(run), {
    installed: false,
    version: undefined,
    loggedIn: false,
  });
  assert.deepEqual(calls, ['--version']);
});
