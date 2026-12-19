# Download a new installer ISO

**Download new ISO** builds a bootable NixOS installer from the current managed checkout and downloads it in your
browser. The standalone Quickstart leaves `NIX_REPOSITORY` empty, so it has no managed checkout to build from.

## Define the installer

Complete the [managed repository setup](../README.md#managed-nixos-repository). In the repository's root
`flake.nix`, define `nixosConfigurations.installer` with a NixOS installer image module for your target
architecture. The [bundled example flake](../nix/flake.nix) defines an x86-64 minimal installer and configures
SSH for deployment. If you use that example, replace its placeholder authorized keys with your deployment
public key before committing the installer configuration.

## Build and download

1. Sync the installer configuration into Nixson's checkout. To build with newer flake inputs, finish
   [upgrading the inputs](upgrade.md) first.
2. Click **Download new ISO** in the header. Nixson runs a build of
   `.#nixosConfigurations.installer.config.system.build.isoImage` and expects exactly one `.iso` in the
   build output's `iso/` directory.
3. Follow the build in the installer console. The browser starts the download on success. Use **Download ISO**
   to retry the transfer while the latest job still shows **Installer ISO ready**.

Boot the target from the downloaded image to start the installer environment. If the build fails, open
**View console** to see the Nix output. Check that the installer output exists in the checkout and produces
a single ISO.
