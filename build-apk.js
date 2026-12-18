// Build APK rilis (bertanda tangan) -> mobile/dist/Integrax-<versi>.apk
const path = require('node:path');
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');

const ANDROID = path.join(__dirname, 'android');
const findJdk = () => {
  if (process.env.JAVA_HOME) return process.env.JAVA_HOME;
  const base = 'C:\\Program Files\\Microsoft';
  const d = fs.existsSync(base) && fs.readdirSync(base).filter((n) => /^jdk-2[1-9]/.test(n)).sort().pop();
  if (!d) throw new Error('JDK 21 tidak ditemukan. Install: winget install Microsoft.OpenJDK.21');
  return path.join(base, d);
};
const sdk = process.env.ANDROID_HOME || path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk');
if (!fs.existsSync(path.join(sdk, 'platforms'))) throw new Error('Android SDK tidak ditemukan di ' + sdk);
fs.writeFileSync(path.join(ANDROID, 'local.properties'), `sdk.dir=${sdk.replace(/\\/g, '\\\\').replace(/:/g, '\\:')}\n`);
if (!fs.existsSync(path.join(__dirname, 'keystore', 'keystore.properties'))) {
  console.warn('PERINGATAN: keystore tidak ada - APK rilis tidak bertanda tangan & tidak bisa dipasang.');
}

const env = { ...process.env, JAVA_HOME: findJdk(), ANDROID_HOME: sdk };
const gradlew = path.join(ANDROID, process.platform === 'win32' ? 'gradlew.bat' : 'gradlew');
const r = spawnSync(gradlew, ['assembleRelease', '--console=plain', '-q'], { cwd: ANDROID, env, stdio: 'inherit', shell: process.platform === 'win32' });
if (r.status !== 0) process.exit(r.status || 1);

const gradle = fs.readFileSync(path.join(ANDROID, 'app', 'build.gradle'), 'utf8');
const ver = (/versionName "([^"]+)"/.exec(gradle) || [])[1] || '1.0';
const out = path.join(ANDROID, 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk');
if (!fs.existsSync(out)) throw new Error('APK tidak ditemukan: ' + out);
fs.mkdirSync(path.join(__dirname, 'dist'), { recursive: true });
const dest = path.join(__dirname, 'dist', `Integrax-${ver}.apk`);
fs.copyFileSync(out, dest);
console.log(`\nAPK siap: ${dest} (${(fs.statSync(dest).size / 1048576).toFixed(1)} MB)`);
