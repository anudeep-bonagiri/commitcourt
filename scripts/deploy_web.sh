#!/bin/sh
# Put web/ and deploy/vercel/ together in a temporary folder, ready for Vercel.
#
#   scripts/deploy_web.sh          build the folder and print where it is
#   scripts/deploy_web.sh --prod   also deploy it to production
#
# The Vercel project needs COURT_ORIGIN and COURT_PROXY_SECRET. Never give it the OpenAI key.
# COURT_VERCEL_PROJECT names the project (default: commit-court).
set -eu

case "${1:-}" in
  "" | --prod) ;;
  *) echo "usage: $0 [--prod]" >&2; exit 2 ;;
esac

root=$(cd "$(dirname "$0")/.." && pwd)
[ -f "$root/web/index.html" ] || { echo "web/index.html is missing." >&2; exit 1; }
out="$(mktemp -d)/${COURT_VERCEL_PROJECT:-commit-court}"
mkdir "$out"
cp -R "$root/web/." "$out/"
cp -R "$root/deploy/vercel/." "$out/"
# Nothing hidden goes public: no .env, no .git, no .DS_Store.
find "$out" -mindepth 1 -name '.*' -prune -exec rm -rf {} +
rm -f "$out/README.md"
echo "Built $out"

if [ "${1:-}" != "--prod" ]; then
  echo "Nothing was deployed. Run again with --prod to deploy."
  exit 0
fi
cd "$out"
vercel link --yes --project "${COURT_VERCEL_PROJECT:-commit-court}"
exec vercel deploy --prod
