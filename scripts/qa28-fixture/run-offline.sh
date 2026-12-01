#!/bin/sh
# QA28 SSD native-runner cold host launcher. Ordinary user only.
# Consumes a frozen private bundle; never imports from a mutable worktree.
# No host browser execution, no listener, no host HOME/profile, no --no-sandbox.
#
# Modes:
#   dash run-offline.sh --stage=DIR --out=NEWDIR --candidate-sha256=HEX [--cold-only]
#   dash run-offline.sh --verify-browser=TREE --metadata=DIR [--exec-runner]
# The second mode is the small shared verifier: on the host (cold-only) it
# checks the staged browser, inside the namespace it checks the MOUNTED
# /browser bytes and the full closed %y %m %p %l inventory before exec.
set -eu
umask 077

usage() {
    printf 'usage: dash run-offline.sh --stage=DIR --out=NEWDIR --candidate-sha256=HEX [--cold-only]\n' >&2
    printf '       dash run-offline.sh --verify-browser=TREE --metadata=DIR [--exec-runner]\n' >&2
}

stage=
out=
candidate_sha=
cold_only=0
verify_tree=
metadata=
exec_runner=0
for arg in "$@"; do
    case $arg in
        --stage=*) stage=${arg#*=} ;;
        --out=*) out=${arg#*=} ;;
        --candidate-sha256=*) candidate_sha=${arg#*=} ;;
        --cold-only) cold_only=1 ;;
        --verify-browser=*) verify_tree=${arg#*=} ;;
        --metadata=*) metadata=${arg#*=} ;;
        --exec-runner) exec_runner=1 ;;
        *) printf 'refusing unrecognized argument: %s\n' "$arg" >&2; exit 2 ;;
    esac
done

[ "$(id -u)" -ne 0 ] || { printf 'refusing uid 0\n' >&2; exit 2; }

manifest_sha=e409b04df6f461ce9957e49a22629918501ef2565110da34258773585d84c1f6
inventory_sha=4b1fcb42b75e9adb38765dbac93a30c9696de45266f2bec10ff49eec67e971a4
chrome_sha=fc72abf84931a440c114f5eaf216433ca9b3ea051eafa6d6c5e9423848373ccd
oracle_sha=e041d75d2385b0fee6a41938f3401084c81e507f764476c931c660fa314e489f
dash_sha=86d31f6fb799e91fa21bad341484564510ca287703a16e9e46c53338776f4f42
bwrap_sha=a6203eb2d9ebc2e0e9549c55cda170df85a4e269d4369db3f58dc6c2413d1ba3
timeout_sha=4fccd5b0192653a2446b745d5385ea547b78e466150e07ade9e2caff2b7f4e08
node_sha=89af8424dd53e560b1933f87ba650d8bf57c83ca5a04600eefb31f416aabbae7

