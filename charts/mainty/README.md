# Mainty Helm chart

CI publishes this chart to `oci://ghcr.io/philiplehmann/charts/mainty` after
every image push to main. Each publish gets its own chart version, Chart.yaml's
major.minor with the CI run number as patch (for example 0.1.142), and its
appVersion is that run's image tag (for example 0.1.0-142), pinned to the
digest the run pushed, so a plain `helm upgrade` rolls out exactly the newest
image. Bump Chart.yaml's major or minor version for breaking chart changes.

Provide an external PostgreSQL database, an identity provider (OIDC or
SAML) or another sign-in method, and an S3 bucket. Create a Kubernetes Secret
(or one per topic, see below) in the release namespace with DATABASE_URL, BETTER_AUTH_SECRET and
INTEGRATION_SECRET (each at least 32 random characters; to keep integrations
connected before INTEGRATION_SECRET existed, set it to the current
BETTER_AUTH_SECRET), the sign-in methods' secrets (OIDC_CLIENT_SECRET,
GOOGLE_CLIENT_SECRET, SMTP_URL, ...), S3_ACCESS_KEY_ID, and
S3_SECRET_ACCESS_KEY. See "Sign-in methods" in the repository README for
every method's variables. OIDC needs OIDC_ISSUER, OIDC_CLIENT_ID and
OIDC_CLIENT_SECRET; OIDC_DOMAIN is optional.

The chart passes each secret variable to the server by name, grouped by topic
under `secrets`:

| Topic | Variables | Required |
| --- | --- | --- |
| `database` | DATABASE_URL | yes |
| `auth` | BETTER_AUTH_SECRET | yes |
| `integration` | INTEGRATION_SECRET | yes |
| `oidc` | OIDC_CLIENT_SECRET | no |
| `google` | GOOGLE_CLIENT_SECRET | no |
| `microsoft` | MICROSOFT_CLIENT_SECRET | no |
| `github` | GITHUB_CLIENT_SECRET | no |
| `smtp` | SMTP_URL | no |
| `s3` | S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY | no |

By default every topic reads from the one Secret in `existingSecret`, with keys
named after the variables. Set `secrets.<topic>.name` to read a topic from its
own Secret, and `secrets.<topic>.keys.<VARIABLE>` to read a variable from a
differently named key. `existingSecret` can be left empty when the database,
auth and integration topics each name a Secret. An optional topic is skipped
when its variable's key is missing from `existingSecret`, but a Secret named
for the topic, or a key remapped under `keys`, must exist, so a typo fails the
Pod instead of silently turning the feature off. Every key of `existingSecret`
is also loaded as an environment variable, as before.

```yaml
existingSecret: mainty
secrets:
  database:
    name: mainty-postgres # e.g. the Secret your PostgreSQL operator creates
    keys:
      DATABASE_URL: uri
  s3:
    name: mainty-s3
    keys:
      S3_ACCESS_KEY_ID: access-key
      S3_SECRET_ACCESS_KEY: secret-key
```

Example values (replace the endpoints for your installation):

```yaml
existingSecret: mainty
env:
  BETTER_AUTH_URL: https://mainty.example.com
  OIDC_PROVIDER_ID: maintenance-oidc
  OIDC_ISSUER: https://auth.example.com/realms/maintenance
  # Optional: limit sign-in to this email domain and make its addresses use
  # OIDC. Leave it out to let the identity provider decide who may sign in.
  OIDC_DOMAIN: example.com
  OIDC_CLIENT_ID: maintenance-planner
  S3_ENDPOINT: https://s3.example.com
  S3_REGION: us-east-1
  S3_BUCKET: receipts
```

`values.schema.json` checks the values on every `helm install`, `upgrade`,
`template` and `lint`, before anything is applied: `env.BETTER_AUTH_URL` (the
app's origin, without a path) and a Secret for the required topics (through
`existingSecret` or `secrets.<topic>.name`) are required, unknown keys and
topics are refused, and secrets (DATABASE_URL, BETTER_AUTH_SECRET,
INTEGRATION_SECRET, the client secrets, SMTP_URL, the S3 keys) can't be put in
`env`; they belong in the Secret. Check a values file without touching the
cluster:

```sh
helm template mainty oci://ghcr.io/philiplehmann/charts/mainty -f values.yaml > /dev/null
```

```sh
helm upgrade --install mainty oci://ghcr.io/philiplehmann/charts/mainty -f values.yaml
```

Route your ingress or gateway to the release's ClusterIP Service on port 80.
The startup and liveness probes call `/health`, which only checks that the
process is up. The readiness probe calls `/ready`, which also checks PostgreSQL:
while the database is unreachable the Pod leaves the Service without being
restarted.
Set image.tag to select a published application image; the default is appVersion,
pinned to its digest. Set image.digest (sha256:...) to pin a custom tag.

On shutdown the app reports not-ready, waits five seconds for the Service to
drop the Pod, then lets open requests finish; `terminationGracePeriodSeconds`
(default 30) leaves room for both. Set `metrics.enabled: true` to serve
Prometheus metrics on `metrics.port` (default 9100). The port isn't part of the
Service; the Pod gets `prometheus.io/*` annotations for scraping.

Published images are signed with cosign (keyless, from the CI workflow) and
carry SBOM and provenance attestations. Verify an image before deploying:

```sh
cosign verify philiplehmann/mainty:<tag> \
  --certificate-identity-regexp '^https://github.com/philiplehmann/mainty/' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

Each Pod runs the bundled migration command in an init container using the
same image as the server. Failed migrations prevent the server from starting;
Kubernetes retries the init container. The migration runner serializes concurrent
replicas using a PostgreSQL advisory lock. Schema changes must remain compatible
with old replicas during rolling upgrades. Database and object storage lifecycle
are managed outside this chart.

## Upgrading to app version 0.1.0 (chart 0.1.3)

The server no longer starts without INTEGRATION_SECRET. Add it to the Secret
before upgrading. To keep existing GitHub and Jira connections, set it to the
value of BETTER_AUTH_SECRET; any other value means reconnecting each
integration and entering its new webhook secret in GitHub or Jira.

```sh
kubectl patch secret mainty --type merge -p \
  "{\"stringData\":{\"INTEGRATION_SECRET\":\"$(kubectl get secret mainty -o jsonpath='{.data.BETTER_AUTH_SECRET}' | base64 -d)\"}}"
```

The first 0.1.0 Pod encrypts the stored webhook secrets, which 0.0.x Pods can't
read: webhook deliveries that reach an old Pod during a rolling upgrade are
refused. Scale to zero before upgrading to avoid that, then upgrade:

```sh
kubectl scale deployment mainty-mainty --replicas=0
helm upgrade --install mainty oci://ghcr.io/philiplehmann/charts/mainty -f values.yaml
```
