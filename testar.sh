#!/usr/bin/env bash
set -e
[ -d base ] || git clone https://github.com/Venturas23-code/Music-VM.git base
mkdir -p base/mobile
cp -r java *.js *.jsx *.mjs *.json *.css *.html base/mobile/
cd base/mobile
[ -d node_modules ] || npm install
rm -rf android
npm run android
cd android
./gradlew installDebug
adb shell am start -n com.venturas.vm/.MainActivity