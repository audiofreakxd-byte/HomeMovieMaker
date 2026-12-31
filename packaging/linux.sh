#!/bin/sh
# Builds the Linux program, .deb and AppImage into dist/. Needs Go, dpkg-deb and curl.
set -eu
cd "$(dirname "$0")/.."
V=$(sed -n 's/^const version = "\(.*\)"/\1/p' main.go)
N=home-movie-maker
mkdir -p dist
W=$(mktemp -d)
trap 'rm -rf "$W"' EXIT
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags "-s -w" -o "dist/$N-$V-linux-x86_64" .

D="$W/deb"
mkdir -p "$D/DEBIAN"
install -Dm755 "dist/$N-$V-linux-x86_64" "$D/usr/bin/$N"
install -Dm644 packaging/$N.desktop "$D/usr/share/applications/$N.desktop"
install -Dm644 web/icon.svg "$D/usr/share/icons/hicolor/scalable/apps/$N.svg"
install -Dm644 LICENSE "$D/usr/share/doc/$N/copyright"
cat > "$D/DEBIAN/control" <<CTRL
Package: $N
Version: $V
Section: video
Priority: optional
Architecture: amd64
Depends: ffmpeg
Recommends: chromium | chromium-browser | google-chrome-stable | brave-browser, xdg-user-dirs, xdg-utils
Conflicts: homereel
Replaces: homereel
Maintainer: Home Movie Maker <home-movie-maker@localhost>
Description: Simple storyboard video editor
 Drag clips to a storyboard, add transitions, effects, titles and music,
 and publish a movie.
CTRL
chmod 755 "$D" "$D/DEBIAN"
dpkg-deb --root-owner-group --build "$D" "dist/${N}_${V}_amd64.deb"

[ "${1:-}" = "--no-appimage" ] && exit 0
A="$W/AppDir"
install -Dm755 "dist/$N-$V-linux-x86_64" "$A/usr/bin/$N"
install -Dm644 packaging/$N.desktop "$A/$N.desktop"
install -Dm644 packaging/$N.png "$A/$N.png"
ln -s "usr/bin/$N" "$A/AppRun"
curl -fsSL -o "$W/appimagetool" https://github.com/AppImage/appimagetool/releases/download/continuous/appimagetool-x86_64.AppImage
chmod +x "$W/appimagetool"
ARCH=x86_64 APPIMAGE_EXTRACT_AND_RUN=1 "$W/appimagetool" "$A" "dist/HomeMovieMaker-$V-x86_64.AppImage"
