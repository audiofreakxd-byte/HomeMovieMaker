<img src="web/icon.svg" width="96" alt="">

# Home Movie Maker

A simple storyboard video editor for Linux and Windows, in the spirit of the classic home movie programs. Drag in your clips, add transitions, effects, titles and music, and publish a movie. Everything stays on your computer.

![The editor with clips on the storyboard](packaging/screenshot.png)

## Download

- **Windows 10 or later:** [HomeMovieMaker.exe](https://github.com/audiofreakxd-byte/HomeMovieMaker/raw/main/downloads/HomeMovieMaker.exe). Double-click to run. It isn't signed, so Windows may warn about an unknown publisher.
- **Ubuntu, Debian, Mint:** [home-movie-maker_0.4.0_amd64.deb](https://github.com/audiofreakxd-byte/HomeMovieMaker/raw/main/downloads/home-movie-maker_0.4.0_amd64.deb), then `sudo apt install ./home-movie-maker_0.4.0_amd64.deb`

## Features

- Storyboard and timeline, trimming, splitting, cut/copy/paste and undo
- 73 transitions, 49 effects and 16 title animations
- Music, narration, webcam recording, sound fades and audio levels
- Automatic scene splitting, Auto movie styles and snapshots
- Opens most video, picture and audio files, and publishes MP4, WMV or AVI up to 1080p

## What you need

- [FFmpeg](https://ffmpeg.org) (`ffmpeg` and `ffprobe`). On Windows, the program offers to install it.
- Chrome, Chromium, Edge or Brave, which draws the window. Without one, the editor opens in your normal browser.
- 64-bit Linux, or Windows 10 or later. The Windows version is new and hasn't had much testing yet.

## Build it yourself

You need [Go](https://go.dev) 1.21 or later.

```bash
go test .                    # publishes test movies with FFmpeg
go build -o home-movie-maker .
./packaging/linux.sh         # program, .deb and AppImage, in dist/
```

For Windows, from any system:

```bash
GOOS=windows GOARCH=amd64 go build -ldflags "-H windowsgui" -o HomeMovieMaker.exe .
```

The Windows icon is in `rsrc_windows_amd64.syso`. After changing anything in `packaging/windows`, rebuild it there with `llvm-rc /FO app.res app.rc` and `llvm-cvtres /MACHINE:X64 /OUT:../../rsrc_windows_amd64.syso app.res`.

## How it's put together

- `main.go`: importing, files and the local server behind the window
- `export.go`: publishing with FFmpeg
- `os_*.go`: the parts that differ between Linux and Windows
- `web/`: the editor window. `transitions.json` drives both the preview and the published movie.

The server only listens on your own computer and needs a one-time key that changes every start.

Home Movie Maker is an independent project and isn't connected to Microsoft.

## License

See [LICENSE](LICENSE).
