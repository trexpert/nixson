#!/usr/bin/env bash
set -euo pipefail
umask 077

# Usage: setup-wireguard.sh STORAGE DEPLOYMENT_IP SERVER_IP WG_PORT
# Each invocation replaces both identities. Run only for a new installation.
[[ $# == 4 ]] || { echo 'Expected storage, deployment IP, server IPv4 and port' >&2; exit 1; }
storage=$1
endpoint=$2
server=$3
port=$4
[[ $endpoint =~ ^[0-9a-fA-F:.]+$ && $server =~ ^[0-9]+\.[0-9]+\.[0-9]+\.1$ && $port =~ ^[0-9]+$ ]] || exit 1
name=${endpoint//[.:]/-}
[[ $name =~ ^[a-z0-9_-]{1,15}$ ]] || { echo 'Deployment IP must produce a WireGuard name of at most 15 characters' >&2; exit 1; }
mkdir -p -- "$storage"
chmod 700 -- "$storage"
prefix=${server%.1}
for role in host nixson; do
  key="$storage/${endpoint}_${role}.key"
  pub="$storage/${endpoint}_${role}.pub"
  [[ ! -L $key && ! -L $pub ]] || exit 1
  wg genkey > "$key"
  wg pubkey < "$key" > "$pub"
  chmod 600 -- "$key" "$pub"
done
conf="$storage/${name}.conf"
[[ ! -L $conf ]] || exit 1
public_endpoint=$endpoint
[[ $endpoint != *:* ]] || public_endpoint="[$endpoint]"
cat > "$conf" <<CONFIG
[Interface]
PrivateKey = $(cat "$storage/${endpoint}_nixson.key")
Address = ${prefix}.10/32

[Peer]
PublicKey = $(cat "$storage/${endpoint}_host.pub")
Endpoint = ${public_endpoint}:${port}
AllowedIPs = ${prefix}.0/24
PersistentKeepalive = 25
CONFIG
chmod 600 -- "$conf"
