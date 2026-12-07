import assert from 'node:assert/strict';
import { test } from 'node:test';
import { autoJunkReason } from '../src/lib/auto-junk.js';
import { securitySettingsSchema } from '../src/lib/phishing-rules.js';

test('auto-junk is disabled by default and isolated from advisory warnings', () => {
  const defaults = securitySettingsSchema.parse({});
  assert.equal(autoJunkReason(defaults, 'dangerous', 'dangerous', 'spam'), null);
  const rules = { ...defaults, autoJunkDangerous: true };
  assert.equal(autoJunkReason(rules, 'dangerous', 'dangerous', 'finance'), 'dangerous');
  assert.equal(autoJunkReason(rules, 'suspicious', 'dangerous', 'finance'), 'dangerous');
  assert.equal(autoJunkReason(rules, 'safe', 'dangerous', 'finance'), null);
  assert.equal(autoJunkReason(rules, 'suspicious', 'suspicious', 'finance'), null);
  const spam = { ...defaults, autoJunkSpam: true };
  assert.equal(autoJunkReason(spam, 'safe', 'safe', 'spam'), 'spam');
  assert.equal(autoJunkReason(spam, 'safe', 'safe', 'marketing'), null);
});
