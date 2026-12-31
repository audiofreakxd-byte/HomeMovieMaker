//go:build !windows

package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
)

func hide(c *exec.Cmd)   {}
func detach(c *exec.Cmd) { c.SysProcAttr = &syscall.SysProcAttr{Setsid: true} }

func dirs() (cache, data string) {
	h, _ := os.UserHomeDir()
	c, d := os.Getenv("XDG_CACHE_HOME"), os.Getenv("XDG_DATA_HOME")
	if c == "" {
		c = filepath.Join(h, ".cache")
	}
	if d == "" {
		d = filepath.Join(h, ".local", "share")
	}
	return filepath.Join(c, "homereel"), filepath.Join(d, "homereel")
}

func fatal(msg string) {
	for _, a := range [][]string{{"zenity", "--error", "--text", msg}, {"kdialog", "--error", msg}, {"notify-send", "Home Movie Maker", msg}} {
		if has(a[0]) {
			exec.Command(a[0], a[1:]...).Run()
			break
		}
	}
	fmt.Fprintln(os.Stderr, msg)
	os.Exit(1)
}

func missingFFmpeg() {
	fatal("Home Movie Maker needs FFmpeg. Install the 'ffmpeg' package, then start it again.")
}

func toolDirs() []string { return nil }

func userDirs() [][2]string {
	h, _ := os.UserHomeDir()
	out := [][2]string{{"Home", h}}
	for _, k := range [][2]string{{"Videos", "VIDEOS"}, {"Pictures", "PICTURES"}, {"Music", "MUSIC"}, {"Downloads", "DOWNLOAD"}, {"Desktop", "DESKTOP"}} {
		p := filepath.Join(h, k[0])
		if o, err := exec.Command("xdg-user-dir", k[1]).Output(); err == nil && strings.TrimSpace(string(o)) != "" {
			p = strings.TrimSpace(string(o))
		}
		out = append(out, [2]string{k[0], p})
	}
	if u := os.Getenv("USER"); u != "" {
		for _, r := range []string{"/media/" + u, "/run/media/" + u} {
			es, _ := os.ReadDir(r)
			for _, e := range es {
				out = append(out, [2]string{e.Name(), filepath.Join(r, e.Name())})
			}
		}
	}
	return out
}

func browsers() [][]string {
	var out [][]string
	h, _ := os.UserHomeDir()
	_, data := dirs()
	for _, b := range []string{"google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "brave-browser", "microsoft-edge", "microsoft-edge-stable", "vivaldi"} {
		p, err := exec.LookPath(b)
		if err != nil {
			continue
		}
		real, _ := filepath.EvalSymlinks(p)
		prof := filepath.Join(data, "window")
		_, snap := os.Stat("/snap/chromium")
		if strings.Contains(real, "/snap") || strings.HasPrefix(p, "/snap/") || (b == "chromium-browser" && snap == nil) {
			prof = filepath.Join(h, "snap/chromium/common/homereel")
		}
		out = append(out, []string{p, "--user-data-dir=" + prof})
	}
	if has("flatpak") {
		for _, a := range []string{"org.chromium.Chromium", "com.google.Chrome", "com.brave.Browser"} {
			if exec.Command("flatpak", "info", a).Run() == nil {
				out = append(out, []string{"flatpak", "run", a, "--user-data-dir=" + h + "/.var/app/" + a + "/data/homereel"})
			}
		}
	}
	return out
}

func openURL(u string) { c := exec.Command("xdg-open", u); detach(c); c.Start() }

func reveal(file string, play bool) {
	if !play {
		file = filepath.Dir(file)
	}
	openURL(file)
}
