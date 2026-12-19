# Contributing to Nixson

Contributions, bug reports and feature requests are welcome. Nixson is an
experimental, actively developed project for managing NixOS inventory and
deploying systems.

## Issues and Feature Requests

Use [GitHub Issues](https://github.com/trexpert/nixson/issues) for bug reports
and feature requests. Before opening an issue, check whether it already exists.

For bug reports, include the affected version, relevant deployment details,
steps to reproduce the issue, expected behavior and actual behavior. Use
sanitized logs and sample inventory data.

For security vulnerabilities, follow the [Security Policy](SECURITY.md) instead
of opening a public issue.

## Development

1. Fork the [GitHub repository](https://github.com/trexpert/nixson).
2. Create a branch from the public `main` branch.
3. Follow the development instructions in the [README](README.md).
4. Keep changes focused and include tests when appropriate.
5. Open a pull request describing the change, its motivation and how it was
   verified.

For substantial changes, consider opening an issue first to discuss the
approach.

Before submitting a pull request, run the relevant repository checks:

```bash
npm test
npm run lint
npm run format:check
```

Use the toolchain and dependency installation instructions in the README.
If any checks cannot be run, explain why in your pull request.

AI-assisted contributions are welcome, provided you have reviewed and
understood the changes and can explain and verify them.

Never commit real credentials, private keys, vault passwords, confidential
inventory or environment-specific secrets.

## Pull Requests and the Release Workflow

Nixson is developed in a private Forgejo repository. GitHub is the public
source repository and primary collaboration platform. Codeberg serves as a
mirror.

Pull requests are reviewed on GitHub, but accepted changes are integrated into
the development repository rather than merged directly on GitHub. Public
releases contain snapshots of the approved source tree and have an independent
Git history.

As a result, accepted pull requests may appear as **Closed** rather than
**Merged** on GitHub. This does not indicate that a contribution was rejected.
The maintainer will link accepted contributions to the corresponding public
release when it is available.

Contributors will be credited in release notes or public commit attribution,
such as `Co-authored-by` trailers, where appropriate.

## License

By submitting a contribution, you agree that it may be distributed under
the project's [MIT License](LICENSE).