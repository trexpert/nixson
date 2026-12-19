# Security Policy

Nixson manages NixOS inventory, deployment credentials and remote systems over
SSH. Security reports are welcome and should be handled privately.

## Supported Versions

Nixson is under active development and is currently experimental. Security
fixes are prioritized for the latest public release. Older releases do not have
a guaranteed backport or maintenance schedule.

## Reporting a Vulnerability

Please report suspected vulnerabilities through
[GitHub Private Vulnerability Reporting](https://github.com/trexpert/nixson/security/advisories/new).

Do not report vulnerabilities in public issues, discussions, pull requests,
or the Codeberg mirror.

Where possible, include:

- The affected Nixson version, commit or container image digest.
- The affected component and deployment configuration.
- A description of the vulnerability, including prerequisites and impact.
- Steps to reproduce the issue in an isolated test environment.
- Relevant, sanitized logs or a minimal proof of concept.

Never include actual credentials, SSH private keys, vault passwords, WireGuard
private keys or confidential infrastructure details in a report. Use dummy
values and sanitized examples.

## Coordinated Disclosure

Please allow the maintainer a reasonable opportunity to investigate and address
the vulnerability before publishing details. Reports will be reviewed on a
best-effort basis; there is no guaranteed response or remediation timeframe.

Responsible testing should be limited to systems you own or have explicit
permission to test.

General bugs and feature requests can be reported through
[GitHub Issues](https://github.com/trexpert/nixson/issues).