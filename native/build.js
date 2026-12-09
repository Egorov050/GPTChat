const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
module.exports = function buildNative() {
  if (process.platform !== 'darwin') return;
  const cache = path.join(os.homedir(), 'Library/Caches/node-gyp');
  const headers = fs.readdirSync(cache).map(version => path.join(cache, version, 'include/node')).find(directory => fs.existsSync(path.join(directory, 'node_api.h')));
  if (!headers) throw new Error('Node-API headers are required to build the cursor module');
  const target = path.join(__dirname, 'cursor_privacy.node');
  execFileSync('/usr/bin/clang++', ['-std=c++17', '-arch', 'arm64', '-fobjc-arc', '-dynamiclib', '-undefined', 'dynamic_lookup', '-I', headers, '-framework', 'Cocoa', '-framework', 'ApplicationServices', path.join(__dirname, 'cursor_privacy.mm'), '-o', target], { stdio: 'inherit' });
  execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', target], { stdio: 'inherit' });
};
