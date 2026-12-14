#!/usr/bin/env bash
set -euo pipefail
usage() {
  echo "usage: audit-images.sh   fixable HIGH and CRITICAL vulnerabilities in the arm64 images that k8s/overlays/prod deploys (trivy)"
}
case "${1:-}" in
  -h | --help) usage; exit 0 ;;
  "") ;;
  *) usage >&2; exit 2 ;;
esac
root=$(git rev-parse --show-toplevel)
trivy=aquasec/trivy:0.77.0@sha256:6c905f47039ccead7e05e9c452b9a880e02d5a410d7eb6b70fa71fd9f7f54a36
images=$(awk '
  $1 == "-" && $2 == "name:" { name = $3 }
  $1 == "newTag:" { gsub(/"/, "", $2); print name ":" $2 }
' "$root/k8s/overlays/prod/kustomization.yaml")
if [[ -z $images ]]; then
  echo "no images found in k8s/overlays/prod/kustomization.yaml" >&2
  exit 2
fi
status=0
for image in $images; do
  echo "=== $image ==="
  docker run --rm -v trivy-cache:/root/.cache "$trivy" image \
    --quiet --skip-version-check --platform linux/arm64 --scanners vuln \
    --severity HIGH,CRITICAL --ignore-unfixed --exit-code 1 \
    "$image" || status=1
done
exit "$status"
