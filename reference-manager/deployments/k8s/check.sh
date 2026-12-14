#!/bin/bash
# acceptance check of the module in minikube (documents/165.deployment-diagram.md, section 6), run by `task k8s:check`:
# the rollout, the routing, the refusals, the HR cycle with the Keycloak account, the data after the loss of the
# database pod and the network policy. It hires one employee per run and leaves the record dismissed.
set -euo pipefail

context=${K8S_CONTEXT:-reference-manager}
panel=http://reference.localhost:8480
keycloak=http://keycloak.localhost:8480
module=arch-reference-manager

work=$(mktemp -d)
forward=
trap 'rm -rf "$work"; [ -z "$forward" ] || kill "$forward" 2>/dev/null || true' EXIT

kube() { kubectl --context "$context" "$@"; }
pass() { printf 'ok    %s\n' "$1"; }
fail() { printf 'FAIL  %s\n' "$1" >&2; exit 1; }

# equal <what> <expected> <actual>
equal() { if [ "$2" = "$3" ]; then pass "$1"; else fail "$1: expected '$2', got '$3'"; fi; }

# request <method> <path> [token file] [body]: prints the status, the body goes to $work/body
request() {
    local args=(-s -o "$work/body" -w '%{http_code}' -X "$1")
    if [ -n "${3:-}" ]; then args+=(-H "@$work/$3"); fi
    if [ -n "${4:-}" ]; then args+=(-H 'Content-Type: application/json' -d "$4"); fi
    curl "${args[@]}" "$panel$2"
}

# login <user> <password> <token file>: prints the error of Keycloak, nothing when the token is received
login() {
    curl -s "$keycloak/realms/arch-info-system/protocol/openid-connect/token" \
        -d grant_type=password -d client_id=reference-manager-ui --data-urlencode "username=$1" --data-urlencode "password=$2" >"$work/token"
    jq -r '"Authorization: Bearer " + (.access_token // "")' "$work/token" >"$work/$3"
    jq -r '.error_description // ""' "$work/token"
}

# probe <url>: requests the URL from the pod of the service, the image has no shell
probe() { kube -n "$module" exec deployment/reference-manager -- /app/healthcheck -url "$1" >/dev/null 2>&1; }

echo "== rollout"
kube -n arch-infra rollout status deployment/keycloak deployment/otel-collector --timeout=300s >/dev/null
kube -n "$module" wait --for=condition=complete job/reference-manager-migrations --timeout=180s >/dev/null
kube -n "$module" rollout status deployment/reference-manager deployment/reference-manager-ui --timeout=180s >/dev/null
kube -n "$module" wait --for=condition=complete job/reference-manager-seed --timeout=180s >/dev/null
pass "the jobs have finished, the deployments are ready"
if probe http://127.0.0.1:8080/v1/health/readyz; then pass "readyz answers 200 inside the pod"; else fail "readyz inside the pod"; fi

if ! curl -s -o /dev/null -m 2 "$panel/"; then
    # kubectl itself and not kube(): the function would run in a subshell and outlive the kill of the trap
    kubectl --context "$context" -n ingress-nginx port-forward service/ingress-nginx-controller 8480:80 >/dev/null 2>&1 &
    forward=$!
    curl -s -o /dev/null --retry 20 --retry-delay 1 --retry-all-errors "$panel/"
fi

echo "== routing and refusals"
equal "the root leads to the panel" "302 /admin/" "$(curl -s -o /dev/null -w '%{http_code} %header{location}' "$panel/")"
equal "the panel answers" 200 "$(request GET /admin/)"
equal "readyz is not published" 404 "$(request GET /v1/health/readyz)"
equal "livez is not published" 404 "$(request GET /v1/health/livez)"
equal "a request without a token is refused" 401 "$(request GET /v1/employees/)"

equal "hr-admin logs in" "" "$(login hr-admin hr-admin hr)"
equal "reader logs in" "" "$(login reader reader reader)"
equal "reader reads the employees" 200 "$(request GET '/v1/employees/?pageSize=5' reader)"
equal "reader does not read the salaries" 403 "$(request GET /v1/salaries/ reader)"

echo "== HR cycle"
number=$(date +%s | tail -c 10)
username=acceptance-$number
body=$(jq -nc --arg n "$number" --arg u "$username" --arg d "$(date +%F)" \
    '{personnel_number: $n, family_name: "Acceptance", given_name: "Minikube", email: ($u + "@example.org"), username: $u, hire_date: $d}')
equal "reader cannot hire" 403 "$(request POST /v1/employees/ reader "$body")"
equal "hr-admin hires an employee" 201 "$(request POST /v1/employees/ hr "$body")"
id=$(jq -r .id "$work/body")
password=$(jq -r '.temporary_password // ""' "$work/body")
equal "the Keycloak account is enabled" ENABLED "$(jq -r .account_state "$work/body")"
[ -n "$password" ] || fail "the answer has no temporary password"
equal "the employee has to change the temporary password" "Account is not fully set up" "$(login "$username" "$password" employee)"
equal "the stored record has no password" null "$(request GET "/v1/employees/$id" hr >/dev/null; jq -r .temporary_password "$work/body")"
equal "hr-admin dismisses the employee" 200 "$(request POST "/v1/employees/$id/dismiss" hr "{\"dismissal_date\": \"$(date +%F)\"}")"
equal "the Keycloak account is disabled" DISABLED "$(jq -r .account_state "$work/body")"
equal "the dismissed employee cannot log in" "Account disabled" "$(login "$username" "$password" employee)"

echo "== network policy"
if probe http://keycloak.arch-infra:8080/realms/arch-info-system; then pass "the service reaches Keycloak"; else fail "the service does not reach Keycloak"; fi
if probe http://reference-manager-ui:8080/healthz; then fail "the service reaches an address outside of the policy"; else pass "any other address is blocked"; fi

echo "== data after the loss of the database pod"
kube -n "$module" delete pod reference-manager-database-0 --wait=true >/dev/null
kube -n "$module" rollout status statefulset/reference-manager-database --timeout=180s >/dev/null
status=
for _ in $(seq 30); do
    status=$(request GET "/v1/employees/$id" hr)
    if [ "$status" = 200 ]; then break; fi
    sleep 2
done
equal "the record is still there" "200 DISMISSED" "$status $(jq -r .employment_state "$work/body")"

echo "all checks passed"
