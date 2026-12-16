#!/usr/bin/env bash
# Sets up Android release signing for `npm run package:android`.
#
#   scripts/setupAndroidSigning.sh keep-current   Keep signing with the key existing installs already trust
#                                                  (your local debug key). Installed apps keep auto-updating.
#   scripts/setupAndroidSigning.sh new             Create a new dedicated release key. Anyone who installed an
#                                                  earlier APK must uninstall it once, because Android refuses
#                                                  updates signed with a different key.
#
# Either way the key is stored outside the repository, in ~/.local/share/lichess-client-signing/.
# BACK THAT FOLDER UP. If the key is lost, no future update can be installed over existing installs.
set -euo pipefail
umask 077

mode="${1:-}"
repo_root="$(cd "$(dirname "$0")/.." && pwd)"
key_dir="$HOME/.local/share/lichess-client-signing"
props="$repo_root/apps/android-apk/keystore.properties"
keytool_bin="${JAVA_HOME:-$HOME/.local/share/android-tools/jdk17}/bin/keytool"
[ -x "$keytool_bin" ] || keytool_bin="keytool"

if [ -f "$props" ]; then
  echo "keystore.properties already exists at $props. Remove it first if you really want to change keys." >&2
  exit 1
fi

mkdir -p "$key_dir"
chmod 700 "$key_dir"

case "$mode" in
  keep-current)
    src="$HOME/.android/debug.keystore"
    [ -f "$src" ] || { echo "No $src found; use 'new' instead." >&2; exit 1; }
    cp "$src" "$key_dir/release.keystore"
    chmod 600 "$key_dir/release.keystore"
    cat > "$props" <<EOF
storeFile=$key_dir/release.keystore
storePassword=android
keyAlias=androiddebugkey
keyPassword=android
EOF
    echo "Release builds now use your current key (copied to $key_dir/release.keystore)."
    echo "Existing installs keep updating. Note: Google Play does not accept this key; use 'new' if you go to the Play Store."
    ;;
  new)
    read -r -s -p "Choose a keystore password (min 6 chars): " pw; echo
    KEYSTORE_PW="$pw" "$keytool_bin" -genkeypair -v -keystore "$key_dir/release.jks" -alias lichess-client \
      -keyalg RSA -keysize 4096 -validity 10000 -storepass:env KEYSTORE_PW -keypass:env KEYSTORE_PW \
      -dname "CN=Outpost, O=Outpost"
    chmod 600 "$key_dir/release.jks"
    cat > "$props" <<EOF
storeFile=$key_dir/release.jks
storePassword=$pw
keyAlias=lichess-client
keyPassword=$pw
EOF
    echo "New release key created at $key_dir/release.jks."
    echo "Existing Android users must uninstall once and install the next APK manually."
    ;;
  *)
    sed -n '2,13p' "$0"
    exit 2
    ;;
esac

echo "Wrote $props (git-ignored). Back up $key_dir now."
