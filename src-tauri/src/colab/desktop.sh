#!/bin/bash
# A small Linux desktop with Chrome on another computer, for agents to use and the owner to watch.
# desktop.sh colab: it runs as root and gives the desktop a user of its own.
# desktop.sh vm [stop]: the owner's own computer. It runs as the
# account they gave, never as root: all it makes is in that account's ~/.century, and sudo is only for apt-get.
# From the owner's colab-model-serve. Safe to run again: what is there already is kept.
# Nothing listens on the network: Century takes pictures and sends clicks over its own SSH link.
set -euo pipefail
# Century's connection keeps new files to root; the desktop's user reads these.
umask 022
export DEBIAN_FRONTEND=noninteractive
SIZE=1280x800
CHROME="--no-first-run --no-default-browser-check --disable-dev-shm-usage --password-store=basic --window-position=0,0 --window-size=1280,760"
NVIDIA=/usr/lib64-nvidia
COLAB=""
if [ "${1:-}" = colab ]; then
  COLAB=1
  WHO=desk FOLDER=/home/desk ROOT=/opt/century-desktop SCREEN=:1 SUDO="" BIN=/usr/local/bin
  DESK="runuser -u desk -- env DISPLAY=:1 HOME=/home/desk LANG=C.UTF-8"
else
  [ "$(id -u)" != 0 ] || { echo "The screen does not run as root on your own computer. Connect with an ordinary account." >&2; exit 1; }
  WHO=$(id -un) FOLDER=$HOME ROOT=$HOME/.century/desktop SCREEN=:47 SUDO="sudo -n" BIN=$HOME/.century/desktop/bin
  DESK="env DISPLAY=:47 LANG=C.UTF-8 PATH=$BIN:$PATH"
  CHROME="$CHROME --user-data-dir=$ROOT/chrome"
fi
if [ "${2:-}" = stop ]; then
  # Every program on the screen ends with it. No other screen of this account is touched.
  pkill -u "$WHO" -f "Xvfb $SCREEN -screen" || true
  exit 0
fi

launcher() {
  printf '[Desktop Entry]\nType=Application\nName=%s\nExec=%s\nIcon=/usr/share/icons/Tango/32x32/apps/%s.png\n' "$1" "$2" "$3" > "$ROOT/$1.desktop"
}

if [ ! -f "$ROOT/installed" ]; then
  mkdir -p "$ROOT" "$BIN"
  PROGRAMS="xvfb fluxbox xdotool imagemagick x11-utils x11-xkb-utils xterm pcmanfm tint2 tango-icon-theme fonts-thai-tlwg fonts-noto-color-emoji dbus-x11"
  command -v apt-get >/dev/null || { echo "The screen needs Ubuntu or Debian." >&2; exit 1; }
  [ -z "$SUDO" ] || $SUDO apt-get --version >/dev/null 2>&1 || { echo "This account can't install programs without a password. Let it use sudo for apt-get without one, then connect again." >&2; exit 1; }
  $SUDO apt-get update -qq
  # Google's own Chrome where there is one for this processor, else the system's Chromium.
  deb=$(mktemp /tmp/chrome-XXXXXX.deb)
  if command -v google-chrome >/dev/null; then browser=""
  elif curl -fsSLo "$deb" "https://dl.google.com/linux/direct/google-chrome-stable_current_$(dpkg --print-architecture).deb"; then browser=$deb; chmod 644 "$deb"
  else browser=chromium; fi
  $SUDO apt-get install -y -qq --no-install-recommends -o DPkg::Lock::Timeout=120 $PROGRAMS ${COLAB:+sudo} $browser \
    >"$ROOT/apt.log" 2>&1 </dev/null || { tail -5 "$ROOT/apt.log" >&2; exit 1; }
  rm -f "$deb"
  if [ -n "$COLAB" ]; then
    id desk >/dev/null 2>&1 || useradd -m -s /bin/bash desk
    # For installing programs. The machine is thrown away; Century's own files on it are root's alone.
    echo 'desk ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/desk
    chmod 440 /etc/sudoers.d/desk
    # Colab's container forbids the namespaces Chrome's sandbox needs.
    printf '#!/bin/sh\nexec google-chrome --no-sandbox --test-type %s "$@"\n' "$CHROME" > "$BIN/desk-chrome"
  else
    printf '#!/bin/sh\nexec "$(command -v google-chrome || command -v chromium)" %s "$@"\n' "$CHROME" > "$BIN/desk-chrome"
  fi
  printf '#!/bin/sh\nexec xterm -u8 -fa Monospace -fs 11 -geometry 100x30 "$@"\n' > "$BIN/desk-terminal"
  chmod 755 "$BIN/desk-chrome" "$BIN/desk-terminal"
  # Fluxbox has a home of its own here: in an account without ~/.fluxbox it makes one, and writes its
  # defaults over the file it was given. What it starts gets the real home back.
  mkdir -p "$ROOT/fluxbox/.fluxbox"
  echo 'background: none' > "$ROOT/fluxbox/overlay"
  printf '[begin] (Desktop)\n[exec] (Chrome) {env HOME=%s desk-chrome}\n[exec] (Files) {env HOME=%s pcmanfm %s}\n[exec] (Terminal) {env HOME=%s desk-terminal}\n[end]\n' "$FOLDER" "$FOLDER" "$FOLDER" "$FOLDER" > "$ROOT/fluxbox/menu"
  printf 'session.configVersion: 13\nsession.screen0.toolbar.visible: false\nsession.menuFile: %s/fluxbox/menu\nsession.styleOverlay: %s/fluxbox/overlay\n' "$ROOT" "$ROOT" > "$ROOT/fluxbox/init"
  launcher Chrome "$BIN/desk-chrome" web-browser
  launcher Files "pcmanfm $FOLDER" system-file-manager
  launcher Terminal "$BIN/desk-terminal" utilities-terminal
  cat > "$ROOT/tint2rc" <<T
