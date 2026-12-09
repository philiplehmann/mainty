{{- define "mainty.name" -}}
{{- printf "%s-mainty" .Release.Name | trunc 63 | trimSuffix "-" -}}
{{- end -}}
{{- define "mainty.selectorLabels" -}}
app.kubernetes.io/name: mainty
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end -}}
{{- define "mainty.image" -}}
{{ printf "%s:%s" .Values.image.repository (.Values.image.tag | default .Chart.AppVersion) }}
{{- end -}}
