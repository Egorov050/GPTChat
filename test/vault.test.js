const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { LocalVault } = require('../vault');
test('stores credentials locally without OS keychain and detects tampering', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gptchat-vault-test-'));
  const first = new LocalVault(directory), encrypted = first.encryptString('test-credential');
  assert.equal(encrypted.includes(Buffer.from('test-credential')), false);
  const second = new LocalVault(directory);
  assert.equal(second.decryptString(encrypted), 'test-credential');
  const corrupt = Buffer.from(encrypted); corrupt[corrupt.length - 1] ^= 1;
  assert.throws(() => second.decryptString(corrupt));
  assert.equal(fs.statSync(path.join(directory, 'credentials.key')).mode & 0o777, 0o600);
  assert.equal(fs.statSync(directory).mode & 0o777, 0o700);
  fs.rmSync(directory, { recursive: true });
});
