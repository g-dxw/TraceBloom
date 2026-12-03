# Production deployment

GitHub Actions deploys `main` to `cqaiclubOnline` at `https://trace-bloom.cqaiclub.online`. The workflow runs on a push to `main` or a manual dispatch from `main`. Production deployments are serialized.

## Build and release

`.github/workflows/deploy.yml` uses Ubuntu 22.04 and Node.js 24.18.0 to run `npm ci`, `npm run check`, `npm test`, and `npm run build`. Vite's `ssr.noExternal: true` inlines server dependencies into the build. CI then copies the build and package files to an isolated temporary directory without `node_modules`, starts the server there, and checks the home page and imagery sources endpoint. It records the commit in `REVISION` and packages only:

```text
build/
package.json
package-lock.json
REVISION
```

The archive contains no `.env` or `node_modules`, and packaging does not run `npm prune`. A GitHub Actions artifact is retained for seven days. The server receives the self-contained build over SSH and runs it with the dedicated Node.js runtime; it does not install dependencies or build the application. The isolated CI startup check verifies that the release works without the runner's installed packages.

Configure these repository Actions secrets:

| Secret | Value |
| --- | --- |
| `DEPLOY_HOST` | SSH hostname or IP address of `cqaiclubOnline` |
| `DEPLOY_USER` | `tracebloom-deploy` |
| `DEPLOY_SSH_KEY` | Dedicated deployment private key |
| `DEPLOY_KNOWN_HOSTS` | Server host-key entry verified through a trusted channel |

The workflow writes SSH files in a temporary directory with mode `0700`, gives the key mode `0600`, and requires strict host-key checking against the configured known-hosts file. It does not fetch or accept a new host key during deployment.

## Server layout

```text
/srv/apps/tracebloom/
├── .incoming/                 # Private uploads and deployment lock
├── releases/<git-sha>/        # Immutable, validated release contents
├── current -> releases/<git-sha>
└── runtime/node/              # Symlink to the dedicated Node.js 24.18.0 runtime
/etc/tracebloom/tracebloom.env  # Root-managed runtime configuration
```

The service account `tracebloom` runs the application. The separate SSH account `tracebloom-deploy` writes release directories and switches `current`. Give it write access to the application directory, `.incoming`, and `releases`, and membership in group `tracebloom` so it can grant the service read access. `.incoming` should be private to the deployment account. The service account needs read and traversal access to releases and the runtime, without write access to the application directory.

Install `deploy/deploy-release.sh` as the root-owned executable `/usr/local/libexec/tracebloom-deploy`. The server needs Bash, Python with `tarfile.data_filter`, GNU coreutils, `flock`, curl, sudo, and systemd. Python capability can be checked with `python3 -c 'import tarfile; assert hasattr(tarfile, "data_filter")'`.

Use a root-managed authorized-keys file for the deployment account, with a dedicated public-key entry:

```text
restrict,command="/usr/local/libexec/tracebloom-deploy" ssh-ed25519 DEPLOY_PUBLIC_KEY
```

The deployment account must not be able to edit this key file, its containing directories, or the forced-command executable. Grant only this command through a root-owned sudoers entry, checked with `visudo`:

```sudoers
tracebloom-deploy ALL=(root) NOPASSWD: /usr/bin/systemctl restart tracebloom.service
```

## Application service and HTTPS

Install `deploy/tracebloom.service` as `/etc/systemd/system/tracebloom.service`. It runs the dedicated Node runtime against `current/build/index.js`, listens on `127.0.0.1:18580`, and reads `/etc/tracebloom/tracebloom.env`:

```dotenv
NODE_ENV=production
HOST=127.0.0.1
PORT=18580
ORIGIN=https://trace-bloom.cqaiclub.online
NODE_OPTIONS=--max-old-space-size=256
```

Keep this file root-owned with mode `0600`; add optional provider settings from `.env.example` there. The unit runs as `tracebloom:tracebloom`, restarts on failure, limits memory to 384 MB, and enables `NoNewPrivileges`, `PrivateTmp`, `ProtectHome`, and `ProtectSystem=strict`. Enable it at boot with `systemctl enable tracebloom.service` after installing the unit and running `systemctl daemon-reload`.

Use `deploy/nginx.conf` as a dedicated site for this domain. It serves HTTP ACME challenges from `/var/www/tracebloom-acme`, redirects other HTTP traffic to HTTPS, and proxies HTTPS to the Node service with forwarded host, scheme, and client-address headers. Its certificate paths are `/etc/letsencrypt/live/trace-bloom.cqaiclub.online/fullchain.pem` and `privkey.pem`.

For the first certificate, enable only the HTTP server block until Certbot has issued the certificate using that webroot. Then enable the complete site, run `nginx -t`, and reload Nginx. Keep other sites in place, retain certificate renewal, and reload Nginx after renewal. TLS verification remains enabled for upstream application requests.

## Activation, verification, and rollback

The forced command accepts only `deploy` followed by a 40-character lowercase hexadecimal commit ID. It serializes deployments with a file lock, saves the archive privately, and extracts into a fresh temporary release directory. Archive checks reject absolute paths, parent traversal, unsupported entry types, and links escaping the release. `REVISION`, `build/index.js`, and `package.json` must be valid before the directory is renamed into place. An existing release for the same commit is validated and reused.

After atomically switching `current`, the script restarts only `tracebloom.service` and checks `http://127.0.0.1:18580/` for up to 15 seconds. A restart or health-check failure restores the previous symlink and restarts the service, then returns failure to GitHub Actions. If there was no previous release, it removes the new symlink and returns failure. Completed releases are retained for diagnosis and rollback.

After a successful workflow, inspect the service and public endpoint:

```sh
sudo systemctl status tracebloom.service --no-pager
sudo journalctl -u tracebloom.service -n 100 --no-pager
curl --fail --silent --show-error --output /dev/null https://trace-bloom.cqaiclub.online/
```

Check the editor, a track import, and PNG export in a browser. To manually restore an existing verified release, run as an administrator:

```sh
tracebloom_previous_sha=PREVIOUS_GIT_SHA
sudo ln -sfn "/srv/apps/tracebloom/releases/$tracebloom_previous_sha" /srv/apps/tracebloom/current.next
sudo mv -Tf /srv/apps/tracebloom/current.next /srv/apps/tracebloom/current
sudo systemctl restart tracebloom.service
```

Repeat the service, log, and public HTTP checks after rollback. Runtime configuration stays outside release directories across all switches.
