# Vexon-desktop Multi-User Task on Google Colab

This folder provisions 5 isolated Vexon-desktop instances (`user-01` through `user-05`) built from `https://github.com/tranvanha-tyranno/Vexon-desktop` inside a single Google Colab runtime (for example, task `vexon01`).

## Why Linux UID isolation instead of Docker

Google Colab runs inside an unprivileged container and does not allow running `dockerd` or `mount -o loop`. To isolate users safely on Colab:

- Each user runs under a dedicated Linux account (`user-01`..`user-05`, UID `2001`..`2005`).
- Each user's local SSD home directory (`/srv/<TASK_NAME>/user-0X`) is owned by that user with `chmod 700`. Other users receive `Permission denied`.
- Google Drive (`/content/drive/MyDrive`) is mounted by Colab as root-only FUSE, so `user-01`..`user-05` cannot read `/content/drive` or other users' backups.
- Only the root backup workers read each user's SSD directory and sync it to `/content/drive/MyDrive/vexon-tasks/<TASK_NAME>/user-0X/live`.

## Layout

| User | Localhost | OpenCode Port | Local SSD Path | Google Drive Backup Path |
| --- | --- | --- | --- | --- |
| `user-01` | `127.0.0.1:3001` | `127.0.0.1:4091` | `/srv/vexon01/user-01` | `MyDrive/vexon-tasks/vexon01/user-01/live` |
| `user-02` | `127.0.0.1:3002` | `127.0.0.1:4092` | `/srv/vexon01/user-02` | `MyDrive/vexon-tasks/vexon01/user-02/live` |
| `user-03` | `127.0.0.1:3003` | `127.0.0.1:4093` | `/srv/vexon01/user-03` | `MyDrive/vexon-tasks/vexon01/user-03/live` |
| `user-04` | `127.0.0.1:3004` | `127.0.0.1:4094` | `/srv/vexon01/user-04` | `MyDrive/vexon-tasks/vexon01/user-04/live` |
| `user-05` | `127.0.0.1:3005` | `127.0.0.1:4095` | `/srv/vexon01/user-05` | `MyDrive/vexon-tasks/vexon01/user-05/live` |

## Setup

1. Upload `setup_vexon_task.sh` to Google Drive at `MyDrive/vexon-tasks/setup_vexon_task.sh`.
2. Open `vexon_colab_task.ipynb` in Google Colab.
3. Set `TASK_NAME` in Cell 2 (for example `vexon01`, `vexon02`).
4. Run Cells 1 through 4.
5. In Cell 4, leave `CLOUDFLARE_TUNNEL_TOKEN` empty for 5 quick `*.trycloudflare.com` URLs, or paste your Cloudflare Tunnel token to route `user-01.yourdomain.com` .. `user-05.yourdomain.com` to `127.0.0.1:3001` .. `127.0.0.1:3005`.
6. Run Cell 5 to verify isolation and port health.
7. Before ending a Colab session, run Cell 6 to force-sync all 5 users to Google Drive.

## Backup cadence

- `workspaces/`, `.config/`, and `.ssh/` sync 30 seconds after the last file change via `inotifywait` and `rsync --backup --backup-dir=.../archive/<timestamp>`.
- `.local/` syncs every 5 minutes using `sqlite3 .backup` for `.db`/`.sqlite` files so session databases are not copied mid-write.
- Passwords persist in `MyDrive/vexon-tasks/<TASK_NAME>/_admin/credentials.env` (`chmod 600`, root-only).
