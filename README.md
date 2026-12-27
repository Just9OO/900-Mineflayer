<div align="center">

<img src="assets/logo.svg" width="96" alt="900 Mineflayer logo">

# 900 Mineflayer

**Run Minecraft bots from a Windows or Android app, with one account or many.**

![Minecraft](https://img.shields.io/badge/Minecraft-1.12%20to%2026.1-3B82F6)
![mineflayer](https://img.shields.io/badge/mineflayer-4.39%2B-F97316)
![Windows](https://img.shields.io/badge/Windows-10%20%7C%2011-8B919C)
![Android](https://img.shields.io/badge/Android-7.0%2B-22C55E)
![Accounts](https://img.shields.io/badge/Accounts-Offline%20mode-DC2626)

[**Download**](https://github.com/Just9OO/900-Mineflayer/releases/latest) · [Screenshots](#screenshots) · [Features](#features) · [Install](#installation) · [Usage](#usage) · [Build](docs/BUILD.md)

</div>

---

## Screenshots

<p align="center"><img src="docs/screenshots/windows-dashboard.png" width="820" alt="Dashboard on Windows"></p>

<p align="center">
<img src="docs/screenshots/android-dashboard.png" width="250" alt="Dashboard on Android">
<img src="docs/screenshots/android-console.png" width="250" alt="Console on Android">
<img src="docs/screenshots/android-control.png" width="250" alt="Controls on Android">
</p>

| | |
|---|---|
| ![Controls and auto build](docs/screenshots/windows-control.png) | ![Logs](docs/screenshots/windows-logs.png) |
| ![Settings](docs/screenshots/windows-settings.png) | ![Light theme](docs/screenshots/windows-light.png) |

These are captured by the automated build from the packaged apps, connected to a real Minecraft 1.21.4 server.

## Features

**App**
- Dashboard with status, ping, uptime, health, current activity, Start / Stop / Restart and a live feed
- Console with chat, Tab completion and a list of every command
- Logs page with levels, search, auto-scroll, copy, export and clear
- Inventory and server menus you can click, player list, scoreboard and nearby mobs
- Dark and light themes, settings import and export, notifications

**Accounts**
- Main mode for one account, Bots mode for many on the same server
- Shared password, or a different one per bot
- Bots join one at a time and request very few chunks to save data and memory

**Control**
- Hold-to-move pad, look controls, sneak, sprint, attack and use
- Keyboard driving, follow, come and go to coordinates
- Inventory, server menus and `/trade` windows
- Clickable chat messages can be pressed in the app

**Automation**
- Mob farming with a choice of which mobs to hit (players are never attacked)
- Auto eat, repeated commands and lines that run on every join

**Building**
- Builds `.litematic` schematics with one bot or all of them together
- Takes materials from chests you choose

## Installation

Download from the [latest release](https://github.com/Just9OO/900-Mineflayer/releases/latest). Nothing else needs to be installed.

### Windows 10 and 11

| File | |
|---|---|
| `900-Mineflayer-Setup-3.0.0.exe` | Installer with Start menu shortcut |
| `900-Mineflayer-Portable-3.0.0.exe` | Runs without installing |

The files are not code-signed, so SmartScreen may warn the first time: choose **More info**, then **Run anyway**.

### Android 7.0 and newer

| File | |
|---|---|
| `900-Mineflayer-3.0.0-arm64.apk` | Most phones |
| `900-Mineflayer-3.0.0-armv7.apk` | Older 32-bit phones |
| `900-Mineflayer-3.0.0-universal.apk` | Not sure which one you need |
| `900-Mineflayer-3.0.0-x86_64.apk` | Emulators |

1. Open the downloaded APK and allow installing from that source.
2. Allow notifications when asked. The notification keeps the bots connected while the app is in the background.
3. If the phone still closes the app, turn off battery optimisation for it in the system settings.

### Termux terminal client

The original terminal client still works and needs Node.js 22 or newer.

```bash
pkg install nodejs git
git clone https://github.com/Just9OO/900-Mineflayer
cd 900-Mineflayer
npm install
node bot.js
```

The servers must be Java Edition 1.12 to 26.1 in offline mode.

## Getting started

1. Enter the server address and a username on the Dashboard, then press **Start**.
2. Type in the Console to chat. A login or register question appears as a dialog, with the password hidden.
3. For many accounts, open **Bots**, choose **Many bots**, then press **Start** on the Dashboard.
4. For auto build, open **Control**, import a `.litematic` file and follow the steps below.

## Usage

The commands work in the app's Console and in the terminal client. Plain text is sent as chat, `/command` goes to the server and `.command` controls the client.
Type `.help`, or press **Commands** in the app, to see every command.

### Terminal keys

| Key | Action |
|---|---|
| `Tab` | Complete a name or command (press again for the next match) |
| `Tab` on an empty line | Open the menu |
| `Ctrl+P` / `Ctrl+N` | Previous and next sent line |
| `Esc` | Go back |

### Joining

| Command | Action |
|---|---|
| `.connect <ip[:port]>` | Join a server |
| `.login` / `.register` | Log in or register (password is hidden) |
| `.rejoin` / `.disconnect` | Reconnect or leave |
| `.version <version>` | Choose the game version, or `auto` |

### Movement

| Command | Action |
|---|---|
| `.move` | Drive with `w a s d`, turn with `q e`, jump with space |
| `.w` `.s` `.a` `.d` `[blocks]` | Step in one direction |
| `.come [player]` / `.follow <player>` | Walk to or follow a player |
| `.goto <x> <z>` | Walk to a spot in a straight line |
| `.bot-check` | Move and look around for servers that lock chat for idle players |
| `.stop` | Stop moving |

### Items and automation

| Command | Action |
|---|---|
| `.inv` / `.gui` | Inventory or the open server window |
| `.offer <item>` / `.confirm` | Add an item to a trade and confirm it |
| `.farm [mobs]` | Hit mobs in reach, for example `.farm zombie, skeleton` |
| `.guard <player>` | Follow a player and hit mobs on the way |
| `.eat on` / `.every 30 .use` | Auto eat, or repeat a command |
| `.auto off` | Stop all automation |

### Bots mode

| Command | Action |
|---|---|
| `.client bots` | Switch to Bots mode (`.client main` to go back) |
| `.connect <ip> <count>` | Join that many bots |
| `.dash` | Live list of every bot |
| `.all <text or /command>` | Send from every bot |
| `.on <name> <command>` | Run a command on one bot |
| `.watch <name>` | Choose whose chat you see |
| `.password [name]` | Set the shared password or one bot's password |

## Auto build

> [!NOTE]
> Auto build is new. Test it with a small schematic before using it for anything important.

1. Import the `.litematic` file on the Control page. In the terminal, put it in Download or `schematics/`.
2. Load it with `.build load <name>`.
3. Place it with `.build at <x> <y> <z>` using the Origin shown in Litematica, or `.build here`.
4. Stand near your supply chests and type `.chest scan`.
5. Check `.build materials` and fill the chests.
6. Start with `.build start`.

| Command | Action |
|---|---|
| `.build rotate 0\|90\|180\|270` | Rotate before placing |
| `.build status` / `.build stop` | Progress, or pause |
| `.build scaffold <blocks>` | Blocks used for temporary supports |
| `.build replace off` | Do not break blocks that are in the way |
| `.chest add <x> <y> <z>` / `.chest list` | Manage supply chests by hand |

Bots do not craft, so chests need finished items, plus a hoe or shovel if the build needs them.
Chest contents, entities and sign text are not copied.

## Your data

| Platform | Location |
|---|---|
| Windows | `%APPDATA%\900 Mineflayer` |
| Android | Private app storage (use **Export** in Settings for a copy) |
| Terminal | The project folder |

`config.json` holds settings, `bot.log` holds errors and `schematics/` holds your schematic files. Chat is never written to the log file, and passwords are masked wherever text is shown or saved.

> [!WARNING]
> Saved passwords are stored in plain text in `config.json`. Settings exports leave them out unless you ask for them.

## How it works

```
ui/          interface shared by Windows and Android
desktop/     Electron shell
android/     Android app (Java) with an embedded Node.js runtime
src/         bot engine, also used by the terminal client
└── bridge/  connects the engine to the interface with JSON messages
bot.js       terminal entry point
```

The engine runs in its own process, so a crash there is restarted without closing the window.

## Troubleshooting

| Problem | Try |
|---|---|
| Server keeps pulling you back | Change the movement engine or view distance in Settings |
| Cannot join | Set the version with `.version`, then `.rejoin` |
| Bots get kicked while joining | Raise the join gap with `.delay` |
| Chat is locked on a new server | Run `.bot-check` |
| Something else | Run `.report`, export the logs and open an issue |

## Fair use

Only run bots on servers that allow them. Check the rules before using automation.
