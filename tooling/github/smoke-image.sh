#!/bin/sh
# Verify the finished image without a database, credentials, or outbound network.
set -eu
image=${1:?Usage: smoke-image.sh IMAGE}
name="waslaeuftin-smoke-$$"
cleanup() {
  docker logs "$name" 2>&1 || true
  docker rm -f "$name" >/dev/null 2>&1 || true
}
trap cleanup EXIT INT TERM

docker run -d --name "$name" --network none \
  -e DATABASE_URL=postgresql://test:test@127.0.0.1:1/test \
  -e TMDB_API_KEY=smoke \
  -e S3_ENDPOINT=https://storage.invalid \
  -e S3_ACCESS_KEY_ID=smoke -e S3_SECRET_ACCESS_KEY=smoke \
  -e S3_BUCKET=smoke -e S3_PUBLIC_BASE_URL=https://storage.invalid/smoke \
  -e BACKGROUND_JOBS_ENABLED=true -e MOVIE_UPDATE_CRON=off \
  -e 'WORKER_CRON=0 0 1 1 *' \
  "$image" >/dev/null

docker exec -i "$name" node --input-type=module - \
  "$(wc -c < apps/nextjs/public/waslaeuftin.apk)" \
  "$(wc -c < apps/nextjs/public/altstore/waslaeuftin.ipa)" <<'JS'
import { setTimeout } from 'node:timers/promises';
const paths = ['/waslaeuftin.apk', '/altstore/waslaeuftin.ipa'];
for (let attempt = 0; ; attempt++) {
  try {
    const response = await fetch('http://127.0.0.1:3000' + paths[0], {
      signal: AbortSignal.timeout(1000), method: 'HEAD',
    });
    if (!response.ok) throw new Error(`startup HTTP ${response.status}`);
    break;
  } catch (error) {
    if (attempt >= 59) throw error;
    await setTimeout(1000);
  }
}
for (const [index, path] of paths.entries()) {
  const response = await fetch('http://127.0.0.1:3000' + path, {
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  const bytes = (await response.arrayBuffer()).byteLength;
  if (bytes !== Number(process.argv[index + 2])) {
    throw new Error(`${path}: unexpected download size ${bytes}`);
  }
  console.log(`${path}: ${bytes} bytes served by production image`);
}
JS

# Registration exercises bundled updater/reminder imports, not live deliveries.
docker logs "$name" 2>&1 | grep -F '[reminder-cron] scheduled with'
docker logs "$name" 2>&1 | grep -F '[movie-update-cron] disabled.'
docker image inspect --format='Image size: {{.Size}} bytes' "$image"
