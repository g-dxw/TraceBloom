#!/bin/bash
set -euo pipefail
umask 0027

if [[ ! ${SSH_ORIGINAL_COMMAND:-} =~ ^deploy\ ([0-9a-f]{40})$ ]]; then
    printf 'deploy rejected\n' >&2
    exit 64
fi
revision="${BASH_REMATCH[1]}"
app_root=/srv/apps/tracebloom
incoming="$app_root/.incoming"
releases="$app_root/releases"
release="$releases/$revision"
archive=''
staging=''
next_link=''

cleanup() {
    [[ -z "$archive" ]] || rm -f -- "$archive"
    [[ -z "$staging" ]] || rm -rf -- "$staging"
    [[ -z "$next_link" ]] || rm -f -- "$next_link"
    return 0
}
trap cleanup EXIT

fail() {
    printf 'deploy %s failed\n' "$revision" >&2
    exit 1
}

valid_release() {
    [[ -d "$1" && ! -L "$1" && -f "$1/REVISION" && ! -L "$1/REVISION" \
        && -f "$1/build/index.js" && -f "$1/package.json" ]] \
        && [[ "$(cat -- "$1/REVISION")" == "$2" ]]
}

valid_2bulu_assets() {
    local asset
    for asset in import_track.py runtime.mjs requirements.txt NOTICE.md; do
        [[ -f "$1/scripts/2bulu/$asset" && ! -L "$1/scripts/2bulu/$asset" ]] || return 1
    done
}

set_current() {
    next_link="$app_root/.current.$revision.$$"
    ln -s -- "$1" "$next_link" || return 1
    mv -Tf -- "$next_link" "$app_root/current" || return 1
    next_link=''
}

[[ "$(id -un)" == tracebloom-deploy ]] || fail
[[ -d "$incoming" && -d "$releases" ]] || fail
exec 9> "$incoming/deploy.lock"
flock -x 9
printf 'deploy %s\n' "$revision"

archive="$(mktemp "$incoming/$revision.XXXXXX.tar.gz")"
cat > "$archive"
staging="$(mktemp -d "$releases/.incoming-$revision.XXXXXX")"

# Extract only expected application paths; data_filter also blocks escaping links.
if ! /usr/bin/python3 - "$archive" "$staging" <<'PY'
import pathlib
import sys
import tarfile

archive, destination = sys.argv[1:]
allowed = {'build', 'scripts', 'package.json', 'package-lock.json', 'REVISION'}
helper_assets = {'import_track.py', 'runtime.mjs', 'requirements.txt', 'NOTICE.md'}
try:
    if not hasattr(tarfile, 'data_filter'):
        raise RuntimeError('A patched Python tarfile implementation is required')
    with tarfile.open(archive, 'r:gz', errorlevel=2) as bundle:
        members = bundle.getmembers()
        for member in members:
            path = pathlib.PurePosixPath(member.name)
            if path.is_absolute() or '..' in path.parts or not path.parts or path.parts[0] not in allowed:
                raise ValueError('Invalid archive path')
            if not (member.isfile() or member.isdir() or member.issym()):
                raise ValueError('Unsupported archive entry')
            if path.parts[0] == 'scripts':
                if len(path.parts) != 3 or path.parts[1] != '2bulu' or path.parts[2] not in helper_assets or not member.isfile():
                    raise ValueError('Invalid track helper asset')
            elif path.parts[0] != 'build' and (len(path.parts) != 1 or not member.isfile()):
                raise ValueError('Invalid release metadata')
        bundle.extractall(destination, members=members, filter='data')
except Exception:
    sys.exit(1)
PY
then
    fail
fi

valid_release "$staging" "$revision" || fail
valid_2bulu_assets "$staging" || fail
chgrp -hR tracebloom "$staging"
chmod -R u+rwX,g+rX,g-w,o-rwx "$staging"
if [[ -e "$release" || -L "$release" ]]; then
    valid_release "$release" "$revision" || fail
    valid_2bulu_assets "$release" || fail
    rm -rf -- "$staging"
else
    mv -T -- "$staging" "$release"
fi
staging=''

previous=''
if [[ -L "$app_root/current" ]]; then
    previous="$(readlink -e -- "$app_root/current")" || fail
    [[ "$previous" =~ ^/srv/apps/tracebloom/releases/[0-9a-f]{40}$ ]] || fail
    valid_release "$previous" "${previous##*/}" || fail
elif [[ -e "$app_root/current" ]]; then
    fail
fi

set_current "$release" || fail
if sudo -n /usr/bin/systemctl restart tracebloom.service \
    && /usr/bin/timeout 15s /bin/bash -c \
        'until /usr/bin/curl --noproxy "*" --fail --silent --connect-timeout 1 --max-time 2 --output /dev/null http://127.0.0.1:18580/; do sleep 1; done'; then
    printf 'health %s ok\n' "$revision"
    exit 0
fi

printf 'health %s failed\n' "$revision" >&2
if [[ -n "$previous" ]]; then
    set_current "$previous" || fail
    printf 'rollback %s\n' "${previous##*/}" >&2
else
    rm -f -- "$app_root/current"
    printf 'rollback %s no-previous-release\n' "$revision" >&2
fi
sudo -n /usr/bin/systemctl restart tracebloom.service >/dev/null 2>&1 || true
exit 1
