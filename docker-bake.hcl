# Production images for the production smoke test (scripts/smoke-prod.sh,
# `pnpm smoke:prod`, and the `prod-image-smoke` job in
# .github/workflows/docker.yml). One definition so CI and a local run build
# exactly the same 15 images, tagged the way docker-compose.prod.yml pulls
# them. The `services` and `release-apps` targets below are what the `publish-images`
# job in docker.yml pushes (by commit SHA) on main for deploy.yml to reuse; deploy.yml
# builds any image it cannot reuse from the same targets, so it stays self-sufficient.
# Both pick the images to build per run (scripts/image-keys.mjs), by target name:
# service-<name> and release-app-<name>.
#
#   TAG=smoke docker buildx bake -f docker-bake.hcl smoke --load

variable "TAG" {
  default = "smoke"
}

variable "IMAGE_PREFIX" {
  default = "ghcr.io/ideasquared/adopt-dont-shop"
}

# GitHub Actions layer cache, one scope per image. Without a scope every image
# shares the default one and overwrites the others' cache, so unchanged images
# rebuilt from scratch. docker.yml sets GHA_CACHE=read (publish) or
# read-write (smoke); a local run leaves it empty and uses no remote cache.
# The per-image jobs in docker.yml use the same scope names, so they share it.
variable "GHA_CACHE" {
  default = ""
}

function "cache_from" {
  params = [scope]
  result = GHA_CACHE == "" ? [] : ["type=gha,scope=${scope}"]
}

function "cache_to" {
  params = [scope]
  result = GHA_CACHE == "read-write" ? ["type=gha,mode=max,ignore-error=true,scope=${scope}"] : []
}

group "smoke" {
  targets = ["services", "apps"]
}

target "services" {
  name = "service-${svc}"
  matrix = {
    svc = [
      "gateway", "auth", "notifications", "pets", "rescue", "applications",
      "chat", "moderation", "matching", "audit", "cms", "ops",
    ]
  }
  context    = "."
  dockerfile = "Dockerfile.service"
  target     = "production"
  args = {
    SERVICE     = "@adopt-dont-shop/service.${svc}"
    SERVICE_DIR = "services/${svc}"
  }
  tags       = ["${IMAGE_PREFIX}/service-${svc}:${TAG}"]
  cache-from = cache_from("service-${svc}")
  cache-to   = cache_to("service-${svc}")
}

target "apps" {
  name = "app-${app}"
  matrix = {
    app = ["client", "admin", "rescue"]
  }
  context    = "."
  dockerfile = "Dockerfile.app"
  target     = "production"
  args = {
    APP_NAME = app
  }
  # docker-compose.prod.yml pulls the frontends as app-*:<DEPLOY_SHA>-production (the
  # environment suffix keeps staging and production bundles apart), so tag the
  # smoke build that way too. The plain tag is kept for `docker run` convenience.
  tags = [
    "${IMAGE_PREFIX}/app-${app}:${TAG}",
    "${IMAGE_PREFIX}/app-${app}:${TAG}-production",
  ]
  cache-from = cache_from("app-${app}")
  cache-to   = cache_to("app-${app}")
}

# ---------------------------------------------------------------------------
# Release images, pushed once per main commit by docker.yml's `publish-images`
# job and reused by deploy.yml instead of rebuilding.
#
#   TAG=<sha> docker buildx bake -f docker-bake.hcl publish-services --push
# ---------------------------------------------------------------------------

# The 12 backend images bake nothing per environment, so the `services`
# target above (same args and tag scheme as deploy.yml's fallback build,
# service-<name>:<sha>) is the release build as it stands.
group "publish-services" {
  targets = ["services"]
}

# Frontend images bake VITE_* values and the Sentry settings per environment,
# so they are tagged app-*:<sha>-<DEPLOY_ENV>. docker.yml publishes them for
# staging; deploy.yml builds the production ones from the production-vars
# environment. scripts/image-keys.mjs hashes the same args into each
# frontend's content key.
variable "DEPLOY_ENV" {
  default = "staging"
}

variable "VITE_API_BASE_URL" {
  default = ""
}

variable "VITE_WS_BASE_URL" {
  default = ""
}

variable "VITE_SENTRY_DSN" {
  default = ""
}

variable "VITE_STATSIG_CLIENT_KEY" {
  default = ""
}

variable "SENTRY_ORG" {
  default = ""
}

# Where the source maps go (GlitchTip's Cloudflare Access hostname); empty
# means sentry-cli's default. The Access service token is a secret, below.
variable "SENTRY_URL" {
  default = ""
}

variable "SENTRY_PROJECT_CLIENT" {
  default = ""
}

variable "SENTRY_PROJECT_ADMIN" {
  default = ""
}

variable "SENTRY_PROJECT_RESCUE" {
  default = ""
}

group "publish-staging-apps" {
  targets = ["release-apps"]
}

target "release-apps" {
  name = "release-app-${app.name}"
  matrix = {
    app = [
      { name = "client", sentry_project = SENTRY_PROJECT_CLIENT },
      { name = "admin", sentry_project = SENTRY_PROJECT_ADMIN },
      { name = "rescue", sentry_project = SENTRY_PROJECT_RESCUE },
      # The simulator (apps/dev): staging only. scripts/image-keys.mjs asks for
      # release-app-dev only when ENVIRONMENT=staging; it sends no errors to Sentry.
      { name = "dev", sentry_project = "" },
    ]
  }
  context    = "."
  dockerfile = "Dockerfile.app"
  target     = "production"
  args = {
    APP_NAME                = app.name
    VITE_API_BASE_URL       = VITE_API_BASE_URL
    VITE_WS_BASE_URL        = VITE_WS_BASE_URL
    VITE_SENTRY_DSN         = VITE_SENTRY_DSN
    VITE_STATSIG_CLIENT_KEY = VITE_STATSIG_CLIENT_KEY
    SENTRY_ORG              = SENTRY_ORG
    SENTRY_URL              = SENTRY_URL
    SENTRY_PROJECT          = app.sentry_project
    DEPLOY_SHA              = TAG
  }
  secret = [
    "id=sentry_auth,env=SENTRY_AUTH_TOKEN",
    "id=sentry_access_client_id,env=SENTRY_ACCESS_CLIENT_ID",
    "id=sentry_access_client_secret,env=SENTRY_ACCESS_CLIENT_SECRET",
  ]
  tags       = ["${IMAGE_PREFIX}/app-${app.name}:${TAG}-${DEPLOY_ENV}"]
  cache-from = cache_from("app-${app.name}")
  cache-to   = cache_to("app-${app.name}")
}
