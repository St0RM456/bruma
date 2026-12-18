#!/bin/sh
# Builds the Mac App Store package: release/Bruma-<version>-AppStore.pkg
# (no private APIs, sandboxed).
#
# Needs, once:
#   · "Apple Distribution" and "Mac Installer Distribution" certificates in the Keychain;
#   · the Mac App Store provisioning profile at src-tauri/appstore/embedded.provisionprofile.
# Then upload it with the Transporter app (free on the Mac App Store).
set -e
cd "$(dirname "$0")/.."
VERSION=$(node -p "require('./src-tauri/tauri.conf.json').version")
PROFILE_FILE="src-tauri/appstore/embedded.provisionprofile"
ENTITLEMENTS="src-tauri/Entitlements.appstore.plist"
APP="src-tauri/target/universal-apple-darwin/release/bundle/macos/Bruma.app"
OUT="release/Bruma-$VERSION-AppStore.pkg"

ids=$(security find-identity -v)
DIST=$(echo "$ids" | sed -n 's/.*"\(Apple Distribution: [^"]*\)".*/\1/p' | head -1)
[ -n "$DIST" ] || DIST=$(echo "$ids" | sed -n 's/.*"\(3rd Party Mac Developer Application: [^"]*\)".*/\1/p' | head -1)
INSTALLER=$(echo "$ids" | sed -n 's/.*"\(3rd Party Mac Developer Installer: [^"]*\)".*/\1/p' | head -1)
[ -n "$INSTALLER" ] || INSTALLER=$(echo "$ids" | sed -n 's/.*"\(Mac Installer Distribution: [^"]*\)".*/\1/p' | head -1)

missing=""
[ -f "$PROFILE_FILE" ] || missing="$missing\n  · Missing profile: $PROFILE_FILE"
[ -n "$DIST" ] || missing="$missing\n  · Missing Apple Distribution certificate in the Keychain"
[ -n "$INSTALLER" ] || missing="$missing\n  · Missing Mac Installer Distribution certificate in the Keychain"
if [ -n "$missing" ]; then
  printf "Can't build the App Store package yet:$missing\n"
  exit 1
fi

# `tauri build` rewrites Cargo.toml to drop the private API: restore it when done.
cp src-tauri/Cargo.toml src-tauri/Cargo.toml.appstore-bak
trap 'mv src-tauri/Cargo.toml.appstore-bak src-tauri/Cargo.toml' EXIT

npx tauri build --target universal-apple-darwin --bundles app --no-sign \
  --config src-tauri/tauri.appstore.conf.json -- --no-default-features --features appstore

echo "Signing with: $DIST"
codesign --force --timestamp --sign "$DIST" --entitlements "$ENTITLEMENTS" "$APP"
codesign --verify --deep --strict "$APP"
codesign -d --entitlements - "$APP" 2>/dev/null | grep -q app-sandbox || { echo "The app is not sandboxed."; exit 1; }

mkdir -p release
rm -f "$OUT"
productbuild --component "$APP" /Applications --sign "$INSTALLER" "$OUT"
echo ""
echo "Done: $OUT"
echo "Upload it with Transporter (drag the .pkg in and click Deliver)."
