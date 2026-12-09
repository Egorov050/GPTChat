const packager = require('@electron/packager');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
async function build() {
  const signing = require('./build-signing');
  const signer = signing.identity();
  require('./native/build')();
  await require('esbuild').build({ entryPoints: [path.join(__dirname, 'format.js')], bundle: true, splitting: true, format: 'esm', platform: 'browser', target: 'chrome140', minify: true,
    outdir: path.join(__dirname, 'rendered'), assetNames: 'assets/[name]-[hash]', chunkNames: 'chunks/[name]-[hash]', loader: { '.woff': 'file', '.woff2': 'file', '.ttf': 'file' }, logLevel: 'warning' });
  const version = require('electron/package.json').version;
  const cache = path.join(os.homedir(), 'Library/Caches/electron');
  const zip = `electron-v${version}-darwin-arm64.zip`;
  const cached = fs.existsSync(cache) ? fs.readdirSync(cache).map(d => path.join(cache, d)).find(d => fs.existsSync(path.join(d, zip))) : undefined;
  const outputs = await packager({ dir: __dirname, name: 'GPT Chat', platform: 'darwin', arch: 'arm64', out: path.join(__dirname, 'dist'), appBundleId: 'local.gpt.chat', electronZipDir: cached, overwrite: true,
    ignore: /^\/(\.git|\.github|\.release|\.downloads|release|scripts|dist|install-backup|vendor|\.toolchain|\.tinyasr-installed|\.tinyasr-download.pid|\.tinyasr-download.lock|\.venv|\.asr-installed|\.qwen17-installed|\.qwen17-download.pid|\.qwen17-download.lock|\.gigaam-installed|\.gigaam-download.pid|\.model-download.pid|\.model-download.lock|node_modules|models|wheels|test|benchmarks|__pycache__|build\.js|build-signing\.js|signing\.json|diagnose-network\.js|README\.md)/,
    extendInfo: { NSMicrophoneUsageDescription: 'Локальная диктовка с микрофона. Аудио обрабатывается на вашем Mac.', NSAudioCaptureUsageDescription: 'Расшифровка звука Zoom и других приложений по кнопке «Звук ноутбука». Микрофон при этом не записывается.' } });
  for (const output of outputs) {
    const bundle = path.join(output, 'GPT Chat.app');
    const config=process.argv.includes('--portable')?{portable:true,release:require('./release/config.json').tag}:{directory:__dirname};
    fs.writeFileSync(path.join(bundle,'Contents/Resources/app/runtime.json'),JSON.stringify(config));
    const description = signing.sign(bundle, signer);
    fs.writeFileSync(path.join(output,'signature.json'),JSON.stringify(description,null,2));
    console.log('Built and verified:', bundle);
  }
}
build().catch(e => { console.error(e); process.exitCode = 1; });
