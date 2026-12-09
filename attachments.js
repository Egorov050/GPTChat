'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const MAX_FILE = 20 * 1024 * 1024, MAX_TOTAL = 40 * 1024 * 1024, MAX_COUNT = 5;
const types = {
  pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  rtf: 'application/rtf', odt: 'application/vnd.oasis.opendocument.text',
};
for (const extension of 'txt md markdown csv tsv json jsonl yaml yml xml html htm css scss py ipynb js jsx mjs cjs ts tsx sql log sh bash zsh swift c cpp h hpp java kt go rs rb php r tex srt vtt svg diff patch toml ini cfg'.split(' ')) types[extension] = 'text/plain';
class AttachmentStore {
  constructor(directory) { this.directory = path.join(directory, 'attachments'); }
  async addPNG(bytes, name, existing = []) {
    if (!Buffer.isBuffer(bytes) || !bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) throw new Error('Некорректный снимок экрана');
    if (existing.length >= MAX_COUNT) throw new Error('Можно прикрепить до 5 файлов');
    if (bytes.length > MAX_FILE || existing.reduce((sum, f) => sum + f.size, 0) + bytes.length > MAX_TOTAL) throw new Error('Снимок превышает лимит вложений: 20 МБ на файл, 40 МБ суммарно');
    await fs.mkdir(this.directory, { recursive: true, mode: 0o700 });
    const metadata = { id: crypto.randomUUID(), name: path.basename(name), size: bytes.length, mime: 'image/png', kind: 'image' };
    await fs.writeFile(this.filename(metadata.id), bytes, { mode: 0o600, flag: 'wx' });
    return metadata;
  }
  filename(id) { if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error('Некорректное вложение'); return path.join(this.directory, id); }
  async add(filename, existing = []) {
    if (existing.length >= MAX_COUNT) throw new Error('Можно прикрепить до 5 файлов');
    const extension = path.extname(filename).slice(1).toLowerCase(), mime = types[extension];
    if (!mime) throw new Error('Этот формат пока не поддерживается: ' + (extension || 'без расширения'));
    const handle = await fs.open(filename, 'r'); let bytes;
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || !stat.size) throw new Error('Выберите непустой обычный файл');
      if (stat.size > MAX_FILE) throw new Error('Один файл может быть размером до 20 МБ');
      if (existing.reduce((sum, f) => sum + f.size, 0) + stat.size > MAX_TOTAL) throw new Error('Суммарный размер вложений — до 40 МБ');
      bytes = Buffer.alloc(stat.size + 1); let offset = 0;
      while (offset < bytes.length) { const result = await handle.read(bytes, offset, bytes.length - offset, null); if (!result.bytesRead) break; offset += result.bytesRead; }
      if (offset !== stat.size) throw new Error('Файл изменился во время чтения; выберите его ещё раз');
      bytes = bytes.subarray(0, offset);
    } finally { await handle.close(); }
    await fs.mkdir(this.directory, { recursive: true, mode: 0o700 });
    const metadata = { id: crypto.randomUUID(), name: path.basename(filename), size: bytes.length, mime, kind: mime.startsWith('image/') ? 'image' : 'file' };
    await fs.writeFile(this.filename(metadata.id), bytes, { mode: 0o600, flag: 'wx' });
    return metadata;
  }
  async remove(id) { await fs.unlink(this.filename(id)).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
  async messages(messages) {
    const total = messages.reduce((sum, m) => sum + (m.attachments || []).reduce((n, f) => n + f.size, 0), 0);
    if (total > MAX_TOTAL) throw new Error('В контексте больше 40 МБ файлов. Начните новый чат или сократите контекст в настройках.');
    return Promise.all(messages.map(async message => {
      if (!message.attachments?.length) return { role: message.role, content: message.text };
      const content = [{ type: 'input_text', text: message.text || 'Изучи прикреплённые файлы.' }];
      for (const file of message.attachments) {
        let bytes; try { bytes = await fs.readFile(this.filename(file.id)); } catch { throw new Error('Не найдено сохранённое вложение: ' + file.name); }
        if (file.mime === 'text/plain') {
          let text; try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { throw new Error('Сохраните текстовый файл в UTF-8: ' + file.name); }
          content.push({ type: 'input_text', text: `Файл «${file.name}»:\n\n${text}` }); continue;
        }
        const data = `data:${file.mime};base64,${bytes.toString('base64')}`;
        content.push(file.kind === 'image' ? { type: 'input_image', image_url: data } : { type: 'input_file', filename: file.name, file_data: data });
      }
      return { role: message.role, content };
    }));
  }
}
module.exports = { AttachmentStore, extensions: Object.keys(types) };
