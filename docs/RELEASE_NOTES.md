900 Mineflayer is now an app for Windows and Android.

Version 3.4.0 fixes sign-in (Google and email/password) on Android: the bundled Node runtime had no
way to verify any HTTPS connection at all, so every attempt failed behind the scenes with "unable to
get local issuer certificate" even when the Google sign-in page itself reported success. The app now
ships its own trusted certificate bundle for that. The browser page shown during Google sign-in also
only reports success once the sign-in has actually finished, instead of as soon as Google redirects
back to the app.

Earlier versions added email/password sign-up and sign-in built into the app, Google sign-in as an
alternative, cross-device settings sync, and automatic updates for both apps. An account is required
before the app can be used.

| Download | For |
|---|---|
| `900-Mineflayer-Setup-3.4.0.exe` | Windows 10 and 11, installer |
| `900-Mineflayer-Portable-3.4.0.exe` | Windows 10 and 11, no installation |
| `900-Mineflayer-3.4.0-arm64.apk` | Most Android phones (Android 7.0+) |
| `900-Mineflayer-3.4.0-armv7.apk` | Older 32-bit phones (Android 7.0+) |
| `900-Mineflayer-3.4.0-x86_64.apk` | Emulators and x86 devices |
| `900-Mineflayer-3.4.0-universal.apk` | Any of the above, larger download |

The Windows files are not code-signed, so SmartScreen may ask you to confirm (More info, Run anyway).

Android builds are signed with a temporary key unless a release key is configured. If a later version refuses to install, export your settings, uninstall the old app and install the new one. See [BUILD.md](https://github.com/Just9OO/900-Mineflayer/blob/main/docs/BUILD.md).

The terminal client (`node bot.js`) still works as before.
