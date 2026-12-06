set -e
npx tsc --noEmit -p .
npx vite build --outDir webout