# --- shared browser verifier ------------------------------------------------
# Pinned manifest/inventory digests, exact 303-file digest check, and the full
# closed path/type/mode/link-count inventory. Used identically on the host
# staged copy and on the bytes actually mounted at /browser.
verify_browser_tree() {
    vtree=$1
    vmeta=$2
    [ -d "$vtree" ] && [ ! -L "$vtree" ] || { printf 'browser tree missing: %s\n' "$vtree" >&2; return 1; }
    [ -d "$vmeta" ] || { printf 'chromium metadata missing: %s\n' "$vmeta" >&2; return 1; }
    printf '%s  %s\n' "$manifest_sha" "$vmeta/distribution.sha256" | sha256sum --strict --status --check || {
        printf 'distribution manifest digest mismatch\n' >&2; return 1;
    }
    printf '%s  %s\n' "$inventory_sha" "$vmeta/distribution.inventory" | sha256sum --strict --status --check || {
        printf 'distribution inventory digest mismatch\n' >&2; return 1;
    }
    [ "$(grep -c '^f ' "$vmeta/distribution.inventory")" = 303 ] || {
        printf 'inventory must contain exactly 303 files\n' >&2; return 1;
    }
    (cd "$vtree" && sha256sum --check --status "$vmeta/distribution.sha256") || {
        printf 'closed 303-file digest verification failed: %s\n' "$vtree" >&2; return 1;
    }

    # Regular browser files must be standalone: a link count other than one
    # means the verified bytes can be mutated through another pathname. The
    # scan must also fail closed on a find ERROR: an unreadable subtree can
    # truncate the listing before or after any output, so a silent empty
    # result is never proof that no file is hard-linked.
    links=$(find "$vtree" -type f ! -links 1 -print -quit) || {
        printf 'hard-link scan did not complete (find exit %s): %s\n' "$?" "$vtree" >&2
        return 1
    }
    if [ -n "$links" ]; then
        printf 'regular browser file has hard-link count other than one: %s\n' "$vtree" >&2
        return 1
    fi
    # One exact inventory: GNU find %l is the symlink TARGET (empty for
    # non-links), not a link count, so it is compared as a field, not tested
    # numerically. This is byte-identical to the originally collected form.
    vwork=$(mktemp -d)
    (cd "$vtree" && find . -printf '%y %m %p %l\n' | LC_ALL=C sort) >"$vwork/observed"
    LC_ALL=C sort "$vmeta/distribution.inventory" >"$vwork/pinned"
    if ! cmp -s "$vwork/observed" "$vwork/pinned"; then
        cmp "$vwork/observed" "$vwork/pinned" >&2 || true
        rm -rf -- "$vwork"
        printf 'closed %%y %%m %%p %%l inventory mismatch: %s\n' "$vtree" >&2
        return 1
    fi
    rm -rf -- "$vwork"
    printf 'browser tree verified: %s\n' "$vtree"
    return 0
}

