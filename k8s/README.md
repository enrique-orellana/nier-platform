# Kubernetes Notes

This folder contains the manifests and helper notes for running OpenShorts with
one environment-selected storage provider. Set `STORAGE_PROVIDER` to exactly
`s3` or `nextcloud`; the application does not choose a provider by default.

## Ingress controller

Install `ingress-nginx` with the bundled values:

```bash
helm repo add ingress-nginx https://kubernetes.github.io/ingress-nginx
helm upgrade --install ingress-nginx ingress-nginx/ingress-nginx \
  -n ingress-nginx --create-namespace \
  -f k8s/ingress-nginx-values.yaml
```

The ingress controller is exposed as a `LoadBalancer`, so the `nip.io`
hostnames should be reachable directly once the controller gets its external
address from the cluster.

## Storage provider

For `STORAGE_PROVIDER=s3`, set both bucket names and the endpoint in the
OpenShorts ConfigMap env file, then store `AWS_ACCESS_KEY_ID` and
`AWS_SECRET_ACCESS_KEY` in the `openshorts-object-storage` Kubernetes Secret.

For `STORAGE_PROVIDER=nextcloud`, set `NEXTCLOUD_WEBDAV_URL`,
`NEXTCLOUD_USERNAME`, `NEXTCLOUD_ROOT_PATH`, `NEXTCLOUD_ARTIFACT_FOLDER`, and
`NEXTCLOUD_SOURCE_FOLDER` in the ConfigMap env file. Store
`NEXTCLOUD_APP_PASSWORD` in the `openshorts-object-storage` Secret. The WebDAV
folders are created as needed; the Nextcloud user must have permission to read,
write, list, and delete objects there. For a private certificate authority,
set `NEXTCLOUD_CA_CERT` to a one-line PEM value with literal `\n` separators.
Leave it unquoted in Kubernetes `--from-env-file` input. If setting it in the
root `.env` file, wrap it in single quotes so shell deploy helpers preserve the
backslashes.

## OpenShorts app bundle

The local bundle includes a PostgreSQL Deployment and a 10Gi persistent volume
claim for durable job state. The deployment helpers create the
`openshorts-postgres` Secret from `OPENSHORTS_POSTGRES_DB`,
`OPENSHORTS_POSTGRES_USER`, and `OPENSHORTS_POSTGRES_PASSWORD`; credentials are
not committed in this repository. The backend receives `DATABASE_URL` from the
same Secret and runs its migrations on startup.

Build the local images from the repo root:

```bash
docker build -t openshorts-backend:local .
docker build -t openshorts-frontend:local -f dashboard/Dockerfile dashboard
docker build -t openshorts-renderer:local -f render-service/Dockerfile .
```

Create the namespace, then load the non-secret runtime settings from the env
example into a ConfigMap.

```bash
cp k8s/openshorts.env.example k8s/openshorts.env
kubectl create namespace openshorts --dry-run=client -o yaml | kubectl apply -f -

kubectl create configmap openshorts-config \
  -n openshorts \
  --from-env-file=k8s/openshorts.env \
  --dry-run=client -o yaml | kubectl apply -f -
```

Create the provider credentials secret with only the values for the selected
provider. For S3:

```bash
kubectl create secret generic openshorts-object-storage \
  -n openshorts \
  --from-literal=AWS_ACCESS_KEY_ID=YOUR_ACCESS_KEY \
  --from-literal=AWS_SECRET_ACCESS_KEY=YOUR_SECRET_KEY \
  --dry-run=client -o yaml | kubectl apply -f -
```

For Nextcloud, use an app password:

```bash
kubectl create secret generic openshorts-object-storage \
  -n openshorts \
  --from-literal=NEXTCLOUD_APP_PASSWORD=YOUR_NEXTCLOUD_APP_PASSWORD \
  --dry-run=client -o yaml | kubectl apply -f -
```

Apply the OpenShorts bundle:

```bash
kubectl apply -f k8s/openshorts.yaml
```

The bundle declares the OpenShorts workdir and PostgreSQL PVs explicitly for
Docker Desktop Kubernetes. They use retained host paths under
`D:\openshorts-docker-data` (mounted in Kubernetes as
`/run/desktop/mnt/host/d/openshorts-docker-data`). Keep that directory in place
when recreating the local cluster; it contains the migrated workdir and
database-backed project data.

Verify PostgreSQL and backend persistence with:

```powershell
kubectl -n openshorts get pod,svc,pvc openshorts-postgres
kubectl -n openshorts logs deployment/openshorts-backend --tail=100
kubectl -n openshorts get secret openshorts-postgres
```

OpenShorts is exposed on one host and uses path routing:

- UI: `http://openshorts.127.0.0.1.nip.io`
- API: `http://openshorts.127.0.0.1.nip.io/api`

