# Building 900 Mineflayer

Every push to `main` runs [`.github/workflows/build.yml`](../.github/workflows/build.yml), which builds both apps, tests them against a real Minecraft server and publishes the release. The steps below do the same on your own computer.

## Windows

Needs Windows 10 or 11 and Node.js 22.

```bash
cd desktop
npm install
npm run dist     # installer and portable exe in desktop/dist
npm start        # run without packaging
```

## Android

Needs Linux (or WSL), Node.js 22, Python 3, JDK 17, the Android SDK (platform 35) and `readelf` from binutils.

```bash
python3 scripts/prepare-android.py   # bundles the engine and downloads Node.js for each processor type
cd android
./gradlew assembleRelease            # APKs in app/build/outputs/apk
```

`prepare-android.py` takes the Node.js runtime from the official Termux packages and checks each file's SHA-256.

### Signing key

Without a key the APKs are signed with a debug key that is new on every build machine, so a newer APK cannot be installed over an older one. To keep updates working, create a key once:

```bash
keytool -genkeypair -v -keystore release.keystore -alias mineflayer -keyalg RSA -keysize 2048 -validity 10000
base64 -w0 release.keystore
```

Then add these repository secrets under **Settings, Secrets and variables, Actions**:

| Secret | Value |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | Output of the `base64` command |
| `ANDROID_KEYSTORE_PASSWORD` | Keystore password |
| `ANDROID_KEY_ALIAS` | `mineflayer` |

Keep the keystore file somewhere safe and never commit it.

### Google sign-in

Without these two secrets the apps still build, just without "Sign in with Google" in Settings (the button errors out).

| Secret | Value |
|---|---|
| `OAUTH_CLIENT_ID` | The "Desktop app" OAuth client's Client ID, from Google Cloud Console → APIs & Services → Credentials |
| `OAUTH_CLIENT_SECRET` | That same client's Client secret |

`scripts/write-oauth-keys.js` writes these into `src/oauth-keys.js` at build time, which is in `.gitignore` and must never be committed — treat these two values like the keystore password above.

## Checks

| Script | What it does |
|---|---|
| `scripts/test-server.sh 1.21.4 <folder>` | Starts an offline-mode vanilla server (needs Java 21). It accepts the Minecraft EULA for that server |
| `node scripts/engine-check.js 127.0.0.1:25565` | Drives the engine: join, chat, movement, bots, settings |
| `scripts/android-check.sh <apk> <folder>` | Installs on an emulator, joins the server and checks background running |

The Windows build is checked by starting the packaged app with `MCBOT_SMOKE=127.0.0.1:25565`, which joins the server and saves a screenshot of each page to `MCBOT_SHOTS`.

## Releasing a new version

1. Change the version in `package.json`, `desktop/package.json`, `android/app/build.gradle` (`versionName` and `versionCode`) and the workflow.
2. Update `docs/RELEASE_NOTES.md`.
3. Push to `main`.
