# Project instructions

- Keep Java/Maven in `backend/`, Angular/npm in `frontend/`, and container/deployment configuration in `deployment/`.
- Pin tool and dependency versions consistently across Dockerfiles, build manifests, and CI workflows. Run relevant tests and builds before reporting success.
- Keep CI builds separated by component. Publish GHCR images only from main/release workflows; do not deploy automatically to a cluster.
- Do not commit credentials, secrets, generated dependency directories, or build outputs.