OpenShorts has no end-user API authentication. Keep this ingress on a trusted
private network; put an authentication layer in front of it before exposing the
app to untrusted clients.

The backend talks to the configured provider. Generated Nextcloud artifacts are
streamed via `/api/storage/content`, keeping the app password inside the
backend. Source objects are downloaded by backend workers and are not served by
that content route. The renderer reaches the artifact route through
`RENDER_SOURCE_PROXY_STORAGE_BASE_URL`.
For S3, set `AWS_S3_PUBLIC_URL_BASE` and `AWS_S3_PUBLIC_ENDPOINT_URL` to
addresses reachable from the browser.

## One-command local update

This is the default Docker Desktop / local cluster flow. It keeps the `:local`
image tags and uses the checked-in manifest directly. The helper script loads
the root `.env` automatically, so you do not need to export anything. If you
want a different environment flavor, create a matching overlay file such as
`.env.local`, `.env.devel`, or `.env.quality` and pass the profile name.

On Windows, you can double-click [`deploy-local.cmd`](../deploy-local.cmd) for
a one-click deploy that wraps the PowerShell helper.

```powershell
.\scripts\deploy-local.ps1
.\scripts\deploy-local.ps1 -Profile devel
```

```bash
bash ./scripts/deploy-local.sh
bash ./scripts/deploy-local.sh --profile quality
```

That single command:

- builds the backend, frontend, and renderer images with local tags
- applies `k8s/openshorts.yaml`
- refreshes the `openshorts-config` ConfigMap from `k8s/openshorts.env.example`
- restarts the backend, frontend, and renderer deployments
- waits for all rollouts to finish

If you want to change the local host URLs or model defaults, edit `.env` once
and rerun the same command. Profile overlays let you keep alternate settings in
`.env.local`, `.env.devel`, or `.env.quality` without exporting variables.

## One-command remote update

If you are deploying to a remote cluster with a registry, use the remote
helper from the repo root.

It reads the root `.env` by default and also accepts these environment
variables:

- `OPENSHORTS_REGISTRY`
- `OPENSHORTS_TAG`
- `OPENSHORTS_NAMESPACE`
- `OPENSHORTS_KUBE_CONTEXT`
- `OPENSHORTS_CONFIG_ENV_FILE`
- `OPENSHORTS_BACKEND_BASE_URL`
- `OPENSHORTS_FRONTEND_BASE_URL`
- `AWS_S3_PUBLIC_URL_BASE`
- `AWS_S3_PUBLIC_ENDPOINT_URL`

```powershell
$env:OPENSHORTS_REGISTRY = "ghcr.io/your-org"
$env:OPENSHORTS_TAG = "2026-05-03"
$env:OPENSHORTS_BACKEND_BASE_URL = "http://ollama.your-cluster.svc.cluster.local:11434"
$env:OPENSHORTS_FRONTEND_BASE_URL = "http://ollama.your-cluster.svc.cluster.local:11434"
$env:AWS_S3_PUBLIC_URL_BASE = "https://storage.your-domain.example"
$env:AWS_S3_PUBLIC_ENDPOINT_URL = "https://storage.your-domain.example"
.\scripts\deploy-remote.ps1
.\scripts\deploy-remote.ps1 -Profile quality
```

```bash
export OPENSHORTS_REGISTRY="ghcr.io/your-org"
export OPENSHORTS_TAG="2026-05-03"
export OPENSHORTS_BACKEND_BASE_URL="http://ollama.your-cluster.svc.cluster.local:11434"
export OPENSHORTS_FRONTEND_BASE_URL="http://ollama.your-cluster.svc.cluster.local:11434"
export AWS_S3_PUBLIC_URL_BASE="https://storage.your-domain.example"
export AWS_S3_PUBLIC_ENDPOINT_URL="https://storage.your-domain.example"
bash ./scripts/deploy-remote.sh
bash ./scripts/deploy-remote.sh --profile devel
```

The remote helper:

- builds and pushes registry images
- updates `openshorts-config`
- patches the three Kubernetes deployments
- waits for all rollouts to finish

## OpenShorts S3 settings

Use the variables in `openshorts.env.example` for non-secret runtime values and
`openshorts-storage.env.example` for the object-store settings:

- `MAX_CONCURRENT_JOBS` controls backend queue concurrency
- `AWS_S3_ENDPOINT_URL` points to the provider's S3 API
- `AWS_S3_SOURCE_BUCKET` stores uploaded source videos and browsable sources
- `AWS_S3_BUCKET` stores generated media and project artifacts
- `AWS_S3_PUBLIC_URL_BASE` and `AWS_S3_PUBLIC_ENDPOINT_URL` provide browser-accessible media links
- `RENDER_SERVICE_URL` points the backend at the renderer service
