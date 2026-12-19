#!/bin/sh
set -eu

trim() {
    value=$1
    value=${value#"${value%%[![:space:]]*}"}
    printf '%s' "${value%"${value##*[![:space:]]}"}"
}

stage_key() {
    source=$(trim "$1")
    case "$source" in
        /run/nixson-ssh/*)
            if [ ! -f "$source" ] || [ ! -r "$source" ]; then
                printf '%s must point to a readable private key. Check host file and directory permissions.\n' "$3" >&2
                return 1
            fi
            install -d -m 700 /run/nixson-ssh-private || return 1
            install -m 600 -- "$source" "$2" || return 1
            printf '%s' "$2"
            ;;
        *)
            printf '%s' "$source"
            ;;
    esac
}

if [ -n "$(trim "${NIX_REPOSITORY:-}")" ]; then
    NIX_REPOSITORY_KEY=$(stage_key "${NIX_REPOSITORY_KEY:-}" /run/nixson-ssh-private/repository NIX_REPOSITORY_KEY)
    NIX_DEPLOYMENT_KEY=$(stage_key "${NIX_DEPLOYMENT_KEY:-}" /run/nixson-ssh-private/deployment NIX_DEPLOYMENT_KEY)
    export NIX_REPOSITORY_KEY NIX_DEPLOYMENT_KEY
fi

exec "$@"
