# Templates

A template defines shared NixOS configuration for one or more machines. Store each template in
`inventory/templates/<name>.json`. A machine refers to it by filename without `.json`. The
[sample template](../nix/inventory/templates/base.json) is named `base`.

- `modules` lists NixOS modules to import from the repository's `modules/` directory, without the `.nix` extension.
  Use the module's relative path for a subdirectory, such as `net/firewall`.
- `packages` lists top-level package names from the flake's Nixpkgs, such as `hello`.
- `users` maps account names to NixOS user settings. Each user's `authorizedKeys` list refers to names in
  `inventory/pubkeys.json`, which maps each name to an OpenSSH public key.
- `mod-<id>` holds settings declared by the corresponding module. For example, `mod-resolved.enable` configures
  the `resolved` module. See [Module configuration schemas](schemas.md) for the UI form definitions.

Use empty lists for unused `modules` and `packages`, and an empty object for unused `users`. Put host-specific
settings in the [machine file](machines.md).

Use `resolved` for the base resolver settings or `net/resolved` to also configure DNS-over-TLS, domains, and
DNS delegates. Both use `mod-resolved`. Delegates with an omitted DNS server use `mod-networking.gateway`.

Turning on a module in the editor also saves `enable: true` for modules whose Nix enable option
defaults to off. This applies when adding ext4, Firewall, Static IPv4 Routes, or WireGuard.
If one of these modules is already listed in inventory and disabled, use its Enable checkbox
to activate it. Fill in any required settings before deploying.

Including `auto-upgrade` in `modules` enables unattended upgrades by default. To keep the module
imported with upgrades disabled, set `mod-auto-upgrade.enable` to `false`.
