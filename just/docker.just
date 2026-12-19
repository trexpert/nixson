set working-directory := ".."
set positional-arguments

# Start the Compose services
up *params:
    mkdir -p -m 700 .secrets
    docker compose up -d "$@"

# Follow the Compose logs
logs *params:
    docker compose logs -f "$@"

# Stop the services and keep their volumes
down *params:
    docker compose down "$@"

# Stop the services and delete their volumes
destroy *params:
    docker compose down --volumes "$@"

# Build both images for a release tag
build tag:
    NIXSON_VERSION="$1" docker compose build

# Publish the release tag and update latest for both images
push tag:
    #!/usr/bin/env bash
    set -euo pipefail
    prefix="${REGISTRY_URL:?Set REGISTRY_URL}${REGISTRY_OWNER:+/$REGISTRY_OWNER}"
    for image in nixson nixson-ui; do
        docker tag "$prefix/$image:$1" "$prefix/$image:latest"
        docker push "$prefix/$image:$1"
        docker push "$prefix/$image:latest"
    done

# Build and publish both images
build-push tag: (build tag) (push tag)
