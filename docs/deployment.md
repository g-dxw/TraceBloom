# Production deployment

GitHub Actions deploys `main` to `cqaiclubOnline` at `https://trace-bloom.cqaiclub.online`. The workflow runs on a push to `main` or a manual dispatch from `main`. Production deployments are serialized.

## Build and release

`.github/workflows/deploy.yml` uses Ubuntu 22.04 and Node.js 24.18.0 to run `npm ci`, `npm run check`, `npm test`, and `npm run build`. It also checks, builds, and smoke-tests the native WeChat package; that package is not uploaded to WeChat by this workflow. CI creates a disposable Python virtual environment, installs the pinned requests dependency, and runs the track helper's offline unit tests. Vite's `ssr.noExternal: true` inlines server dependencies into the build. CI then copies the release files to an isolated temporary directory without `node_modules`, starts the server there, and checks the home page and imagery sources endpoint. It checks the Python assets and verifies that unavailable Python dependencies produce the documented `missing_dependency` response; this check makes no requests to Two Steps. It records the commit in `REVISION` and packages only:

```text
build/
package.json
package-lock.json
REVISION
scripts/2bulu/import_track.py
scripts/2bulu/runtime.mjs
scripts/2bulu/requirements.txt
scripts/2bulu/NOTICE.md
```

The archive contains no `.env`, Python virtual environment, session data, or `node_modules`, and packaging does not run `npm prune`. A GitHub Actions artifact is retained for seven days. The server receives the build and helper assets over SSH and runs them with the dedicated Node.js and optional Python runtimes. A release does not install system or Python packages or build the application. The isolated CI startup check verifies that the core editor works without the runner's installed packages; link import additionally requires the administrator-managed Python environment described below.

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
└── runtime/
    ├── node/                 # Dedicated Node.js 24.18.0 runtime
    └── 2bulu/                # Optional administrator-managed Python venv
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
TRACEBLOOM_2BULU_PYTHON=/srv/apps/tracebloom/runtime/2bulu/bin/python3
TRACEBLOOM_2BULU_NODE=/srv/apps/tracebloom/runtime/node/bin/node
```

Keep this file root-owned with mode `0600`; add optional provider settings from `.env.example` there. The unit runs as `tracebloom:tracebloom`, restarts on failure, limits memory to 384 MB, and enables `NoNewPrivileges`, `PrivateTmp`, `ProtectHome`, and `ProtectSystem=strict`. Enable it at boot with `systemctl enable tracebloom.service` after installing the unit and running `systemctl daemon-reload`.

### Enable Two Steps link import

The optional link importer requires Python 3.10 or later. It uses Python requests for HTTP and a short-lived Node process for the website's signing and response decoding. It does not launch a browser or retain cookies or downloaded tracks. Each release contains its own helper scripts under `current/scripts/2bulu/`; its Python packages remain outside releases so switching versions preserves the environment.

After the first release containing those assets is available, an administrator installs the dependency once:

```sh
sudo python3 -m venv /srv/apps/tracebloom/runtime/2bulu
sudo /srv/apps/tracebloom/runtime/2bulu/bin/python3 -m pip install \
  --requirement /srv/apps/tracebloom/current/scripts/2bulu/requirements.txt
sudo chown -R root:tracebloom /srv/apps/tracebloom/runtime/2bulu
sudo chmod -R o-rwx /srv/apps/tracebloom/runtime/2bulu
```

Install the operating system's Python venv package first if it is unavailable. Set the two `TRACEBLOOM_2BULU_*` entries shown above in `/etc/tracebloom/tracebloom.env`, then restart `tracebloom.service`. The Node wrapper also defaults its signing runtime to the service's current Node executable. Do not point these paths into a home directory: `ProtectHome=true` blocks access there. The packaged scripts in `/srv/apps/tracebloom/current` and the shared runtime under `/srv/apps/tracebloom/runtime` are readable with the existing service restrictions; no write access to releases or home directories is needed.

When a later release changes `requirements.txt`, an administrator updates the same environment using the pinned requirements before enabling that release's link importer. If the environment is missing, the editor and local file imports continue to work, and link import returns `missing_dependency`. Offline CI verifies this failure path; it does not establish that the upstream website currently accepts the protocol. Validate one public share link after enabling the runtime. No server environment is changed by the repository checks.

Use `deploy/nginx.conf` as a dedicated site for this domain. It serves HTTP ACME challenges from `/var/www/tracebloom-acme`, redirects other HTTP traffic to HTTPS, and proxies HTTPS to the Node service with forwarded host, scheme, and client-address headers. Its 100-second upstream read timeout accommodates the link importer's bounded 90-second helper timeout. Its certificate paths are `/etc/letsencrypt/live/trace-bloom.cqaiclub.online/fullchain.pem` and `privkey.pem`.

For the first certificate, enable only the HTTP server block until Certbot has issued the certificate using that webroot. Then enable the complete site, run `nginx -t`, and reload Nginx. Keep other sites in place, retain certificate renewal, and reload Nginx after renewal. TLS verification remains enabled for upstream application requests.

## Activation, verification, and rollback

The forced command accepts only `deploy` followed by a 40-character lowercase hexadecimal commit ID. It serializes deployments with a file lock, saves the archive privately, and extracts into a fresh temporary release directory. Archive checks reject absolute paths, parent traversal, unsupported entry types, links escaping the release, and unexpected files under `scripts/`. `REVISION`, `build/index.js`, `package.json`, and all four track helper assets must be valid before the directory is renamed into place. An existing release for the same commit is validated and reused. Previous releases created before link import was introduced remain valid rollback targets.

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
