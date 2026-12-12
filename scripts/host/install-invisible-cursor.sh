#!/usr/bin/env bash
# Hide the mouse cursor on the kiosk (run on the Pi as the kiosk user).
#
# cage draws a cursor in the middle of the screen even with only a touchscreen,
# and it loads the xcursor theme named "default" (XCURSOR_THEME is ignored),
# so this writes a 1x1 transparent cursor theme and points "default" at it.
# Also install majel-kiosk-cursor.conf as
#   /etc/systemd/system/majel-kiosk.service.d/cursor.conf
# (XCURSOR_PATH limited to ~/.icons; otherwise /usr/share/icons/default -> Adwaita wins),
# then: sudo systemctl daemon-reload && sudo systemctl restart majel-kiosk
set -euo pipefail
icons="$HOME/.icons"
mkdir -p "$icons/transparent/cursors" "$icons/default"

python3 - "$icons/transparent/cursors/default" <<'PY'
import struct, sys
IMAGE, SIZE = 0xFFFD0002, 24
pos = 16 + 12  # file header + one table-of-contents entry
data = b"Xcur" + struct.pack("<III", 16, 0x10000, 1)
data += struct.pack("<III", IMAGE, SIZE, pos)
# image chunk: header, type, nominal size, version, w, h, xhot, yhot, delay, 1 ARGB pixel
data += struct.pack("<IIIIIIIIII", 36, IMAGE, SIZE, 1, 1, 1, 0, 0, 0, 0x00000000)
open(sys.argv[1], "wb").write(data)
PY
for name in left_ptr pointer hand2 text xterm wait watch progress crosshair grabbing; do
  ln -sf default "$icons/transparent/cursors/$name"
done
printf '[Icon Theme]\nName=transparent\n' > "$icons/transparent/index.theme"
printf '[Icon Theme]\nInherits=transparent\n' > "$icons/default/index.theme"
echo "installed transparent cursor theme as the default in $icons"
