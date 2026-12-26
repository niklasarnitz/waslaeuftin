#!/bin/sh
# Run from the repository root. ZIP integrity alone does not identify APK/IPA files.
set -eu

apk=apps/nextjs/public/waslaeuftin.apk
ipa=apps/nextjs/public/altstore/waslaeuftin.ipa
for archive in "$apk" "$ipa"; do
  if ! test -s "$archive" || ! unzip -tq "$archive" >/dev/null 2>&1; then
    echo "Missing or invalid native download: $archive. Fetch Git LFS objects before building." >&2
    exit 1
  fi
done
unzip -Z1 "$apk" | grep -qx 'AndroidManifest.xml' || {
  echo "APK has no AndroidManifest.xml" >&2
  exit 1
}
unzip -Z1 "$ipa" | grep -Eq '^Payload/[^/]+\.app/Info\.plist$' || {
  echo "IPA has no application Info.plist" >&2
  exit 1
}
