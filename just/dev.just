set working-directory := ".."

# Install locked workspace dependencies
install:
    pnpm install --frozen-lockfile

# Update dependencies within semver ranges
update:
    pnpm --recursive update

# Interactively upgrade dependencies
upgrade:
    pnpm --recursive update --interactive --latest

# Check for outdated dependencies
outdated:
    pnpm --recursive outdated

# Audit dependencies for known vulnerabilities
audit:
    pnpm audit

# Start both development servers on loopback
debug:
    HOST=127.0.0.1 npm run dev --workspace apps/backend & npm run dev --workspace apps/frontend -- --host 127.0.0.1

# Start the API server on loopback
debug-backend:
    HOST=127.0.0.1 npm run dev --workspace apps/backend

# Start Vite on loopback
debug-frontend:
    npm run dev --workspace apps/frontend -- --host 127.0.0.1
