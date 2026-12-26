/* NSIS가 실제로 풀 7z에서만 상대 경로를 가져온다. 설치 폴더에 놓인 목록은 신뢰하지 않는다. */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { path7za } = require('7zip-bin');

const [, , archive, output] = process.argv;
if (archive === 'multiUser') {
  // electron-builder #7921: 짧은 셸 경로를 NSIS_MAX_STRLEN 크기의 고정 버퍼로 읽으면
  // 첫 설치에서 System.dll이 간헐적으로 충돌한다. 문자열 끝까지만 복사한다.
  const template = fs.readFileSync(require.resolve('app-builder-lib/templates/nsis/multiUser.nsh'), 'utf8');
  const getDir = /^\s*\$\{StdUtils\.GetParameter\} \$R0 "D" ""/gm;
  const readPath = /System::Call '\*\$2\(&w\$\{NSIS_MAX_STRLEN\} \.s\)'\s+StrCpy \$0 \$1/;
  if (!readPath.test(template) || template.match(getDir)?.length !== 2) {
    throw new Error('Check multiUser.nsh before updating electron-builder');
  }
  fs.writeFileSync(output, template
    .replace('System::Store S', 'Push $1\n      Push $2')
    .replace('System::Store L', 'Pop $2\n      Pop $1')
    .replace(readPath, "System::Call 'kernel32::lstrcpynW(w .r0, p r2, i ${NSIS_MAX_STRLEN})'")
    .replace(getDir, '\n!ifdef BUILD_UNINSTALLER\n    StrCpy $R0 ""\n!else\n    StrCpy $R0 "$sdsRequestedDir"\n!endif'));
  process.exit(0);
}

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
  const size = /^Size = (\d+)$/m.exec(record)?.[1];
  if (!size || entries.has(name)) throw new Error('Invalid installer listing: ' + name);
  entries.set(name, attributes.startsWith('D') ? -1 : Number(size));
}
for (const name of ['SDStudio.exe', 'resources\\app.asar']) {
  if (!entries.get(name) || entries.get(name) < 0) throw new Error('Missing installer entry: ' + name);
}
// electron-builder가 앱 압축 해제 후 별도로 쓰는 항목.
entries.set('Uninstall SDStudio.exe', -2);
if (process.argv[4] === 'icon') entries.set('uninstallerIcon.ico', -2);

const manifest = output + '.list';
try {
  fs.writeFileSync(manifest, Array.from(entries, ([name, size]) => size + '\t' + name).join('\n'));
  const compiler = process.platform === 'win32'
    ? path.join(process.env.SystemRoot, 'Microsoft.NET/Framework/v4.0.30319/csc.exe')
    : 'mcs';
  execFileSync(compiler, [
    '/nologo', '/target:winexe', '/optimize+', '/warnaserror+', '/codepage:65001',
    '/out:' + output, '/resource:' + manifest + ',files',
    path.join(__dirname, 'InstallSafety.cs'),
    path.join(__dirname, 'Registration.cs'),
  ], { stdio: 'inherit' });
} finally {
  fs.unlinkSync(manifest);
}
