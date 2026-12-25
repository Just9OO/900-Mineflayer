# 900 Mineflayer

A terminal Minecraft bot client made with [mineflayer](https://github.com/PrismarineJS/mineflayer), for offline mode (cracked) accounts. Made mainly to run on Termux.

Run one account, or a bunch of bots at once. Only use it on servers that allow bots.

## Setup (Termux)

```
pkg install nodejs git
git clone https://github.com/Just9OO/900-mineflayer
cd 900-mineflayer
npm install
node bot.js
```

You need Node 22 or newer. Game versions 1.12 to 26.1.

## Using it

Type to chat, `/something` goes to the server, `.something` is a bot command.

- `.help` shows all commands
- `Tab` completes names and commands, `Tab` on an empty line opens the menu
- `.client bots` switches to multi bot mode, `.client main` goes back
- `.connect <ip> 10` joins 10 bots
- `.all <text>` sends from every bot, `.on <name> <command>` controls one

## Things it can do

- `.move` to walk with wasd
- `.come`, `.follow <player>`, `.goto <x> <z>`
- `.farm` to hit mobs (never players)
- `.gui` for server menus and `/trade`
- `.eat on`, `.every 30 .use`, `.auto off`

## Auto build

Builds `.litematic` schematics with one bot or all of them. It's new, so try something small first.

1. Put the file in your Download folder (or a `schematics` folder here)
2. `.build load <name>`
3. `.build at <x> <y> <z>` (the Origin from Litematica) or `.build here`
4. Stand near your chests and type `.chest scan`
5. `.build materials` to see what goes in the chests
6. `.build start`

`.build status` and `.build stop` do what you expect.

Bots don't craft, so put finished blocks in the chests, plus a hoe or shovel if the build needs one. Scaffold blocks are dirt, cobblestone or netherrack.

## Passwords

If you choose to save a password it sits in `config.json` as plain text. That file is in `.gitignore`, don't share it.
