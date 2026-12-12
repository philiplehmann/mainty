# Security policy

## Supported versions

Security fixes go into the latest release only. Run the newest published image
(`philiplehmann/mainty:latest` or the highest version tag) and Helm chart.

## Reporting a vulnerability

Please don't open a public issue. Report it privately through GitHub's
[private vulnerability reporting](https://github.com/philiplehmann/mainty/security/advisories/new)
with the affected version, the steps to reproduce it and the impact you expect.

You'll get an answer within a week. Once a fix is released, the advisory is
published with credit to the reporter unless you ask otherwise.

## Verifying images

Published images are signed with cosign and carry SBOM and provenance
attestations; see the [Helm chart README](charts/mainty/README.md) for the
`cosign verify` command.