background_color = #2b2f33 100
rounded = 4
background_color = #4a5157 100
panel_items = LT
panel_size = 100% 40
panel_padding = 6 4 8
panel_position = bottom center horizontal
panel_background_id = 0
strut_policy = follow_size
launcher_padding = 4 0 8
launcher_icon_size = 28
launcher_item_app = $ROOT/Chrome.desktop
launcher_item_app = $ROOT/Files.desktop
launcher_item_app = $ROOT/Terminal.desktop
taskbar_mode = single_desktop
task_text = 1
task_icon = 0
task_maximum_size = 220 32
task_padding = 10 2
task_font = Sans 10
task_font_color = #ffffff 100
task_background_id = 1
task_active_background_id = 2
mouse_left = toggle_iconify
T
  if [ -n "$COLAB" ]; then chown -R desk: /home/desk "$ROOT/fluxbox"; fi
  touch "$ROOT/installed"
fi

if [ -n "$COLAB" ] && [ -e "$NVIDIA/libcuda.so.1" ]; then
  echo "$NVIDIA" > /etc/ld.so.conf.d/century-nvidia.conf
  ldconfig 2>/dev/null || true
  smi=$(command -v nvidia-smi || ls /opt/bin/nvidia-smi 2>/dev/null || true)
  if [ -n "$smi" ] && [ ! -e /usr/local/bin/nvidia-smi ]; then ln -s "$smi" /usr/local/bin/nvidia-smi; fi
fi

run() { setsid nohup $DESK "$@" >>"$ROOT/desktop.log" 2>&1 </dev/null & }
cd "$FOLDER"
if ! pgrep -u "$WHO" -f "Xvfb $SCREEN -screen" >/dev/null; then
  # Without -noreset it forgets its keyboard whenever the last program on it closes.
  run Xvfb $SCREEN -screen 0 "${SIZE}x24" -nolisten tcp -noreset
  for _ in $(seq 80); do $DESK xdpyinfo >/dev/null 2>&1 && break; sleep .25; done
  $DESK xdpyinfo >/dev/null || { echo "The screen did not start." >&2; exit 1; }
  # Characters that are not on the keyboard get lost, so Thai is its second layout.
  $DESK setxkbmap -layout us,th
fi
if ! pgrep -u "$WHO" -f "fluxbox -rc $ROOT" >/dev/null; then
  if [ -z "$COLAB" ]; then
    # Web pages stay in Chrome's sandbox on the owner's computer, or there is no Chrome.
    chrome=$(command -v google-chrome || command -v chromium)
    if ! timeout 60 "$chrome" --headless --disable-gpu --user-data-dir="$ROOT/chrome-check" --dump-dom about:blank >/dev/null 2>"$ROOT/chrome-check.log" </dev/null \
      && grep -qi "no usable sandbox\|move to new namespace" "$ROOT/chrome-check.log"; then
      echo "Chrome's sandbox does not work on that computer, so Century does not open Chrome there. This is usual in a container; use a full VM." >&2
      exit 1
    fi
  fi
  run env HOME="$ROOT/fluxbox" fluxbox -rc "$ROOT/fluxbox/init"
  sleep 1
  run tint2 -c "$ROOT/tint2rc"
  run "$BIN/desk-chrome"
fi