if [ -n "$verify_tree" ] || [ -n "$metadata" ]; then
    [ -n "$verify_tree" ] && [ -n "$metadata" ] || { usage; exit 2; }
    verify_browser_tree "$verify_tree" "$metadata" || exit 2
    if [ "$exec_runner" -eq 1 ]; then
        case "${QA28_SCENARIOS_SHA:-}:${QA28_WALLET_SHA:-}" in
            *[!0-9a-f:]*) printf 'bad reviewed pins from environment\n' >&2; exit 2 ;;
        esac
        [ ${#QA28_SCENARIOS_SHA} -eq 64 ] && [ ${#QA28_WALLET_SHA} -eq 64 ] || {
            printf 'reviewed pins must be 64 hex bytes\n' >&2; exit 2;
        }
        # Fixed native argv; no operator overrides inside the namespace.
        exec /bin/node /fixture/run.mjs \
            --fixture-dir=/fixture --work-dir=/work --evidence-dir=/work/evidence \
            --timeout-ms=150000 \
            --reviewed-bytes-sha256="${QA28_SCENARIOS_SHA},${QA28_WALLET_SHA}"
    fi
    exit 0
fi

[ -n "$stage" ] && [ -n "$out" ] && [ -n "$candidate_sha" ] || { usage; exit 2; }
[ -d "$stage" ] && [ ! -L "$stage" ] || { printf 'private stage missing or symlink\n' >&2; exit 2; }
[ -d "$stage/chrome" ] && [ ! -L "$stage/chrome" ] || { printf 'browser tree missing or symlink\n' >&2; exit 2; }
[ -d "$stage/chromium" ] && [ ! -L "$stage/chromium" ] || { printf 'chromium metadata missing or symlink\n' >&2; exit 2; }

# Fixed 9-name schema. No additions, no omissions, no symlinks.
fixed='manifest.json run.mjs scenarios.mjs wallet.mjs acceptance.mjs acceptance.test.mjs run-offline.sh base.txt synthetic-oracle.json'
for f in $fixed; do
    [ -f "$stage/$f" ] && [ ! -L "$stage/$f" ] || { printf 'missing or symlinked bundle leaf: %s\n' "$f" >&2; exit 2; }
done
[ -f "$stage/candidate-inputs.sha256" ] && [ ! -L "$stage/candidate-inputs.sha256" ] || {
    printf 'missing candidate-inputs.sha256\n' >&2; exit 2;
}
# Exact schema: the manifest must list exactly these nine names, once each.
schema=$(mktemp -d)
printf '%s\n' $fixed | LC_ALL=C sort >"$schema/expected"
awk '{print $2}' "$stage/candidate-inputs.sha256" | LC_ALL=C sort >"$schema/actual"
cmp -s "$schema/expected" "$schema/actual" || {
    rm -rf -- "$schema"
    printf 'candidate manifest schema is not the fixed nine names\n' >&2; exit 2
}
rm -rf -- "$schema"

[ "$candidate_sha" = "$(sha256sum -- "$stage/candidate-inputs.sha256" | awk '{print $1}')" ] || {
    printf 'operator candidate manifest digest mismatch\n' >&2; exit 2;
}
grep -qx "$dash_sha  /usr/bin/dash" "$stage/chromium/host-executables.sha256" || {
    printf 'dash pin missing from retained host executables\n' >&2; exit 2;
}

printf '%s  %s\n' "$chrome_sha" "$stage/chrome/chrome" | sha256sum --check --status || {
    printf 'Chrome executable digest mismatch\n' >&2; exit 2;
}
verify_browser_tree "$stage/chrome" "$stage/chromium" || exit 2

# base.txt carries the exact HEAD and tree on separate lines; no git is run.
[ "$(wc -l <"$stage/base.txt")" -eq 2 ] || { printf 'base.txt must have exactly two lines\n' >&2; exit 2; }
base=$(sed -n '1p' "$stage/base.txt")
tree=$(sed -n '2p' "$stage/base.txt")
case $base in *[!0-9a-f]*|'') printf 'bad HEAD in base.txt\n' >&2; exit 2 ;; esac
case $tree in *[!0-9a-f]*|'') printf 'bad tree in base.txt\n' >&2; exit 2 ;; esac
[ ${#base} -eq 40 ] && [ ${#tree} -eq 40 ] || { printf 'HEAD/tree must be 40 hex bytes\n' >&2; exit 2; }

node=$(command -v node) || { printf 'node not found\n' >&2; exit 2; }
node=$(realpath "$node")
for pair in "/usr/bin/dash:$dash_sha" "/usr/bin/bwrap:$bwrap_sha" "/usr/bin/timeout:$timeout_sha" "$node:$node_sha"; do
    path=${pair%:*}
    digest=${pair##*:}
    got=$(sha256sum -- "$path" | awk '{print $1}')
    [ "$got" = "$digest" ] || { printf 'host executable digest mismatch: %s\n' "$path" >&2; exit 2; }
done

# Verify each of the nine staged leaves directly against the trusted manifest.
for f in $fixed; do
    want=$(awk -v name="$f" '$2 == name {print $1}' "$stage/candidate-inputs.sha256")
    [ ${#want} -eq 64 ] || { printf 'candidate manifest missing or malformed entry: %s\n' "$f" >&2; exit 2; }
    got=$(sha256sum -- "$stage/$f" | awk '{print $1}')
    [ "$got" = "$want" ] || { printf 'bundle leaf does not match trusted manifest: %s\n' "$f" >&2; exit 2; }
done
[ "$(awk '$2 == "synthetic-oracle.json" {print $1}' "$stage/candidate-inputs.sha256")" = "$oracle_sha" ] || {
    printf 'candidate manifest oracle entry is not the pinned oracle\n' >&2; exit 2;
}

# Private receipts live OUTSIDE the writable /work mount and are created
# before any write happens.
out=$(realpath -m "$out")
mkdir -m 0700 -- "$out"
sealed="$out.sealed"
inputs="$sealed/inputs"
receipts="$out.receipts"
mkdir -m 0700 -- "$sealed"
mkdir -m 0700 -- "$inputs"
mkdir -m 0700 -- "$receipts"
for f in $fixed; do
    cp -- "$stage/$f" "$inputs/$f"
    chmod 0400 -- "$inputs/$f"
done
# The verified manifest itself is copied into the host-private sealed area so
# later reads never consult the private bundle again.
cp -- "$stage/candidate-inputs.sha256" "$sealed/candidate-inputs.sha256"
chmod 0400 -- "$sealed/candidate-inputs.sha256"
[ "$(sha256sum -- "$sealed/candidate-inputs.sha256" | awk '{print $1}')" = "$candidate_sha" ] || {
    printf 'sealed manifest copy is not the operator-pinned manifest\n' >&2; exit 2;
}
for f in $fixed; do
    want=$(awk -v name="$f" '$2 == name {print $1}' "$sealed/candidate-inputs.sha256")
    [ "$(sha256sum -- "$inputs/$f" | awk '{print $1}')" = "$want" ] || {
        printf 'staged copy does not match sealed manifest: %s\n' "$f" >&2; exit 2;
    }
done
scenarios_sha=$(awk '$2 == "scenarios.mjs" {print $1}' "$sealed/candidate-inputs.sha256")
wallet_sha=$(awk '$2 == "wallet.mjs" {print $1}' "$sealed/candidate-inputs.sha256")
base_sha=$(awk '$2 == "base.txt" {print $1}' "$sealed/candidate-inputs.sha256")
[ "$(sha256sum -- "$inputs/base.txt" | awk '{print $1}')" = "$base_sha" ] || {
    printf 'sealed base.txt does not match its manifest entry\n' >&2; exit 2;
}
baseline="$sealed/fixture-inputs.sha256"
(cd "$inputs" && sha256sum -- $fixed) >"$baseline"

# Re-derive base/HEAD from the sealed copy and exercise the same shared
# verifier that will run inside the namespace, against the staged browser.
base=$(sed -n '1p' "$inputs/base.txt")
tree=$(sed -n '2p' "$inputs/base.txt")
verify_browser_tree "$stage/chrome" "$stage/chromium" >"$receipts/cold-browser-verify.log" || {
    printf 'cold shared-verifier check failed; see %s\n' "$receipts/cold-browser-verify.log" >&2; exit 2;
}

if [ "$cold_only" -eq 1 ]; then
    # Same read-only /browser and /chromium mounts, clearenv/PATH and unshare
    # set as the native dispatch below, but only the verifier runs: no Node
    # runner, no Chromium invocation, and no writable /work bind (the sealed
    # inputs are still mounted read-only at /fixture for the verifier copy).
    cold_rc=0
    /usr/bin/timeout -k 5s 30s /usr/bin/bwrap \
        --die-with-parent --new-session \
        --unshare-net --unshare-pid --unshare-ipc --unshare-uts \
        --ro-bind /usr /usr --ro-bind /lib /lib --ro-bind /lib64 /lib64 \
        --ro-bind /etc/fonts /etc/fonts --ro-bind /etc/ld.so.cache /etc/ld.so.cache \
        --ro-bind "$stage/chrome" /browser --ro-bind "$stage/chromium" /chromium \
        --ro-bind "$node" /bin/node \
        --ro-bind "$inputs" /fixture \
        --dev /dev --proc /proc --tmpfs /tmp --tmpfs /run \
        --clearenv --setenv PATH /usr/bin:/bin --setenv LANG C.UTF-8 \
        --chdir / -- /usr/bin/dash /fixture/run-offline.sh \
            --verify-browser=/browser --metadata=/chromium \
        >"$receipts/cold-namespace-browser-verify.log" 2>&1 || cold_rc=$?
    # Retain post-run fixture integrity: no writes were requested, so any
    # changed sealed leaf makes this a cold FAIL.
    (cd "$inputs" && sha256sum --check "$baseline") >"$receipts/postrun-inputs.log" || cold_rc=1
    if [ "$cold_rc" -eq 0 ] \
        && grep -qx 'browser tree verified: /browser' "$receipts/cold-namespace-browser-verify.log"; then
        printf 'QA28 cold-only verification PASS (sealed+mount source); no browser invocation\n'
        exit 0
    fi
    printf 'QA28 cold-only verification FAIL (rc=%s); terminal: %s\n' \
        "$cold_rc" "$receipts/cold-namespace-browser-verify.log" >&2
    exit 1
fi
netns=$(readlink /proc/self/ns/net)
{
    printf 'base=%s\ntree=%s\nhostNetns=%s\n' "$base" "$tree" "$netns"
    printf 'node='; "$node" --version
    printf 'bwrap='; /usr/bin/bwrap --version
    sha256sum "$stage/chrome/chrome" "$node" /usr/bin/dash /usr/bin/bwrap /usr/bin/timeout
    sha256sum "$sealed/candidate-inputs.sha256" "$stage/chromium/distribution.sha256" "$stage/chromium/distribution.inventory"
} >"$receipts/host-inputs.txt"
(cd "$stage/chrome" && sha256sum --check "$stage/chromium/distribution.sha256") >"$receipts/chromium-distribution.sha256.log" || exit 2

rc=0
/usr/bin/timeout -k 5s 180s /usr/bin/bwrap \
    --die-with-parent --new-session \
    --unshare-net --unshare-pid --unshare-ipc --unshare-uts \
    --ro-bind /usr /usr --ro-bind /lib /lib --ro-bind /lib64 /lib64 \
    --ro-bind /etc/fonts /etc/fonts --ro-bind /etc/ld.so.cache /etc/ld.so.cache \
    --ro-bind "$stage/chrome" /browser --ro-bind "$stage/chromium" /chromium \
    --ro-bind "$node" /bin/node \
    --ro-bind "$inputs" /fixture --bind "$out" /work \
    --dev /dev --proc /proc --tmpfs /tmp --tmpfs /run \
    --clearenv --setenv PATH /usr/bin:/bin --setenv LANG C.UTF-8 \
    --setenv HOME /work --setenv XDG_RUNTIME_DIR /work \
    --setenv CHROME_BIN /browser/chrome --setenv CHROME_SHA "$chrome_sha" --setenv HOST_NETNS "$netns" \
    --setenv FIXTURE_BASE "$base" --setenv FIXTURE_TREE "$tree" --setenv FIXTURE_HEAD "$base" \
    --setenv QA28_ORACLE_JSON "/fixture/synthetic-oracle.json" \
    --setenv QA28_SCENARIOS_SHA "$scenarios_sha" --setenv QA28_WALLET_SHA "$wallet_sha" \
    --chdir /work -- /usr/bin/dash /fixture/run-offline.sh \
        --verify-browser=/browser --metadata=/chromium --exec-runner \
    >"$receipts/stdout.log" 2>"$receipts/stderr.log" || rc=$?

(cd "$inputs" && sha256sum --check "$baseline") >"$receipts/postrun-inputs.log" || rc=1
evidence_src=$(find "$out/evidence" -name evidence.json -type f 2>/dev/null | LC_ALL=C sort | tail -n 1)
if [ -n "$evidence_src" ]; then
    cp -- "$evidence_src" "$receipts/evidence.json"
    chmod 0400 -- "$receipts/evidence.json"
else
    rc=1
fi
# Terminal witness must parse as PASS; anything else (including absent
# status/timing) can never yield a run-level PASS.
if [ ! -s "$receipts/evidence.json" ] \
    || ! grep -q '"status": "PASS"' "$receipts/evidence.json" \
    || ! grep -q '"finishedAt":' "$receipts/evidence.json" \
    || grep -q '"status": "FAIL"' "$receipts/evidence.json"; then
    printf 'terminal witness is not a PASS in %s\n' "$receipts/evidence.json" >&2
    rc=1
fi
printf '%s\n' "$rc" >"$receipts/exit-status.txt"
if [ "$rc" -ne 0 ]; then
    printf 'QA28 fixture FAIL (rc=%s); terminal: %s/stdout.log %s/stderr.log\n' "$rc" "$receipts" "$receipts" >&2
fi
exit "$rc"
