# Upgrade flake inputs

**Upgrade** updates the inputs pinned in your managed NixOS repository's `flake.lock`. It can pick up a newer
Nixpkgs revision, kernel, or other dependency according to the inputs declared in your root `flake.nix`.

## Run an upgrade

1. Complete the [managed repository setup](../README.md#managed-nixos-repository) and give Nixson permission to push
   to `main`. The standalone Quickstart leaves `NIX_REPOSITORY` empty, so **Upgrade** is disabled.
2. Resolve local changes and synchronize `main` with `origin/main` before starting. Nixson checks for a clean
   checkout, fetches `origin/main`, and requires both branches to point to the same commit.
3. Click **Upgrade** and follow the command output in the console. Nixson runs `nix flake update` from the
   repository root. If the root `flake.lock` changes, Nixson commits it as `Upgrade flake inputs` and pushes
   directly to `main`. If all inputs are already current, the operation finishes without a commit.

Review the resulting lock-file changes in Git. Use a separate rebuild to deploy the updated configuration to
running machines, or use [Download new ISO](installer-iso.md) to build an installer with the updated inputs.

## Automatic upgrades

Managed repositories default to a nightly upgrade during the 03:00 UTC hour. Use **Automatic flake updates**
in the repository status panel to change this setting, then **Apply** to commit it. The setting is stored in
`inventory/auto-update.json`. Manual upgrades remain available when the schedule is disabled.
