<div align="center">

<img src="assets/logo.svg" width="96" alt="900 Mineflayer logo">

# 900 Mineflayer

**A terminal client for Minecraft bots, with one account or many, built for Termux.**

![Minecraft](https://img.shields.io/badge/Minecraft-1.12%20to%2026.1-3B82F6)
![Node](https://img.shields.io/badge/Node.js-22%2B-22C55E)
![mineflayer](https://img.shields.io/badge/mineflayer-4.39%2B-F97316)
![Platform](https://img.shields.io/badge/Platform-Termux-8B919C)
![Accounts](https://img.shields.io/badge/Accounts-Offline%20mode-DC2626)

[Features](#features) · [Install](#installation) · [Usage](#usage) · [Auto build](#auto-build) · [Troubleshooting](#troubleshooting)

</div>

---

## Features

**Accounts**
- Main mode for one account, Bots mode for many on the same server
- Shared password, or a different one per bot
- Bots join one at a time and request very few chunks to save data and memory

**Control**
- Full screen interface with menus, Tab completion and chat history
- Keyboard driving, follow, come and go to coordinates
- Inventory, server menus and `/trade` windows
- Clickable chat messages can be pressed from the terminal

**Automation**
- Mob farming with a choice of which mobs to hit (players are never attacked)
- Auto eat, repeated commands and lines that run on every join

**Building**
- Builds `.litematic` schematics with one bot or all of them together
- Takes materials from chests you choose

## Requirements

| Component | Version |
|---|---|
| Node.js | 22 or newer |
| mineflayer | 4.39.1 or newer (installed by `npm install`) |
| Minecraft server | Java Edition 1.12 to 26.1, offline mode |

## Installation

On Termux:

```bash
pkg install nodejs git
git clone https://github.com/Just9OO/900-Mineflayer
cd 900-Mineflayer
npm install
node bot.js
```

To update later:

```bash
cd 900-Mineflayer
git pull
npm install
```

## Usage

Plain text is sent as chat, `/command` goes to the server and `.command` controls the client.
Press `Tab` on an empty line to open the menu, or type `.help` to see every command.

### Keys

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

1. Put the `.litematic` file in your Download folder or in a `schematics/` folder inside the project.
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

| Path | Contents |
|---|---|
| `config.json` | Settings, saved accounts, supply chests |
| `bot.log` | Errors and debug information, never chat or passwords |
| `schematics/` | Your schematic files |

> [!WARNING]
> Saved passwords are stored in plain text in `config.json`. Do not share that file. It is excluded from git.

## Project layout

```
bot.js            entry point
src/
├── session.js    Main mode connection
├── swarm.js      Bots mode
├── movement.js   movement and anti-AFK
├── builder.js    auto build (with litematic, placement, nav, chests)
├── ui.js         terminal interface
└── ...
```

## Troubleshooting

| Problem | Try |
|---|---|
| Server keeps pulling you back | `.engine` to switch movement, or `.viewdist normal` |
| Cannot join | Set the version with `.version`, then `.rejoin` |
| Bots get kicked while joining | Raise the join gap with `.delay` |
| Chat is locked on a new server | Run `.bot-check` |
| Something else | Run `.report` and open an issue with the output |

## Fair use

Only run bots on servers that allow them. Check the rules before using automation.
