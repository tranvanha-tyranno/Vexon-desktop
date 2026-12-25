#!/usr/bin/env bash
# Vexon-desktop Multi-User Task Runner for Google Colab
# Runs 5 isolated Linux users (user-01..user-05) on one Colab runtime,
# sharing CPU/RAM with isolated local SSD directories, isolated Drive backups,
# and dedicated localhost ports (3001..3005) ready for tunneling.

set -euo pipefail

TASK_NAME="${TASK_NAME:-vexon01}"
USERS="${USERS:-user-01 user-02 user-03 user-04 user-05}"
DRIVE_ROOT="${DRIVE_ROOT:-/content/drive/MyDrive/vexon-tasks}"
SSD_ROOT="${SSD_ROOT:-/srv/${TASK_NAME}}"
BASE_PORT="${BASE_PORT:-3001}"
BASE_OPENCODE_PORT="${BASE_OPENCODE_PORT:-4091}"
BASE_UID="${BASE_UID:-2001}"
SSD_QUOTA_GB="${SSD_QUOTA_GB:-15}"
DEBOUNCE_SECONDS="${DEBOUNCE_SECONDS:-30}"
DB_SYNC_SECONDS="${DB_SYNC_SECONDS:-300}"
VEXON_REPO_URL="${VEXON_REPO_URL:-https://github.com/tranvanha-tyranno/Vexon-desktop.git}"
VEXON_BRANCH="${VEXON_BRANCH:-}"
GITHUB_TOKEN="${GITHUB_TOKEN:-}"
VEXON_APP_DIR="${VEXON_APP_DIR:-/opt/vexon-desktop}"

TASK_DRIVE_DIR="${DRIVE_ROOT}/${TASK_NAME}"
ADMIN_DIR="${TASK_DRIVE_DIR}/_admin"
CRED_FILE="${ADMIN_DIR}/credentials.env"
RUNTIME_DIR="/var/run/vexon-${TASK_NAME}"
LOG_DIR="/var/log/vexon-${TASK_NAME}"
EXCLUDE_FILE="${RUNTIME_DIR}/rsync-exclude.txt"

log() {
  printf '[%s] %s\n' "$(date '+%H:%M:%S')" "$*"
}

require_root() {
  if [ "$(id -u)" -ne 0 ]; then
    echo "Error: run this script as root (default in Google Colab)." >&2
    exit 1
  fi
}

check_drive_mount() {
  if [ ! -d "/content/drive/MyDrive" ]; then
    echo "Error: Google Drive is not mounted at /content/drive/MyDrive." >&2
    echo "Run drive.mount('/content/drive') in Colab first." >&2
    exit 1
  fi
}

install_system_deps() {
  log "Installing system tools (rsync, inotify-tools, sqlite3, curl, unzip)..."
  export DEBIAN_FRONTEND=noninteractive
  export PATH="/usr/local/bin:${PATH}"
  apt-get update -qq
  apt-get install -y -qq rsync inotify-tools sqlite3 curl ca-certificates git openssh-client unzip >/dev/null

  # Install Node.js 24+ if missing or older than 24
  local node_major=0
  if command -v node >/dev/null 2>&1; then
    node_major="$(node -v | sed 's/^v//' | cut -d. -f1)"
  fi
  if [ "${node_major:-0}" -lt 24 ]; then
    log "Installing Node.js 24..."
    curl -fsSL https://deb.nodesource.com/setup_24.x | bash - >/dev/null 2>&1
    apt-get install -y -qq nodejs >/dev/null
  fi

  # Install Bun globally in /usr/local so all Linux users can execute it
  if ! command -v bun >/dev/null 2>&1; then
    log "Installing Bun into /usr/local..."
    curl -fsSL https://bun.sh/install | BUN_INSTALL=/usr/local bash
    chmod -R a+rX /usr/local/bin/bun /usr/local/bin/bunx 2>/dev/null || true
  fi

  log "Tool versions: node=$(node -v), bun=$(bun -v)"

  # Install cloudflared if missing
  if ! command -v cloudflared >/dev/null 2>&1; then
    log "Installing cloudflared..."
    curl -fsSL https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 -o /usr/local/bin/cloudflared
    chmod +x /usr/local/bin/cloudflared
  fi

  # Clone and build Vexon-desktop from GitHub into /opt/vexon-desktop (shared read-only by all users)
  install_vexon_desktop
}

