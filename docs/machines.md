# Machines

Store one file per machine in `inventory/machines/<name>.json`. In the
[sample machine](../nix/inventory/machines/demo.json), the machine name and `hostname` are both `demo`
and `template` selects `inventory/templates/base.json`.

- `hostname` becomes the NixOS host's network name.
- `template` names the [shared template](templates.md) without the `.json` extension.
- Optional machine settings override the template. Nested objects merge recursively, machine lists such as
  `packages` replace the template's list, and `modules` combines both lists.
- Optional `custom` entries set NixOS options by dotted paths. For example, `"custom": {"networking.useDHCP": false}`
  sets `networking.useDHCP` for that machine.

For managed deployments, expose `nixosConfigurations.<name>` from the repository's flake. Include
`modules/inventory.nix` in that host's NixOS modules and pass the filename stem as `specialArgs.machineName`.
Keep host-specific hardware, disk, boot, and SSH configuration in the flake's host modules.

`inventory/deployment.json` holds a list of deployment entries. Each entry's `machine` is the filename stem and
`target` is the SSH address in `user@host:port` format. Replace the reserved target in the
[sample deployment](../nix/inventory/deployment.json) with your own before deploying.
