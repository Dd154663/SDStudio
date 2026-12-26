/* NSIS가 실제로 풀 7z에서만 상대 경로를 가져온다. 설치 폴더에 놓인 목록은 신뢰하지 않는다. */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { path7za } = require('7zip-bin');

const [, , archive, output] = process.argv;
const listing = execFileSync(path7za, ['l', '-slt', '-ba', '-sccUTF-8', archive], {
  encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
});
const entries = new Map();
for (const record of listing.trim().split(/\r?\n\r?\n/)) {
  const name = /^Path = (.+)$/m.exec(record)?.[1].replaceAll('/', '\\');
  const attributes = /^Attributes = (.+)$/m.exec(record)?.[1];
  if (!name || !attributes || name.split('\\').some(part =>
    !part || /[<>:"|?*\x00-\x1f]|[. ]$/.test(part))) {
    throw new Error('Invalid installer entry: ' + name);
  }
  entries.set(name, attributes.startsWith('D') ? 'D' : 'F');
}
for (const name of ['SDStudio.exe', 'resources\\app.asar']) {
  if (entries.get(name) !== 'F') throw new Error('Missing installer entry: ' + name);
}
// electron-builder가 앱 압축 해제 후 별도로 쓰는 항목.
entries.set('Uninstall SDStudio.exe', 'F');
if (process.argv[4] === 'icon') entries.set('uninstallerIcon.ico', 'F');

const manifest = output + '.list';
try {
  fs.writeFileSync(manifest, Array.from(entries, ([name, kind]) => kind + name).join('\n'));
  const compiler = process.platform === 'win32'
    ? path.join(process.env.SystemRoot, 'Microsoft.NET/Framework/v4.0.30319/csc.exe')
    : 'mcs';
  execFileSync(compiler, [
    '/nologo', '/target:winexe', '/optimize+', '/warnaserror+', '/codepage:65001',
    '/out:' + output, '/resource:' + manifest + ',files',
    path.join(__dirname, 'InstallSafety.cs'),
  ], { stdio: 'inherit' });
} finally {
  fs.unlinkSync(manifest);
}
