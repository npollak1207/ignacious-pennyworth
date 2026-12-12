#!/usr/bin/env bash
# One-time set-up of a fresh Ubuntu 24.04 server for him (docs/server.md). Run it once, with sudo, from his folder:
#   sudo bash scripts/server-setup.sh
# Then, as yourself (no sudo): npm ci, put .env and data/ in place, and `npm run server` to start him.
# It installs: the sandbox (bubblewrap, and the one AppArmor rule that lets it work), git, Node 26, the languages
# his code runner uses, Chromium for looking at himself, and cloudflared (for the tunnel, if you use one). It also
# lets your user's services keep running when nobody is logged in.
set -euo pipefail
if [ "$(id -u)" != 0 ] || [ -z "${SUDO_USER:-}" ]; then echo "Run it with sudo, as your normal user: sudo bash scripts/server-setup.sh"; exit 1; fi
ARCH=$(dpkg --print-architecture)   # arm64 or amd64
NODE_MAJOR=26

echo "== packages"
apt-get update
DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
  bubblewrap git ca-certificates curl xz-utils procps apparmor-utils \
  python3 build-essential sqlite3 ruby perl php-cli lua5.4 tcl gawk zsh default-jdk-headless golang-go rustc

echo "== Node ${NODE_MAJOR}"
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" != "$NODE_MAJOR" ]; then
  NARCH=$([ "$ARCH" = amd64 ] && echo x64 || echo "$ARCH")
  V=$(curl -fsSL https://nodejs.org/dist/index.json | python3 -c "import json,sys;print([r['version'] for r in json.load(sys.stdin) if r['version'].startswith('v${NODE_MAJOR}.')][0])")
  curl -fsSL "https://nodejs.org/dist/$V/node-$V-linux-$NARCH.tar.xz" | tar -xJ -C /opt
  ln -sfn "/opt/node-$V-linux-$NARCH" /opt/node
  for b in node npm npx; do ln -sf "/opt/node/bin/$b" "/usr/local/bin/$b"; done
fi
node --version

echo "== the sandbox: AppArmor lets bubblewrap (only) make its sandboxes"
cat > /etc/apparmor.d/ignacious-bwrap <<'EOF'
abi <abi/4.0>,
include <tunables/global>

# Ignacious: his sandbox (server/linuxbox.js) needs user namespaces, which Ubuntu allows per program.
profile ignacious-bwrap /usr/bin/bwrap flags=(unconfined) {
  userns,
}
EOF
apparmor_parser -r /etc/apparmor.d/ignacious-bwrap
if sudo -u "$SUDO_USER" bwrap --ro-bind /usr /usr --symlink usr/bin /bin --symlink usr/lib /lib --symlink usr/lib64 /lib64 --proc /proc --dev /dev --unshare-all -- /bin/true; then echo "sandbox works"; else echo "THE SANDBOX DOES NOT WORK: programs he runs and his work on himself will be refused"; fi

echo "== Chromium (for looking at himself and reading pages)"
# (Google's Chrome has no Linux build for ARM; Playwright's Chromium does, for both.)
sudo -u "$SUDO_USER" -H npx -y playwright@1 install chromium
npx -y playwright@1 install-deps chromium
CHROME=$(sudo -u "$SUDO_USER" -H bash -c 'ls -d ~/.cache/ms-playwright/chromium-*/chrome-linux*/chrome 2>/dev/null | sort | tail -1')
# (Chromium's own sandbox needs user namespaces too, which Ubuntu allows per program)
cat > /etc/apparmor.d/ignacious-chromium <<'EOF'
abi <abi/4.0>,
include <tunables/global>

# Ignacious: Chromium (Playwright's copy) keeps its own sandbox on, which needs user namespaces.
profile ignacious-chromium /home/*/.cache/ms-playwright/chromium-*/chrome-linux*/chrome flags=(unconfined) {
  userns,
}
EOF
apparmor_parser -r /etc/apparmor.d/ignacious-chromium
if [ -n "$CHROME" ] && sudo -u "$SUDO_USER" timeout 30 "$CHROME" --headless=new --dump-dom about:blank >/dev/null 2>&1; then echo "Chromium starts"; else echo "CHROMIUM DOES NOT START"; fi
echo "Chromium: ${CHROME:-not found}  (put CHROME_PATH=$CHROME in .env)"

echo "== cloudflared (only used if you reach him through a Cloudflare tunnel)"
if ! command -v cloudflared >/dev/null; then
  curl -fsSL "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-$ARCH.deb" -o /tmp/cloudflared.deb
  dpkg -i /tmp/cloudflared.deb && rm /tmp/cloudflared.deb
fi

echo "== a memory cushion on small servers (2 GB of swap when there is less than 4 GB of memory)"
if [ "$(awk '/MemTotal/{print int($2/1024)}' /proc/meminfo)" -lt 3900 ] && ! swapon --show=NAME --noheadings | grep -q .; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  sysctl -q vm.swappiness=10 && echo 'vm.swappiness=10' > /etc/sysctl.d/90-ignacious-swap.conf
fi
swapon --show

echo "== the firewall: only SSH comes in (he is reached through the tunnel, which goes out)"
if command -v ufw >/dev/null; then
  ufw allow OpenSSH >/dev/null
  ufw default deny incoming >/dev/null
  ufw --force enable >/dev/null
  ufw status | head -5
fi

echo "== his services keep running when nobody is logged in"
loginctl enable-linger "$SUDO_USER"

echo "Done. Now, as $SUDO_USER: npm ci && npm run server"