install_vexon_desktop() {
  local clone_url="${VEXON_REPO_URL}"
  if [ -n "${GITHUB_TOKEN}" ] && [[ "${clone_url}" == https://github.com/* ]]; then
    clone_url="https://x-access-token:${GITHUB_TOKEN}@${clone_url#https://}"
  fi

  if [ ! -d "${VEXON_APP_DIR}/.git" ]; then
    log "Cloning Vexon-desktop from ${VEXON_REPO_URL}..."
    rm -rf "${VEXON_APP_DIR}"
    if [ -n "${VEXON_BRANCH}" ]; then
      git clone --depth 1 --branch "${VEXON_BRANCH}" "${clone_url}" "${VEXON_APP_DIR}"
    else
      git clone --depth 1 "${clone_url}" "${VEXON_APP_DIR}"
    fi
  else
    log "Updating Vexon-desktop in ${VEXON_APP_DIR}..."
    git -C "${VEXON_APP_DIR}" pull --ff-only || true
  fi

  if [ ! -f "${VEXON_APP_DIR}/packages/web/build/bin/cli.js" ]; then
    log "Building Vexon-desktop (SDK + Web server)..."
    (
      cd "${VEXON_APP_DIR}"
      bun install --frozen-lockfile --ignore-scripts
      bun run --cwd packages/sdk build
      bun run build:web
    )
  fi

  # Root owns the app code; all 5 users have read+execute only, .git stays root-only
  chown -R root:root "${VEXON_APP_DIR}"
  chmod -R a+rX "${VEXON_APP_DIR}"
  chmod 700 "${VEXON_APP_DIR}/.git" 2>/dev/null || true
}

prepare_admin_and_excludes() {
  mkdir -p "${ADMIN_DIR}" "${SSD_ROOT}" "${RUNTIME_DIR}" "${LOG_DIR}"
  chmod 700 "${ADMIN_DIR}" "${RUNTIME_DIR}" "${LOG_DIR}"
  # Keep parent traversable only; each user folder inside is chmod 700
  chmod 711 "${SSD_ROOT}"

  # Ensure credentials file exists and is readable only by root
  if [ ! -f "${CRED_FILE}" ]; then
    touch "${CRED_FILE}"
  fi
  chmod 600 "${CRED_FILE}"

  cat > "${EXCLUDE_FILE}" <<'EOF'
node_modules/
.next/
dist/
build/
.cache/
.npm/
.bun/install/cache/
*.tmp
*.swp
*.log
EOF
}

get_or_create_password() {
  local username="$1"
  local env_key
  env_key="PASS_$(echo "${username}" | tr '[:lower:]-' '[:upper:]_')"

  local existing
  existing="$(grep -E "^${env_key}=" "${CRED_FILE}" 2>/dev/null | tail -n1 | cut -d= -f2- || true)"
  if [ -n "${existing}" ]; then
    printf '%s' "${existing}"
    return
  fi

  local generated
  generated="$(tr -dc 'A-Za-z0-9' </dev/urandom | head -c 20)"
  printf '%s=%s\n' "${env_key}" "${generated}" >> "${CRED_FILE}"
  printf '%s' "${generated}"
}

setup_user_account_and_storage() {
  local username="$1"
  local uid="$2"
  local user_ssd="${SSD_ROOT}/${username}"
  local user_drive="${TASK_DRIVE_DIR}/${username}"

  if ! id -u "${username}" >/dev/null 2>&1; then
    groupadd -g "${uid}" "${username}" 2>/dev/null || true
    useradd -u "${uid}" -g "${uid}" -d "${user_ssd}" -M -s /bin/bash "${username}"
  fi

  mkdir -p "${user_ssd}" "${user_drive}/live" "${user_drive}/archive" "${user_drive}/db-snapshots"

  # Restore from Google Drive if previous backup exists
  if [ -d "${user_drive}/live" ] && [ -n "$(ls -A "${user_drive}/live" 2>/dev/null || true)" ]; then
    log "Restoring ${username} from Google Drive -> ${user_ssd}..."
    rsync -a --delete --exclude-from="${EXCLUDE_FILE}" "${user_drive}/live/" "${user_ssd}/"
  fi

  mkdir -p \
    "${user_ssd}/workspaces" \
    "${user_ssd}/.config/vexon" \
    "${user_ssd}/.config/opencode" \
    "${user_ssd}/.local/share/opencode" \
    "${user_ssd}/.local/state/opencode" \
    "${user_ssd}/.ssh"

  # Generate per-user SSH key if absent
  if [ ! -f "${user_ssd}/.ssh/id_ed25519" ]; then
    ssh-keygen -t ed25519 -N "" -f "${user_ssd}/.ssh/id_ed25519" >/dev/null 2>&1 || true
  fi

  chown -R "${username}:${username}" "${user_ssd}"
  chmod 700 "${user_ssd}" "${user_ssd}/.ssh"
  chmod 600 "${user_ssd}/.ssh/id_ed25519" 2>/dev/null || true
  chmod 644 "${user_ssd}/.ssh/id_ed25519.pub" 2>/dev/null || true
}

start_user_vexon() {
  local username="$1"
  local port="$2"
  local opencode_port="$3"
  local password="$4"
  local user_ssd="${SSD_ROOT}/${username}"
  local pid_file="${RUNTIME_DIR}/${username}-vexon.pid"
  local log_file="${LOG_DIR}/${username}-vexon.log"

  # Stop previous instance for this user if running
  if [ -f "${pid_file}" ]; then
    local old_pid
    old_pid="$(cat "${pid_file}" 2>/dev/null || true)"
    if [ -n "${old_pid}" ] && kill -0 "${old_pid}" 2>/dev/null; then
      kill "${old_pid}" 2>/dev/null || true
      sleep 1
    fi
  fi

  log "Starting Vexon for ${username} on 127.0.0.1:${port} (OpenCode port ${opencode_port})..."

  nohup runuser -u "${username}" -- env \
    HOME="${user_ssd}" \
    USER="${username}" \
    LOGNAME="${username}" \
    PATH="/usr/local/bin:/usr/bin:/bin" \
    LANG="C.UTF-8" \
    XDG_CONFIG_HOME="${user_ssd}/.config" \
    XDG_DATA_HOME="${user_ssd}/.local/share" \
    XDG_STATE_HOME="${user_ssd}/.local/state" \
    OPENCODE_CONFIG_DIR="${user_ssd}/.config/opencode" \
    OPENCODE_DATA_DIR="${user_ssd}/.local/share/opencode" \
    OPENCODE_PORT="${opencode_port}" \
    bun "${VEXON_APP_DIR}/packages/web/build/bin/cli.js" serve --foreground --port "${port}" --ui-password "${password}" \
    >"${log_file}" 2>&1 &

  echo $! > "${pid_file}"
}

write_backup_worker_script() {
  cat > "${RUNTIME_DIR}/backup-worker.sh" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail

USERNAME="$1"
USER_SSD="$2"
USER_DRIVE="$3"
EXCLUDE_FILE="$4"
DEBOUNCE_SECONDS="$5"
DB_SYNC_SECONDS="$6"
SSD_QUOTA_GB="$7"

LIVE_DIR="${USER_DRIVE}/live"
ARCHIVE_DIR="${USER_DRIVE}/archive"
DB_SNAP_DIR="${USER_DRIVE}/db-snapshots"
LAST_DB_SYNC=0

sync_workspace_and_config() {
  local stamp
  stamp="$(date '+%Y%m%d-%H%M%S')"
  mkdir -p "${LIVE_DIR}" "${ARCHIVE_DIR}"

  # Sync workspaces, .config, and .ssh with archive protection against accidental deletes
  rsync -a --delete \
    --exclude-from="${EXCLUDE_FILE}" \
    --exclude=".local/" \
    --backup --backup-dir="${ARCHIVE_DIR}/${stamp}" \
    "${USER_SSD}/" "${LIVE_DIR}/" 2>/dev/null || true
}

sync_local_state_safely() {
  local tmp_snap="/tmp/vexon-snap-${USERNAME}"
  rm -rf "${tmp_snap}"
  mkdir -p "${tmp_snap}"

  if [ -d "${USER_SSD}/.local" ]; then
    # Copy non-sqlite files directly
    rsync -a --exclude="*.db" --exclude="*.db-wal" --exclude="*.db-shm" --exclude="*.sqlite" \
      "${USER_SSD}/.local/" "${tmp_snap}/" 2>/dev/null || true

    # Safely snapshot SQLite databases using sqlite3 .backup so backups are never corrupted mid-write
    while IFS= read -r -d '' db_file; do
      local rel_path="${db_file#"${USER_SSD}/.local/"}"
      local target_file="${tmp_snap}/${rel_path}"
      mkdir -p "$(dirname "${target_file}")"
      sqlite3 "${db_file}" ".backup '${target_file}'" 2>/dev/null || cp -f "${db_file}" "${target_file}" 2>/dev/null || true
    done < <(find "${USER_SSD}/.local" -type f \( -name "*.db" -o -name "*.sqlite" \) -print0 2>/dev/null)

    mkdir -p "${LIVE_DIR}/.local"
    rsync -a --delete "${tmp_snap}/" "${LIVE_DIR}/.local/" 2>/dev/null || true
  fi

  rm -rf "${tmp_snap}"
}

check_ssd_quota() {
  local used_kb
  used_kb="$(du -sk "${USER_SSD}" 2>/dev/null | awk '{print $1}')"
  local limit_kb=$((SSD_QUOTA_GB * 1024 * 1024))
  if [ "${used_kb:-0}" -gt "${limit_kb}" ]; then
    printf '[%s] WARN %s exceeded soft SSD quota: %d MB / %d GB\n' \
      "$(date '+%H:%M:%S')" "${USERNAME}" "$((used_kb / 1024))" "${SSD_QUOTA_GB}"
  fi
}

# Trap shutdown signals so a final full backup runs automatically if Colab stops
final_sync_and_exit() {
  sync_workspace_and_config
  sync_local_state_safely
  exit 0
}
trap final_sync_and_exit TERM INT HUP

# Initial sync on worker boot
sync_workspace_and_config
sync_local_state_safely
LAST_DB_SYNC="$(date +%s)"
LAST_SAFETY_SYNC="${LAST_DB_SYNC}"

while true; do
  # Watch the entire user SSD home directory (excluding caches and .local) so every file/dotfile auto-backups
  if inotifywait -r -q -t 60 \
    -e modify,create,delete,move \
    --exclude 'node_modules|\.cache|\.npm|\.bun/install/cache|\.local' \
    "${USER_SSD}" >/dev/null 2>&1; then
    sleep "${DEBOUNCE_SECONDS}"
    sync_workspace_and_config
    LAST_SAFETY_SYNC="$(date +%s)"
  fi

  now="$(date +%s)"
  # Periodic safety sweep every 120s in case any change was missed
  if [ $((now - LAST_SAFETY_SYNC)) -ge 120 ]; then
    sync_workspace_and_config
    LAST_SAFETY_SYNC="${now}"
  fi

  if [ $((now - LAST_DB_SYNC)) -ge "${DB_SYNC_SECONDS}" ]; then
    sync_local_state_safely
    check_ssd_quota
    LAST_DB_SYNC="${now}"
  fi
done
EOF
  chmod 700 "${RUNTIME_DIR}/backup-worker.sh"
}

start_user_backup_worker() {
  local username="$1"
  local user_ssd="${SSD_ROOT}/${username}"
  local user_drive="${TASK_DRIVE_DIR}/${username}"
  local pid_file="${RUNTIME_DIR}/${username}-backup.pid"
  local log_file="${LOG_DIR}/${username}-backup.log"

  if [ -f "${pid_file}" ]; then
    local old_pid
    old_pid="$(cat "${pid_file}" 2>/dev/null || true)"
    if [ -n "${old_pid}" ] && kill -0 "${old_pid}" 2>/dev/null; then
      kill "${old_pid}" 2>/dev/null || true
    fi
  fi

  nohup "${RUNTIME_DIR}/backup-worker.sh" \
    "${username}" \
    "${user_ssd}" \
    "${user_drive}" \
    "${EXCLUDE_FILE}" \
    "${DEBOUNCE_SECONDS}" \
    "${DB_SYNC_SECONDS}" \
    "${SSD_QUOTA_GB}" \
    >"${log_file}" 2>&1 &

  echo $! > "${pid_file}"
}

write_helper_scripts() {
  cat > "${RUNTIME_DIR}/force-backup-all.sh" <<EOF
#!/usr/bin/env bash
set -euo pipefail
for u in ${USERS}; do
  echo "Force syncing \${u} to Google Drive..."
  rsync -a --delete --exclude-from="${EXCLUDE_FILE}" "${SSD_ROOT}/\${u}/" "${TASK_DRIVE_DIR}/\${u}/live/"
done
echo "All users synced to ${TASK_DRIVE_DIR}."
EOF
  chmod 700 "${RUNTIME_DIR}/force-backup-all.sh"

  cat > "${RUNTIME_DIR}/start-quick-tunnels.sh" <<EOF
#!/usr/bin/env bash
set -euo pipefail
idx=0
for u in ${USERS}; do
  port=\$((${BASE_PORT} + idx))
  log_file="${LOG_DIR}/\${u}-tunnel.log"
  nohup cloudflared tunnel --no-autoupdate --url "http://127.0.0.1:\${port}" >"\${log_file}" 2>&1 &
  echo \$! > "${RUNTIME_DIR}/\${u}-tunnel.pid"
  idx=\$((idx + 1))
done
sleep 5
echo "=== Quick Tunnel URLs ==="
idx=0
for u in ${USERS}; do
  port=\$((${BASE_PORT} + idx))
  url="\$(grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' "${LOG_DIR}/\${u}-tunnel.log" | head -n1 || echo 'pending (check log)')"
  printf '%-10s localhost:%-5s -> %s\n' "\${u}" "\${port}" "\${url}"
  idx=\$((idx + 1))
done
EOF
  chmod 700 "${RUNTIME_DIR}/start-quick-tunnels.sh"
}

main() {
  require_root
  check_drive_mount
  install_system_deps
  prepare_admin_and_excludes
  write_backup_worker_script

  local idx=0
  printf '\n=== Provisioning Task: %s ===\n' "${TASK_NAME}"
  for username in ${USERS}; do
    local uid=$((BASE_UID + idx))
    local port=$((BASE_PORT + idx))
    local opencode_port=$((BASE_OPENCODE_PORT + idx))
    local password
    password="$(get_or_create_password "${username}")"

    setup_user_account_and_storage "${username}" "${uid}"
    start_user_vexon "${username}" "${port}" "${opencode_port}" "${password}"
    start_user_backup_worker "${username}"

    idx=$((idx + 1))
  done

  write_helper_scripts

  sleep 3
  printf '\n=== Task %s Ready ===\n' "${TASK_NAME}"
  printf '%-10s %-18s %-14s %-24s %s\n' "USER" "LOCALHOST" "OPENCODE" "PASSWORD" "DRIVE BACKUP"
  idx=0
  for username in ${USERS}; do
    local port=$((BASE_PORT + idx))
    local opencode_port=$((BASE_OPENCODE_PORT + idx))
    local password
    password="$(get_or_create_password "${username}")"
    printf '%-10s %-18s %-14s %-24s %s\n' \
      "${username}" \
      "127.0.0.1:${port}" \
      "127.0.0.1:${opencode_port}" \
      "${password}" \
      "${TASK_DRIVE_DIR}/${username}/live"
    idx=$((idx + 1))
  done

  printf '\nHelper commands:\n'
  printf '  Force backup all users: %s/force-backup-all.sh\n' "${RUNTIME_DIR}"
  printf '  Start 5 quick tunnels:  %s/start-quick-tunnels.sh\n' "${RUNTIME_DIR}"
}

main "$@"
