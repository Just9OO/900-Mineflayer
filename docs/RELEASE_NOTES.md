900 Mineflayer is now an app for Windows and Android.

Version 3.2.0 requires a Google sign-in before the app can be used, so your servers, bots and
settings always follow you across Windows and Android. Earlier versions also added automatic
updates for both apps.

| Download | For |
|---|---|
| `900-Mineflayer-Setup-3.2.0.exe` | Windows 10 and 11, installer |
| `900-Mineflayer-Portable-3.2.0.exe` | Windows 10 and 11, no installation |
| `900-Mineflayer-3.2.0-arm64.apk` | Most Android phones (Android 7.0+) |
| `900-Mineflayer-3.2.0-armv7.apk` | Older 32-bit phones (Android 7.0+) |
| `900-Mineflayer-3.2.0-x86_64.apk` | Emulators and x86 devices |
| `900-Mineflayer-3.2.0-universal.apk` | Any of the above, larger download |

The Windows files are not code-signed, so SmartScreen may ask you to confirm (More info, Run anyway).

Android builds are signed with a temporary key unless a release key is configured. If a later version refuses to install, export your settings, uninstall the old app and install the new one. See [BUILD.md](https://github.com/Just9OO/900-Mineflayer/blob/main/docs/BUILD.md).

The terminal client (`node bot.js`) still works as before.
