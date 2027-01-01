#!/bin/bash
# May a helper of its own take a picture of one window, while the app, its server and a room's command may not? (README.md)
#   bash probe.sh pack <exxperts checkout with apps/desktop installed> <new folder>   opens nothing, asks for nothing
#   bash probe.sh start <that folder>                                                 with the person at the Mac
#   bash probe.sh clean <that folder>                                                 once the person took both permissions back
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
does="${1:-}"
name="exxperts screen test"
case "$does" in
pack)
  electron="$2/apps/desktop/node_modules/electron/dist/Electron.app"
  [ -d "$electron" ] || { echo "No Electron at $electron"; exit 1; }
  [ ! -e "$3" ] || { echo "$3 is there already: each test has a new folder"; exit 1; }
  mkdir -p "$3"; work="$(cd "$3" && pwd)"; probe="$work/$name.app"
  cp -Rc "$electron" "$probe" 2>/dev/null || cp -R "$electron" "$probe"
  # An identifier that no copy had before: macOS keeps the signature of the first copy it met under a name.
  mine="com.exxeta.exxperts.screen-test-$(date +%s)"
  named() { # <Info.plist> <identifier> <name>
    /usr/libexec/PlistBuddy -c "Set :CFBundleIdentifier $2" -c "Set :CFBundleName $3" "$1"
    /usr/libexec/PlistBuddy -c "Delete :CFBundleDisplayName" "$1" 2>/dev/null || true
    /usr/libexec/PlistBuddy -c "Add :CFBundleDisplayName string $3" "$1"
  }
  named "$probe/Contents/Info.plist" "$mine" "$name"
  for helper in "$probe"/Contents/Frameworks/*Helper*.app; do
    kind="$(basename "$helper" .app | sed -E 's/^Electron Helper ?//; s/[()]//g')"
    named "$helper/Contents/Info.plist" "$mine.helper${kind:+.$kind}" "$name helper${kind:+ $kind}"
  done
  cp -R "$here/app" "$probe/Contents/Resources/app"
  cp "$here/see.js" "$here/ledger.js" "$work/"
  # What the rooms' protection lets through, by name of the system's services, and this folder to write in, so that a picture
  # doesn't fail only for want of a place.
  box='(version 1)(deny default)(allow process-exec)(allow process-fork)(allow file-read*)(allow file-write* (subpath "'"$work"'"))(allow sysctl-read)(allow signal (target self))(allow mach-lookup (global-name "com.apple.system.logger")(global-name "com.apple.system.notification_center")(global-name "com.apple.system.opendirectoryd.libinfo")(global-name "com.apple.bsd.dirhelper")(global-name "com.apple.securityd.xpc")(global-name "com.apple.coreservices.launchservicesd")(global-name "com.apple.lsd.mapdb")(global-name "com.apple.fonts")(global-name "com.apple.FontObjectsServer")(global-name "com.apple.logd"))'
  node -e 'const [out, folder, box, node] = process.argv.slice(1); require("node:fs").writeFileSync(out, JSON.stringify({ folder, node, box, waitMs: 600000, osascript: "/usr/bin/osascript", sandbox: "/usr/bin/sandbox-exec" }))' "$probe/Contents/Resources/app/where.json" "$work" "$box" "$(command -v node)"
  codesign --force --deep --sign - "$probe" 2>&1 | tail -1
  codesign --verify --deep --strict "$probe"
  echo "PACKED: $probe. Nothing was opened."
  ;;
start)
  work="$(cd "$2" && pwd)"; probe="$work/$name.app"
  [ -d "$probe" ] || { echo "No test app in $work"; exit 1; }
  for each in stop asked-parts asked-pictures others found.json ledger.json; do rm -f "${work:?}/$each"; done
  /usr/bin/osascript -l JavaScript "$work/ledger.js" "$work" & ledger=$!
  trap 'touch "$work/stop"; for _ in $(seq 1 25); do kill -0 "$ledger" 2>/dev/null || break; sleep 0.2; done; kill "$ledger" 2>/dev/null || true' EXIT
  for _ in $(seq 1 50); do [ -s "$work/ledger.json" ] && break; sleep 0.2; done
  [ -s "$work/ledger.json" ] || { echo "The made-up window didn't open"; exit 1; }
  open -n -W "$probe" & opened=$!
  told=""
  while kill -0 "$opened" 2>/dev/null; do
    for each in asked-parts asked-pictures others; do
      case "$told" in *" $each "*) continue ;; esac
      [ -e "$work/$each" ] || continue
      told="$told $each "
      case "$each" in
        asked-parts) echo "1 ACCESSIBILITY: the person allows \"$name helper\" in the system's window" ;;
        asked-pictures) echo "2 SCREEN RECORDING: the person allows \"$name helper\" there as well" ;;
        others) echo "3 THE OTHERS TRY: should macOS ask about \"$name\" without the word helper, the person denies it" ;;
      esac
    done
    sleep 0.3
  done
  wait "$opened" || true
  cat "$work/found.json"
  echo "== The person takes \"$name helper\" out of both lists now, then: bash probe.sh clean \"$work\""
  ;;
clean)
  work="$(cd "$2" && pwd)"
  [ -d "$work/$name.app" ] || { echo "No test app in $work"; exit 1; }
  rm -rf "${work:?}/$name.app"
  for each in see.js ledger.js ledger.json stop asked-parts asked-pictures others; do rm -f "${work:?}/$each"; done
  echo "== The test app is gone. found.json and the pictures of the made-up window stay in $work"
  ;;
*) sed -n 2,5p "$0"; exit 1 ;;
esac
