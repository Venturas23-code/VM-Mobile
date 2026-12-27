// Ajusta o projeto Android gerado pelo Capacitor
import fs from 'node:fs';
const edit = (arq, de, para) => {
  const t = fs.readFileSync(arq, 'utf8');
  if (!t.match(de)) throw new Error(`Não achei ${de} em ${arq}`);
  fs.writeFileSync(arq, t.replace(de, para));
};
const app = 'android/app';
fs.cpSync('java', `${app}/src/main/java/com/venturas/vm`, { recursive: true });
edit(`${app}/build.gradle`, /dependencies \{/, `dependencies {
    implementation 'io.github.junkfood02.youtubedl-android:library:0.18.1'
    implementation 'io.github.junkfood02.youtubedl-android:ffmpeg:0.18.1'`);
edit('android/variables.gradle', /minSdkVersion = \d+/, 'minSdkVersion = 29');
edit(`${app}/src/main/AndroidManifest.xml`, '<application', '<application android:extractNativeLibs="true"');
edit(`${app}/build.gradle`, /android \{/, 'android {\n    packagingOptions { jniLibs { useLegacyPackaging = true } }');
