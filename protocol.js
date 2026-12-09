'use strict';
const crypto = require('node:crypto');
function validateIDToken(token, keys, { clientID, nonce, subject, now = Date.now() / 1000 }) {
  const parts = token?.split('.');
  if (parts?.length !== 3) throw new Error('Некорректный ID token');
  const header = JSON.parse(Buffer.from(parts[0], 'base64url'));
  const claims = JSON.parse(Buffer.from(parts[1], 'base64url'));
  if (!['RS256', 'ES256'].includes(header.alg)) throw new Error('Неподдерживаемая подпись');
  const jwk = keys.find(k => k.kid === header.kid && (!k.alg || k.alg === header.alg) && (!k.use || k.use === 'sig'));
  if (!jwk || (header.alg === 'RS256' ? jwk.kty !== 'RSA' : jwk.kty !== 'EC')) throw new Error('Не найден ключ подписи');
  const publicKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  const key = header.alg === 'ES256' ? { key: publicKey, dsaEncoding: 'ieee-p1363' } : publicKey;
  if (!crypto.verify('sha256', Buffer.from(parts[0] + '.' + parts[1]), key, Buffer.from(parts[2], 'base64url'))) throw new Error('Неверная подпись');
  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (claims.iss !== 'https://auth.openai.com' || !audience.includes(clientID) || (audience.length > 1 && claims.azp !== clientID)) throw new Error('Несоответствие issuer / audience');
  if (!Number.isFinite(claims.exp) || claims.exp <= now || (claims.nbf && claims.nbf > now + 30)) throw new Error('ID token истёк или ещё не действителен');
  if ((nonce && claims.nonce !== nonce) || !claims.sub || (subject && claims.sub !== subject)) throw new Error('Несоответствие аккаунта или nonce');
  return claims;
}
async function consumeSSE(body, onEvent) {
  let buffer = '';
  const decoder = new TextDecoder();
  for await (const chunk of body) {
    buffer = (buffer + decoder.decode(chunk, { stream: true })).replace(/\r\n/g, '\n');
    let boundary;
    while ((boundary = buffer.indexOf('\n\n')) >= 0) {
      const event = buffer.slice(0, boundary); buffer = buffer.slice(boundary + 2);
      const data = event.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).trimStart()).join('\n');
      if (data && data !== '[DONE]') onEvent(JSON.parse(data));
    }
  }
  // Responses requires a terminal event; an incomplete final frame is not treated as completion.
}
function modelCatalog(payload) {
  return (payload.models || []).filter(m => m.visibility === 'list' && typeof m.slug === 'string').map(m => {
    const model = { id: m.slug, name: m.display_name || m.slug };
    if (Array.isArray(m.supported_reasoning_levels)) model.efforts = m.supported_reasoning_levels.map(e => typeof e === 'string' ? e : e.effort).filter(e => typeof e === 'string');
    if (typeof m.default_reasoning_level === 'string') model.defaultEffort = m.default_reasoning_level;
    return model;
  });
}
function reasoningEffort(model, speed, explicit) {
  const efforts = model?.efforts || [];
  if (efforts.includes(explicit)) return explicit;
  const preferences = {
    fast: ['none', 'minimal', 'low', 'medium', 'high'],
    normal: ['medium', model?.defaultEffort, 'low', 'high', 'minimal', 'none'],
    deep: ['high', 'xhigh', 'max', 'ultra', 'medium', 'low'],
    maximum: ['ultra', 'max', 'xhigh', 'high', 'medium', 'low']
  }[speed] || [];
  return preferences.find(e => efforts.includes(e));
}
function repeatText(text) {
  const reminder = 'Следуй правилам, которые мы указали в чате.';
  return text.trimEnd().endsWith(reminder) ? text : text.trimEnd() + '\n\n' + reminder;
}
module.exports = { validateIDToken, consumeSSE, modelCatalog, reasoningEffort, repeatText };
