package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"unsafe"
)

const noWindow = 0x08000000

func hide(c *exec.Cmd) {
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: noWindow}
}
func detach(c *exec.Cmd) {}

func dirs() (cache, data string) {
	b := os.Getenv("LOCALAPPDATA")
	if b == "" {
		b, _ = os.UserCacheDir()
	}
	return filepath.Join(b, "HomeMovieMaker", "cache"), filepath.Join(b, "HomeMovieMaker")
}

func box(msg string, flags uintptr) uintptr {
	m, _ := syscall.UTF16PtrFromString(msg)
	t, _ := syscall.UTF16PtrFromString("Home Movie Maker")
	r, _, _ := syscall.NewLazyDLL("user32.dll").NewProc("MessageBoxW").Call(0, uintptr(unsafe.Pointer(m)), uintptr(unsafe.Pointer(t)), flags)
	return r
}

func fatal(msg string) { box(msg, 0x10); os.Exit(1) }

// missingFFmpeg offers to install FFmpeg with Windows' own package manager, and only does so on a yes.
func missingFFmpeg() {
	wg, err := exec.LookPath("winget")
	if err != nil {
		fatal("Home Movie Maker needs FFmpeg to open and publish videos.\n\nPut ffmpeg.exe and ffprobe.exe in the same folder as this program, then start it again.")
	}
	if box("Home Movie Maker needs FFmpeg, a free video tool, to open and publish videos.\n\nInstall it now with winget (package Gyan.FFmpeg)?", 0x4|0x20) != 6 {
		os.Exit(0)
	}
	c := exec.Command(wg, "install", "--id", "Gyan.FFmpeg", "-e", "--source", "winget")
	c.SysProcAttr = &syscall.SysProcAttr{CreationFlags: 0x10} // show winget's own window
	c.Run()
	if !findTools() {
		fatal("FFmpeg still wasn't found. If it finished installing, start Home Movie Maker again.\n\nOtherwise put ffmpeg.exe and ffprobe.exe in the same folder as this program.")
	}
}

func toolDirs() []string {
	b := os.Getenv("LOCALAPPDATA")
	out := []string{filepath.Join(b, "Microsoft", "WinGet", "Links"), `C:\ffmpeg\bin`}
	m, _ := filepath.Glob(filepath.Join(b, "Microsoft", "WinGet", "Packages", "Gyan.FFmpeg*", "*", "bin"))
	return append(out, m...)
}

func userDirs() [][2]string {
	h, _ := os.UserHomeDir()
	out := [][2]string{{"Home", h}}
	for _, n := range []string{"Videos", "Pictures", "Music", "Downloads", "Desktop"} {
		p := filepath.Join(h, n)
		if o := os.Getenv("OneDrive"); o != "" && (n == "Pictures" || n == "Desktop") {
			if s, err := os.Stat(filepath.Join(o, n)); err == nil && s.IsDir() {
				p = filepath.Join(o, n)
			}
		}
		out = append(out, [2]string{n, p})
	}
	mask, _, _ := syscall.NewLazyDLL("kernel32.dll").NewProc("GetLogicalDrives").Call()
	for i := 0; i < 26; i++ {
		if mask&(1<<uint(i)) != 0 {
			d := string(rune('A'+i)) + `:\`
			if i < 2 { // skip floppy letters, which can hang
				continue
			}
			out = append(out, [2]string{"Drive " + d[:2], d})
		}
	}
	return out
}

func browsers() [][]string {
	var out [][]string
	_, data := dirs()
	for _, r := range []string{`Google\Chrome\Application\chrome.exe`, `Microsoft\Edge\Application\msedge.exe`, `BraveSoftware\Brave-Browser\Application\brave.exe`, `Chromium\Application\chrome.exe`} {
		for _, b := range []string{"ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"} {
			p := filepath.Join(os.Getenv(b), r)
			if _, err := os.Stat(p); err == nil && os.Getenv(b) != "" {
				out = append(out, []string{p, "--user-data-dir=" + filepath.Join(data, "window"), "--disable-background-mode"})
			}
		}
	}
	return out
}

func openURL(u string) { exec.Command("rundll32", "url.dll,FileProtocolHandler", u).Start() }

func reveal(file string, play bool) {
	file = filepath.FromSlash(file)
	if play {
		openURL(file)
		return
	}
	c := exec.Command("explorer.exe")
	c.SysProcAttr = &syscall.SysProcAttr{CmdLine: `explorer.exe /select,"` + file + `"`}
	c.Start()
}
