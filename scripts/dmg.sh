#!/bin/sh
# Builds the .dmg installer (Bruma + Applications shortcut) without scripting Finder.
# If a "Developer ID Application" certificate is in the Keychain, signs with it and,
# if the "bruma-notary" profile also exists (xcrun notarytool store-credentials),
# sends it to Apple for notarization and staples the ticket.
# Without a certificate it uses ad-hoc signing: macOS will show a warning when opening it.
set -e
APP="src-tauri/target/universal-apple-darwin/release/bundle/macos/Bruma.app"
VERSION=$(node -p "require('./src-tauri/tauri.conf.json').version")
OUT="release/Bruma-$VERSION.dmg"
PROFILE="${BRUMA_NOTARY_PROFILE:-bruma-notary}"
IDENTITY=$(security find-identity -v -p codesigning | sed -n 's/.*"\(Developer ID Application: [^"]*\)".*/\1/p' | head -1)

STAGE=$(mktemp -d)
cp -R "$APP" "$STAGE/"
if [ -n "$IDENTITY" ]; then
  echo "Signing with: $IDENTITY"
  codesign --force --options runtime --timestamp --sign "$IDENTITY" "$STAGE/Bruma.app"
else
  echo "No Developer ID certificate: ad-hoc signing."
  codesign --force --deep --sign - "$STAGE/Bruma.app"
fi
codesign --verify --deep --strict "$STAGE/Bruma.app"
ln -s /Applications "$STAGE/Applications"
mkdir -p release
rm -f "$OUT"
hdiutil create -volname "Bruma" -srcfolder "$STAGE" -fs HFS+ -format UDZO -imagekey zlib-level=9 "$OUT" >/dev/null
rm -rf "$STAGE"

if [ -n "$IDENTITY" ]; then
  codesign --force --timestamp --sign "$IDENTITY" "$OUT"
  if xcrun notarytool history --keychain-profile "$PROFILE" >/dev/null 2>&1; then
    echo "Sending to Apple for notarization (usually takes a few minutes)…"
    xcrun notarytool submit "$OUT" --keychain-profile "$PROFILE" --wait
    xcrun stapler staple "$OUT"
    spctl --assess --type open --context context:primary-signature -v "$OUT"
  else
    echo "Signed but not notarized: missing profile \"${PROFILE}\" (xcrun notarytool store-credentials)."
  fi
fi
echo "$OUT"
