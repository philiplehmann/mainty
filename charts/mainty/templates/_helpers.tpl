{{- define "mainty.name" -}}
{{- printf "%s-mainty" .Release.Name | trunc 63 | trimSuffix "-" -}}
{{- end -}}
{{- define "mainty.selectorLabels" -}}
app.kubernetes.io/name: mainty
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end -}}
{{/*
The application image. The chart's appVersion is pinned to the digest CI
recorded in the mainty/image-digest annotation; image.digest pins any tag and
overrides that annotation.
*/}}
{{- define "mainty.image" -}}
{{- $tag := .Values.image.tag | default .Chart.AppVersion -}}
{{- $digest := .Values.image.digest -}}
{{- if and (not $digest) (eq $tag .Chart.AppVersion) -}}
{{- $digest = index (.Chart.Annotations | default dict) "mainty/image-digest" | default "" -}}
{{- end -}}
{{- printf "%s:%s" .Values.image.repository $tag -}}
{{- with $digest }}@{{ . }}{{ end -}}
{{- end -}}
{{/*
Secret-backed environment variables, grouped by topic. Each topic reads its
variables from secrets.<topic>.name (falling back to existingSecret), and each
variable from secrets.<topic>.keys.<VAR> (falling back to the variable's name).
*/}}
{{- define "mainty.secretTopics" -}}
database: [DATABASE_URL]
auth: [BETTER_AUTH_SECRET]
integration: [INTEGRATION_SECRET]
oidc: [OIDC_CLIENT_SECRET]
google: [GOOGLE_CLIENT_SECRET]
microsoft: [MICROSOFT_CLIENT_SECRET]
github: [GITHUB_CLIENT_SECRET]
smtp: [SMTP_URL]
s3: [S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY]
{{- end -}}
{{- define "mainty.requiredSecretTopics" -}}
[database, auth, integration]
{{- end -}}
{{/*
Env entries for one topic. Takes a dict with root (the chart context) and
topic. Required topics fail the render without a Secret. Optional topics are
skipped without one, and tolerate a missing key only when they read the
variable's own name from the shared existingSecret; a Secret named for the
topic, or a key remapped under keys, must exist.
*/}}
{{- define "mainty.topicEnv" -}}
{{- $vars := index (include "mainty.secretTopics" . | fromYaml) .topic -}}
{{- $required := has .topic (include "mainty.requiredSecretTopics" . | fromYamlArray) -}}
{{- $cfg := index (.root.Values.secrets | default dict) .topic | default dict -}}
{{- $keys := $cfg.keys | default dict -}}
{{- $name := $cfg.name | default .root.Values.existingSecret -}}
{{- if $required -}}
{{- $name = required (printf "secrets.%s.name or existingSecret is required" .topic) $name -}}
{{- end -}}
{{- if $name -}}
{{- range $var := $vars }}
{{- $key := index $keys $var | default $var }}
- name: {{ $var }}
  valueFrom:
    secretKeyRef:
      name: {{ $name | quote }}
      key: {{ $key | quote }}
      {{- if and (not $required) (not $cfg.name) (eq $key $var) }}
      optional: true
      {{- end }}
{{- end }}
{{- end -}}
{{- end -}}
{{- define "mainty.secretEnv" -}}
{{- $root := . -}}
{{- range $topic := include "mainty.secretTopics" . | fromYaml | keys | sortAlpha }}
{{- include "mainty.topicEnv" (dict "root" $root "topic" $topic) }}
{{- end }}
{{- end -}}
