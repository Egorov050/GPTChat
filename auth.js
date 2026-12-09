'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { validateIDToken } = require('./protocol');
const ISSUER = 'https://auth.openai.com';
const RESOURCE = 'https://api.openai.com/v1';
const SCOPES = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
class Auth {
  constructor({ directory, secureStorage, fetch, open, changed = () => {}, filename = 'accounts.enc' }) {
    this.secure = secureStorage; this.fetch = fetch; this.open = open; this.changed = changed;
    this.file = path.join(directory, filename);
    this.db = { host: 'urn:uuid:' + crypto.randomUUID(), active: '', accounts: [] };
    try { this.db = JSON.parse(this.secure.decryptString(fs.readFileSync(this.file))); }
    catch (e) { if (fs.existsSync(this.file)) throw new Error('Не удалось открыть защищённое хранилище аккаунтов. Старые данные сохранены.'); }
  }
  save() {
    if (!this.secure.isEncryptionAvailable()) throw new Error('Недоступно защищённое хранилище macOS');
    fs.writeFileSync(this.file + '.tmp', this.secure.encryptString(JSON.stringify(this.db)), { mode: 0o600 });
    fs.chmodSync(this.file + '.tmp', 0o600); fs.renameSync(this.file + '.tmp', this.file);
  }
  account() { return this.db.accounts.find(a => a.key === this.db.active); }
  publicState() {
    return { active: this.db.active, connecting: !!this.pending, accounts: this.db.accounts.map(a => ({ key: a.key, label: `${a.email || a.subject.slice(0, 12)} · ${a.clientID.slice(-6)}`, signedIn: !!a.access_token, enabled: a.scopes?.includes('chatgpt.tokens.use.direct') })) };
  }
  async json(url, options = {}) {
    const response = await this.fetch(url, { ...options, signal: options.signal || AbortSignal.timeout(30000) });
    const data = await response.json();
    if (!response.ok) {
      const e = new Error(`HTTP ${response.status}: ${data.error?.message || data.error_description || data.detail || (typeof data.error === 'string' ? data.error : 'Ошибка авторизации')}`);
      e.code = typeof data.error === 'string' ? data.error : data.error?.code; throw e;
    }
    return data;
  }
  async discovery() {
    if (this.configuration) return this.configuration;
    const c = await this.json(ISSUER + '/.well-known/openid-configuration');
    if (c.issuer !== ISSUER || new URL(c.jwks_uri).origin !== ISSUER) throw new Error('Некорректная конфигурация авторизации');
    this.configuration = c; return c;
  }
  async verify(token, expected) {
    const c = await this.discovery();
    const jwks = await this.json(c.jwks_uri);
    return validateIDToken(token, jwks.keys, expected);
  }
  cancel() { this.pending?.cancel(new Error('Вход отменён')); }
  async signIn(key) {
    if (this.pending) throw new Error('Вход уже открыт. Завершите или отмените его.');
    const saved = this.db.accounts.find(a => a.key === key);
    if (key && !saved) throw new Error('Аккаунт не найден');
    const state = crypto.randomBytes(32).toString('base64url');
    const nonce = crypto.randomBytes(32).toString('base64url');
    const verifier = crypto.randomBytes(48).toString('base64url');
    this.save(); // Persist the host ID before its first sign-in.
    let timer, finished = false;
    const server = http.createServer();
    const result = new Promise((resolve, reject) => {
      const finish = (error, value) => {
        if (finished) return; finished = true; clearTimeout(timer); server.close();
        error ? reject(error) : resolve(value);
      };
      this.pending = { cancel: error => finish(error) };
      server.on('error', error => finish(error));
      server.on('request', (req, res) => {
        const url = new URL(req.url, 'http://127.0.0.1');
        res.setHeader('Content-Type', 'text/plain; charset=utf-8'); res.setHeader('Cache-Control', 'no-store');
        if (req.method !== 'GET' || url.pathname !== '/auth/callback') { res.writeHead(404).end(); return; }
        if (url.searchParams.get('state') !== state) { res.writeHead(400).end('Неверный state.'); return; }
        if (url.searchParams.has('error')) { res.end('Вход не завершён. Вернитесь в GPT Chat.'); finish(new Error('Разрешение не предоставлено: ' + url.searchParams.get('error'))); return; }
        const code = url.searchParams.get('code');
        const clientID = url.searchParams.get('client_id') || saved?.clientID;
        if (!code || !clientID || clientID === 'dynamic_agent_client' || (saved && clientID !== saved.clientID)) {
          res.writeHead(400).end('Некорректный результат регистрации.'); finish(new Error('Не получен корректный client_id')); return;
        }
        res.end('Можно вернуться в GPT Chat. Приложение завершает проверку входа.');
        finish(null, { code, clientID });
      });
      timer = setTimeout(() => finish(new Error('Время входа истекло. Попробуйте снова.')), 5 * 60000);
    });
    result.catch(() => {});
    this.changed();
    try {
      await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
      const redirect = `http://127.0.0.1:${server.address().port}/auth/callback`;
      const params = new URLSearchParams({ client_id: saved?.clientID || 'dynamic_agent_client', ext_agent_host_id: this.db.host, response_type: 'code', redirect_uri: redirect, scope: SCOPES, resource: RESOURCE, state, nonce, code_challenge_method: 'S256', code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url') });
      if (!saved) params.set('agent_name_hint', 'GPT Chat');
      if (saved?.id_token) params.set('id_token_hint', saved.id_token);
      if (saved?.email) params.set('login_hint', saved.email);
      if (saved && !saved.scopes?.includes('chatgpt.tokens.use.direct')) params.set('prompt', 'consent');
      await this.open(ISSUER + '/api/accounts/authorize?' + params);
      const { code, clientID } = await result;
      const tokens = await this.json(ISSUER + '/api/accounts/oauth/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', client_id: clientID, code, code_verifier: verifier, redirect_uri: redirect, resource: RESOURCE }) });
      if (!tokens.access_token || tokens.token_type?.toLowerCase() !== 'bearer') throw new Error('Не получен access token');
      const claims = await this.verify(tokens.id_token, { clientID, nonce, subject: saved?.subject });
      const account = { key: clientID + ':' + claims.sub, clientID, subject: claims.sub, email: claims.email, ...tokens, scopes: String(tokens.scope || '').split(' '), expiresAt: Date.now() + tokens.expires_in * 1000 };
      this.db.accounts = this.db.accounts.filter(a => a.key !== account.key); this.db.accounts.push(account); this.db.active = account.key;
      this.save(); this.changed(); return account;
    } finally { clearTimeout(timer); server.close(); this.pending = null; this.changed(); }
  }
  select(key) {
    if (!this.db.accounts.some(a => a.key === key)) throw new Error('Аккаунт не найден');
    this.db.active = key; this.save(); this.changed();
  }
  async access() {
    const a = this.account();
    if (!a?.access_token) throw new Error('Войдите через Continue with ChatGPT');
    if (!a.scopes.includes('chatgpt.tokens.use.direct')) throw new Error('При входе не разрешено использование подписки. Войдите повторно и предоставьте разрешение.');
    if (a.expiresAt > Date.now() + 60000) return a.access_token;
    if (this.refreshing) return this.refreshing;
    this.refreshing = (async () => {
      try {
        if (!a.refresh_token) throw new Error('Войдите повторно, чтобы продлить доступ');
        const tokens = await this.json(ISSUER + '/api/accounts/oauth/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'refresh_token', client_id: a.clientID, refresh_token: a.refresh_token, resource: RESOURCE }) });
        if (tokens.id_token) await this.verify(tokens.id_token, { clientID: a.clientID, subject: a.subject });
        if (!tokens.access_token || !tokens.refresh_token) throw new Error('Некорректный ответ продления сессии');
        Object.assign(a, tokens, { scopes: String(tokens.scope || a.scopes.join(' ')).split(' '), expiresAt: Date.now() + tokens.expires_in * 1000 });
        this.save(); this.changed(); return a.access_token;
      } catch (e) {
        if (['invalid_grant', 'invalid_refresh_token', 'token_expired', 'refresh_token_expired', 'refresh_token_invalidated', 'refresh_token_reused'].includes(e.code)) {
          delete a.access_token; delete a.refresh_token; delete a.id_token; this.save(); this.changed();
        }
        throw e;
      }
    })();
    try { return await this.refreshing; } finally { this.refreshing = null; }
  }
  async signOut() {
    const a = this.account(); if (!a) return;
    let revoked = true;
    try {
      if (a.refresh_token) {
        const c = await this.discovery();
        if (new URL(c.revocation_endpoint).origin !== ISSUER) throw new Error('Некорректный endpoint');
        const response = await this.fetch(c.revocation_endpoint, { method: 'POST', body: new URLSearchParams({ token: a.refresh_token, token_type_hint: 'refresh_token', client_id: a.clientID }), signal: AbortSignal.timeout(15000) });
        if (!response.ok) throw new Error('Revocation failed');
      }
    } catch { revoked = false; }
    delete a.access_token; delete a.refresh_token; delete a.id_token;
    this.save(); this.changed(); return revoked;
  }
}
module.exports = { Auth };
