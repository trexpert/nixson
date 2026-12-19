# Nixson

![banner.png](docs/assets/banner.png)

Nixson is a web inventory editor and deployment console for NixOS. Think of an Ansible inventory that groups machines
under shared settings, with NixOS modules defining what each machine runs. Nixson writes those settings to JSON in your
Git repository, giving you one place to edit a fleet, install machines with NixOS Anywhere, and run rebuilds over SSH.

> [!NOTE]
> This is the first public release of Nixson. I built it to meet my own needs, and it’s still experimental and
> actively developed. Feature requests, suggestions, contributions, and reports from test environments are welcome.

[Quickstart](#try-nixson-quickstart) · [Managed NixOS repository](#managed-nixos-repository) ·
[Standalone module testing](#standalone-module-testing) ·
[Development](#development) · [Contributing](#contributing)

[GitHub](https://github.com/trexpert/nixson) is the primary repository for issues, pull requests, and private
security reports. [Codeberg](https://codeberg.org/trexpert/nixson) mirrors the repository.

## Is Nixson vibe-coded?

Almost. I started Nixson without relying on AI. As I saw how much it could speed up development, AI began to play a
larger role. I aim to balance that speed with my own review of AI-generated changes. Nixson is a complex project, and
that review takes time and judgment.

## Why Nixson

- **Reuse configuration across machines.** Put common users, packages, and modules in a template, then override
  individual settings in each machine's inventory.
- **Manage installs and updates from one console.** Track inventory changes in Git, install through rescue SSH with
  NixOS Anywhere, and rebuild running systems individually or in batches.
- **Manage WireGuard access.** Nixson can provision a management peer during installation and use the tunnel for
  subsequent rebuilds. Create, renew, or revoke client peers from the machine's WireGuard settings and deploy the
  updated peer list to activate it.
- **Keep deployment credentials encrypted.** Create the vault in **Vault Config** to store selected user passwords,
  an SSH key passphrase, and WireGuard secrets in `inventory/vault.json`. Git can track the encrypted file while
  the SSH private key stays in an external file. A deployment batch can unlock the vault once for its operations.
  [Vault administration and recovery](docs/vault.md)

## How JSON becomes NixOS configuration

[`inventory.nix`](nix/modules/inventory.nix) is the small NixOS module that connects the JSON inventory to Nix.
Import it from your configuration repository's `nixosSystem` and pass the inventory file's basename as
`specialArgs.machineName`. For `demo`, the module reads `inventory/machines/demo.json`, loads the template that
entry names, and overlays the machine's settings. It concatenates the module lists, resolves package names from
Nixpkgs and user SSH key names from `inventory/pubkeys.json`, and applies the result as NixOS configuration.

The module runs during Nix evaluation, so you can also edit the JSON by hand and use your existing NixOS workflow.

## Try Nixson (Quickstart)

Try the inventory editor with the bundled sample data. From the Nixson source checkout on Linux with Docker Engine
and Compose v2, leave `NIX_REPOSITORY` empty and run:

```bash
docker compose -f compose.quick.yaml up -d --build
```

Open [http://127.0.0.1:5173](http://127.0.0.1:5173). Open the `demo` machine to see what it inherits from the `base`
template, then edit `base` to try saving a change. Compose keeps inventory edits in a local volume.

Press Ctrl+C to stop the services. Run `docker compose -f compose.quick.yaml down` to remove the containers and keep
the volumes. For Git-backed inventory and deployments, use the [managed repository setup](#managed-nixos-repository).
The [Upgrade](docs/upgrade.md) and [Download new ISO](docs/installer-iso.md) actions also require a managed repository.

## Managed NixOS repository

Use this setup to manage your NixOS fleet from Git and deploy machines. You'll need Docker Engine and Compose v2
on Linux and a Git repository with a reachable `main` branch. For deployment, the repository needs a root flake
exposing `nixosConfigurations.<machine>` with working hardware, disk, boot, and SSH configuration for each target.

### 1. Prepare your NixOS repository

Use this layout in the repository Nixson will manage.

```text
flake.nix
hosts/hardware/
inventory/
  machines/demo.json
  templates/base.json
  pubkeys.json
  deployment.json
modules/
  inventory.nix
```

Copy the [sample inventory](nix/inventory) and module bundle from the Nixson source checkout. The sample
contains a `demo` machine, a `base` template, an unassigned example SSH public key, and a deployment entry
pointing to the reserved hostname `demo.example.invalid`. The module bundle includes optional JSON form definitions
and supporting scripts. Review any overwrite prompts if your repository already contains inventory or modules.

```bash
NIX_CONFIG_REPO=/path/to/your/nixos-config
mkdir -p "$NIX_CONFIG_REPO/inventory/machines" "$NIX_CONFIG_REPO/inventory/templates" "$NIX_CONFIG_REPO/modules"
cp -i nix/inventory/machines/demo.json "$NIX_CONFIG_REPO/inventory/machines/"
cp -i nix/inventory/templates/base.json "$NIX_CONFIG_REPO/inventory/templates/"
cp -i nix/inventory/{pubkeys,deployment}.json "$NIX_CONFIG_REPO/inventory/"
cp -Ri nix/modules/. "$NIX_CONFIG_REPO/modules/"
```

Review the sample settings, add your own SSH public key, and replace the example deployment target before deploying.
See [Templates](docs/templates.md), [Machines](docs/machines.md), and [Module configuration schemas](docs/schemas.md)
for the file formats. To disable the default nightly flake update during your first run, add
`inventory/auto-update.json` with `{"enabled": false}`.

The bundle includes [disk layouts](nix/modules/disk-setup), [hypervisor modules](nix/modules/hypervisor), and
[network modules](nix/modules/net). Select a disk layout in inventory using its relative module ID, such as
`disk-setup/lvm`, or import the layout in your host configuration. Disko layouts also need the Disko NixOS module.
The bundled [example flake](nix/flake.nix) illustrates per-machine outputs and needs your own host imports and
hardware files.

For a host named `demo`, add `./modules/inventory.nix` to that host's `nixosSystem.modules` list in the root flake
and set `specialArgs.machineName = "demo";`. Publish the inventory, modules, and flake changes to your configuration
repository's `main` branch so Nixson can clone them.

### 2. Configure access

Run these commands from the Nixson source checkout. Use an existing `.env` or key pair if you already created one.

```bash
cp -i .env.sample .env
mkdir -p -m 700 .secrets
ssh-keygen -t ed25519 -a 100 -f .secrets/id_ed25519 -C nixson
```

In `.env`, set `NIX_REPOSITORY` to your configuration repository's SSH URL and
`NIX_REPOSITORY_KEY=/run/nixson-ssh/id_ed25519`. Authorize the public key for unattended Git access and grant
write access if you want Nixson to push changes. For deployments, set `NIX_DEPLOYMENT_KEY` to the corresponding
key under `/run/nixson-ssh/` and authorize its public key on the targets. Compose mounts the local `.secrets/`
directory read-only at that path. At startup, the backend entrypoint copies the configured keys from
the mount into a private temporary filesystem with mode `0600` for OpenSSH.

Before starting Compose, make sure container root can traverse the mounted directory and read the private keys.
On a Linux host with POSIX ACL support and rootful Docker without user namespace remapping, grant host UID 0
that access while keeping your existing ownership:

```bash
setfacl -m u:0:--x .secrets
setfacl -m u:0:r-- .secrets/id_ed25519
```

For rootless Docker or user namespace remapping, use the host UID that maps to container root if it needs
additional access. Grant the same read access to a separate deployment key. After replacing a key, ensure the
replacement is readable by container root and restart the backend to load it.
Set `GIT_USERNAME` and `GIT_USERMAIL` for commits made by Nixson.

### 3. Start Nixson

```bash
docker compose up -d --build
```

Open [http://localhost:5173](http://localhost:5173). If Nixson prompts you to approve the Git server's SSH host key,
verify the fingerprint before accepting it. Once the checkout is ready, open a machine and try editing its inventory.

**Apply** pushes directly to `main`, completed deployments can commit and push local changes, and **Anywhere** can
erase target disks. Review the inventory changes, target, and disk configuration before deploying.

### Remote access and backups

The root Compose file binds both ports to loopback. For shared access, serve the frontend through an HTTPS reverse
proxy, preserve the original host, and restrict access to trusted administrators. To enable OpenID Connect, set
`VITE_OIDC_AUTHORITY` and `VITE_OIDC_CLIENT_ID` in `.env`, register the frontend URL as a redirect URI with the
provider, and add the public hostname to `VITE_ALLOWED_HOSTS`. All admitted users share the same checkout and
administrator access. See [Connect Nixson to Keycloak](docs/keycloak-connect.md) for the Keycloak client setup.

Existing Nginx proxy deployments can select [`docker/compose.proxy.yaml`](docker/compose.proxy.yaml) explicitly
with `docker compose --env-file docker/.env -f docker/compose.proxy.yaml up -d`. Use the deployment's existing env
file, project name, and key paths to retain its volumes.

Stop Nixson before backing up the Compose `inventory`, `repository`, `ssh-storage`, and `wireguard-storage`
volumes and the local environment and SSH key files. Save the vault password separately. Restore the matching
checkout, volumes, and configuration together. See [vault backup and recovery](docs/vault.md#backup-and-recovery).

## Standalone module testing

Use standalone mode to try new NixOS modules and their [JSON forms](docs/schemas.md) locally. The editor uses the
bundled modules and stores changes in a local Compose volume. Git and deployment operations require a managed repository.

From the Nixson source checkout on Linux with Docker Engine and Compose v2, leave `NIX_REPOSITORY` empty and run:

```bash
mkdir -p -m 700 .secrets
docker compose up -d --build
```

Open [http://localhost:5173](http://localhost:5173). A new `inventory` volume starts with the
[sample inventory](nix/inventory). Open the `demo` machine to see settings inherited from `base`. You can reuse or
remove the sample entries. To try a module change, edit the files under `nix/modules/` and rebuild with the same
Compose command.

Copy [`.env.sample`](.env.sample) to `.env` to change the ports. Use `docker compose logs -f` to follow startup
logs and `docker compose down` to stop the services and keep their volumes.

## Development

Install Node.js 26.15.0 and pnpm, then run `pnpm install --frozen-lockfile`. With `just` installed, run `just` to list
recipes. The `dev` module contains dependency management and development servers, and the `docker` module
contains Compose, SSH key, and image publishing commands.

```bash
just dev debug
# Or start either server separately.
just dev debug-backend
just dev debug-frontend
```

Use these recipes with a standalone configuration. The frontend proxies `/api` to the local backend on port
8787, and the backend reads and writes local data in `nix/inventory/`, where the sample entries are already available.
NixOS deployment operations need the Nix and SSH tooling included in the backend image.

Run `npm test` for the local test suites, `npm run lint` for syntax and type checks, and `npm run format:check` to
check formatting. The quality scripts use the locked workspace dependencies and require ShellCheck 0.10.0,
`nix-instantiate` 2.35.2, shfmt 3.12.0, and nixfmt 1.0.0.

## Contributing

Try Nixson with a test inventory and tell us where the workflow falls short. For changes, keep the diff focused,
use sanitized examples, and describe what you verified. See the [repository conventions](AGENTS.md).

Report vulnerabilities privately through [GitHub Security](https://github.com/trexpert/nixson/security).
If private reporting is unavailable, use a trusted private maintainer channel. Keep credentials, private
infrastructure details, and vulnerability details out of public issues.

## Publishing container images

Sign in to your registry, set `REGISTRY_URL` to your registry and namespace in `.env`, and run
`just docker build-push <tag>`. This publishes both `nixson` and `nixson-ui` with that tag and updates `latest`.
To run published images, set the same prefix and `NIXSON_VERSION` in the deployment's `.env`, create
`.secrets/` as in the setup steps, and run `docker compose pull` followed by `docker compose up -d --no-build`.

## License

See the [MIT license](LICENSE).

## ☕ Support My Work

If you find this project useful and would like to show your
appreciation, feel free to [buy me a coffee](https://buymeacoffee.com/trexpert).

All contributions are entirely voluntary. This project remains
free and open source, with no additional benefits or obligations
attached to your support.
