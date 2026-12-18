#!/bin/bash
# Prints what goes on top of a release: which file is for whom. Usage: release-notes.sh <repo> <version>
set -euo pipefail
base="https://github.com/$1/releases/download/v$2"
cat <<NOTES
## Download

| System | File |
|---|---|
| Windows 10 and 11 | [Installer]($base/Hive-Setup-$2.exe) |
| Arch Linux | [pacman package]($base/hive-ade-$2.pacman) |
| Other Linux | [AppImage]($base/Hive-$2-x86_64.AppImage) |

Already have Hive? It offers the update by itself. The files marked "Automatic updates" below are for that: there is no need to download them.

NOTES
