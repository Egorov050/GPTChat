const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { Auth } = require('../auth');
test('OAuth uses fresh PKCE and verifies callback state, nonce and issued client ID', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gptchat-oauth-test-'));
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  let authorization, exchanged = false;
  const auth = new Auth({ directory, secureStorage: { isEncryptionAvailable: () => true, encryptString: text => Buffer.from(text), decryptString: buffer => buffer.toString() },
    open: async address => {
      authorization = new URL(address);
      const callback = new URL(authorization.searchParams.get('redirect_uri'));
      const bad = new URL(callback); bad.search = new URLSearchParams({ state: 'wrong', code: 'test-code', client_id: 'issued-client' });
      assert.equal((await fetch(bad)).status, 400);
      callback.search = new URLSearchParams({ state: authorization.searchParams.get('state'), code: 'test-code', client_id: 'issued-client' });
      assert.equal((await fetch(callback)).status, 200);
    },
    fetch: async (url, options) => {
      if (url.endsWith('/.well-known/openid-configuration')) return new Response(JSON.stringify({ issuer: 'https://auth.openai.com', jwks_uri: 'https://auth.openai.com/jwks' }));
      if (url.endsWith('/jwks')) return new Response(JSON.stringify({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'testing', alg: 'RS256' }] }));
      const params = options.body;
      assert.equal(params.get('client_id'), 'issued-client');
      assert.equal(crypto.createHash('sha256').update(params.get('code_verifier')).digest('base64url'), authorization.searchParams.get('code_challenge'));
      assert.equal(params.get('redirect_uri'), authorization.searchParams.get('redirect_uri'));
      assert.equal(params.get('resource'), 'https://api.openai.com/v1'); exchanged = true;
      const h = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'testing' })).toString('base64url');
      const p = Buffer.from(JSON.stringify({ sub: 'test-account', iss: 'https://auth.openai.com', aud: 'issued-client', exp: Math.floor(Date.now()/1000)+3600, nonce: authorization.searchParams.get('nonce') })).toString('base64url');
      const id_token = h + '.' + p + '.' + crypto.sign('sha256', Buffer.from(h + '.' + p), privateKey).toString('base64url');
      return new Response(JSON.stringify({ id_token, access_token: 'test-access', refresh_token: 'test-refresh', expires_in: 3600, token_type: 'Bearer', scope: 'openid resource.invoke chatgpt.tokens.use.direct' }));
    }
  });
  const host = auth.db.host;
  const account = await auth.signIn();
  assert.ok(exchanged); assert.equal(auth.db.host, host); assert.equal(account.subject, 'test-account');
  assert.equal(authorization.searchParams.get('client_id'), 'dynamic_agent_client');
  assert.equal(await auth.access(), 'test-access');
  assert.equal(fs.statSync(path.join(directory, 'accounts.enc')).mode & 0o777, 0o600);
  assert.equal(JSON.stringify(auth.publicState()).includes('test-access'), false);
  fs.rmSync(directory, { recursive: true });
});
