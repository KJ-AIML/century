#!/bin/bash
# A small Linux desktop with Chrome on a Colab computer, for agents to use and the owner to watch.
# From the owner's colab-model-serve. Safe to run again: what is there already is kept.
# Nothing listens on the network: Century takes pictures and sends clicks over its own SSH link.
set -euo pipefail
# Century's connection keeps new files to root; the desktop's user reads these.
umask 022
export DEBIAN_FRONTEND=noninteractive
ROOT=/opt/century-desktop
SIZE=1280x800
CHROME="google-chrome --no-first-run --no-default-browser-check --disable-dev-shm-usage --password-store=basic --no-sandbox --test-type --window-position=0,0 --window-size=1280,760"
NVIDIA=/usr/lib64-nvidia
DESK="runuser -u desk -- env DISPLAY=:1 HOME=/home/desk LANG=C.UTF-8"

launcher() {
  printf '[Desktop Entry]\nType=Application\nName=%s\nExec=%s\nIcon=/usr/share/icons/Tango/32x32/apps/%s.png\n' "$1" "$2" "$3" > "$ROOT/$1.desktop"
}

if [ ! -f "$ROOT/installed" ]; then
  mkdir -p "$ROOT"
  apt-get update -qq
  curl -fsSLo /tmp/chrome.deb https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb
  apt-get install -y -qq --no-install-recommends -o DPkg::Lock::Timeout=120 xvfb fluxbox xdotool imagemagick x11-utils \
    x11-xkb-utils xterm pcmanfm tint2 tango-icon-theme sudo fonts-thai-tlwg fonts-noto-color-emoji dbus-x11 /tmp/chrome.deb \
    >"$ROOT/apt.log" 2>&1 || { tail -5 "$ROOT/apt.log" >&2; exit 1; }
  rm -f /tmp/chrome.deb
  id desk >/dev/null 2>&1 || useradd -m -s /bin/bash desk
  # For installing programs. The machine is thrown away; Century's own files on it are root's alone.
  echo 'desk ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/desk
  chmod 440 /etc/sudoers.d/desk
  # Colab's container forbids the namespaces Chrome's sandbox needs.
  printf '#!/bin/sh\nexec %s "$@"\n' "$CHROME" > /usr/local/bin/desk-chrome
  printf '#!/bin/sh\nexec xterm -u8 -fa Monospace -fs 11 -geometry 100x30 "$@"\n' > /usr/local/bin/desk-terminal
  chmod 755 /usr/local/bin/desk-chrome /usr/local/bin/desk-terminal
  mkdir -p /home/desk/.fluxbox
  echo 'background: none' > /home/desk/.fluxbox/overlay
  printf '[begin] (Desktop)\n[exec] (Chrome) {desk-chrome}\n[exec] (Files) {pcmanfm /home/desk}\n[exec] (Terminal) {desk-terminal}\n[end]\n' > /home/desk/.fluxbox/menu
  echo 'session.screen0.toolbar.visible: false' > /home/desk/.fluxbox/init
  launcher Chrome desk-chrome web-browser
  launcher Files 'pcmanfm /home/desk' system-file-manager
  launcher Terminal desk-terminal utilities-terminal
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
  chown -R desk: /home/desk
  touch "$ROOT/installed"
fi

if [ -e "$NVIDIA/libcuda.so.1" ]; then
  echo "$NVIDIA" > /etc/ld.so.conf.d/century-nvidia.conf
  ldconfig 2>/dev/null || true
  smi=$(command -v nvidia-smi || ls /opt/bin/nvidia-smi 2>/dev/null || true)
  if [ -n "$smi" ] && [ ! -e /usr/local/bin/nvidia-smi ]; then ln -s "$smi" /usr/local/bin/nvidia-smi; fi
fi

run() { setsid nohup $DESK "$@" >>"$ROOT/desktop.log" 2>&1 </dev/null & }
cd /home/desk
if ! pgrep -u desk -x Xvfb >/dev/null; then
  # Without -noreset it forgets its keyboard whenever the last program on it closes.
  run Xvfb :1 -screen 0 "${SIZE}x24" -nolisten tcp -noreset
  for _ in $(seq 80); do $DESK xdpyinfo >/dev/null 2>&1 && break; sleep .25; done
  $DESK xdpyinfo >/dev/null || { echo "The screen did not start." >&2; exit 1; }
  # Characters that are not on the keyboard get lost, so Thai is its second layout.
  $DESK setxkbmap -layout us,th
fi
if ! pgrep -u desk -x fluxbox >/dev/null; then
  run fluxbox
  sleep 1
  run tint2 -c "$ROOT/tint2rc"
  run desk-chrome
fi
