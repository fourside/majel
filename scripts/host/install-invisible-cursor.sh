#!/usr/bin/env bash
set -euo pipefail
usage() {
  cat <<'EOF'
usage: install-invisible-cursor.sh   (on the Pi, as the kiosk user)
Hide the kiosk's mouse cursor: writes a 1x1 transparent xcursor theme to ~/.icons and makes it
the "default" theme. Then install majel-kiosk-cursor.conf as
  /etc/systemd/system/majel-kiosk.service.d/cursor.conf
and run: sudo systemctl daemon-reload && sudo systemctl restart majel-kiosk
See docs/ops/pi-host.md.
EOF
}
case "${1:-}" in
  -h | --help) usage; exit 0 ;;
esac
icons="$HOME/.icons"
mkdir -p "$icons/transparent/cursors" "$icons/default"

python3 - "$icons/transparent/cursors/default" <<'PY'
import struct, sys
IMAGE, SIZE = 0xFFFD0002, 24
FILE_HEADER, TOC_ENTRY, IMAGE_HEADER = 16, 12, 36
data = b"Xcur" + struct.pack("<III", FILE_HEADER, 0x10000, 1)
data += struct.pack("<III", IMAGE, SIZE, FILE_HEADER + TOC_ENTRY)
version, width, height, xhot, yhot, delay, argb_pixel = 1, 1, 1, 0, 0, 0, 0x00000000
data += struct.pack(
    "<IIIIIIIIII", IMAGE_HEADER, IMAGE, SIZE, version, width, height, xhot, yhot, delay, argb_pixel
)
open(sys.argv[1], "wb").write(data)
PY
for name in left_ptr pointer hand2 text xterm wait watch progress crosshair grabbing; do
  ln -sf default "$icons/transparent/cursors/$name"
done
printf '[Icon Theme]\nName=transparent\n' > "$icons/transparent/index.theme"
printf '[Icon Theme]\nInherits=transparent\n' > "$icons/default/index.theme"
echo "installed transparent cursor theme as the default in $icons"
