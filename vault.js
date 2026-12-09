'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
class LocalVault {
  constructor(directory) {
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 }); fs.chmodSync(directory, 0o700);
    const file = path.join(directory, 'credentials.key');
    if (!fs.existsSync(file)) fs.writeFileSync(file, crypto.randomBytes(32), { flag: 'wx', mode: 0o600 });
    fs.chmodSync(file, 0o600); this.key = fs.readFileSync(file);
    if (this.key.length !== 32) throw new Error('Повреждён локальный ключ');
  }
  isEncryptionAvailable() { return true; }
  encryptString(text) {
    const iv = crypto.randomBytes(12), cipher = crypto.createCipheriv('aes-256-gcm', this.key, iv);
    const ciphertext = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
    return Buffer.concat([Buffer.from([1]), iv, cipher.getAuthTag(), ciphertext]);
  }
  decryptString(buffer) {
    if (buffer.length < 29 || buffer[0] !== 1) throw new Error('Некорректное локальное хранилище');
    const decipher = crypto.createDecipheriv('aes-256-gcm', this.key, buffer.subarray(1, 13));
    decipher.setAuthTag(buffer.subarray(13, 29));
    return Buffer.concat([decipher.update(buffer.subarray(29)), decipher.final()]).toString('utf8');
  }
}
module.exports = { LocalVault };
