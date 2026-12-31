// Home Movie Maker: a simple storyboard video editor. Everything stays on this computer.
// This single program serves the editor window to a Chromium-family browser and drives FFmpeg.
package main

import (
	"bytes"
	"crypto/rand"
	"crypto/sha1"
	"crypto/subtle"
	"embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

const version = "0.4.0"
const FPS = 30

//go:embed web
var webFS embed.FS

type M = map[string]any
type Media struct {
	ID       string  `json:"id"`
	Path     string  `json:"path"`
	Name     string  `json:"name"`
	Kind     string  `json:"kind"`
	Duration float64 `json:"duration"`
	Audio    bool    `json:"audio"`
	Ready    bool    `json:"ready"`
	Error    *string `json:"error"`
	play     string
	thumb    string
	hd, busy bool
}
type Trans struct {
	ID string  `json:"id"`
	X  string  `json:"x"`
	F  string  `json:"f"`
	S  float64 `json:"s"`
}

var (
	kinds = func() map[string]string {
		m := map[string]string{}
		for k, v := range map[string]string{"video": "mp4 m4v mov mkv webm avi wmv asf mpg mpeg flv 3gp ts mts m2ts ogv vob dv", "audio": "mp3 wav ogg oga opus flac m4a aac wma", "image": "jpg jpeg png webp bmp gif"} {
			for _, e := range strings.Fields(v) {
				m["."+e] = k
			}
		}
		return m
	}()
	mimes        = map[string]string{".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".bmp": "image/bmp", ".mp4": "video/mp4", ".m4v": "video/mp4", ".mov": "video/mp4", ".webm": "video/webm", ".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg", ".oga": "audio/ogg", ".opus": "audio/ogg", ".flac": "audio/flac", ".m4a": "audio/mp4", ".aac": "audio/aac"}
	mu           sync.Mutex
	media        = map[string]*Media{}
	order        []string
	assets       = map[string]string{}
	token        = randHex(24)
	cache, data  string
	ffmpeg       string
	ffprobe      string
	newFF        bool // FFmpeg 7 and later read options from files differently
	trans        = map[string]Trans{}
	lastPing     atomic.Int64
	job          Job
	errCancelled = errors.New("cancelled")
)

func randHex(n int) string         { b := make([]byte, n); rand.Read(b); return hex.EncodeToString(b) }
func has(n string) bool            { _, e := exec.LookPath(n); return e == nil }
func ext(p string) string          { return strings.ToLower(filepath.Ext(p)) }
func isFile(p string) bool         { s, e := os.Stat(p); return e == nil && s.Mode().IsRegular() }
func isDir(p string) bool          { s, e := os.Stat(p); return e == nil && s.IsDir() }
func g(f float64) string           { return strconv.FormatFloat(f, 'f', -1, 64) }
func sf(f string, a ...any) string { return fmt.Sprintf(f, a...) }
func rnd(f float64) int            { return int(math.RoundToEven(f)) }
func abs(p string) string {
	if h, e := os.UserHomeDir(); e == nil && (p == "~" || strings.HasPrefix(p, "~/")) {
		p = h + p[1:]
	}
	a, _ := filepath.Abs(p)
	return a
}
func inFile(p string) string { // keeps names with odd characters from being read as a protocol
	if runtime.GOOS == "windows" {
		return p
	}
	return "file:" + p
}

func findTools() bool {
	exe, _ := os.Executable()
	d := append([]string{filepath.Dir(exe), filepath.Join(filepath.Dir(exe), "ffmpeg")}, toolDirs()...)
	find := func(n string) string {
		if runtime.GOOS == "windows" {
			for _, x := range d {
				if isFile(filepath.Join(x, n+".exe")) {
					return filepath.Join(x, n+".exe")
				}
			}
		}
		p, _ := exec.LookPath(n)
		return p
	}
	ffmpeg, ffprobe = find("ffmpeg"), find("ffprobe")
	if ffmpeg == "" || ffprobe == "" {
		return false
	}
	o, _ := run(ffmpeg, "-version")
	m := regexp.MustCompile(`version n?(\d+)\.`).FindStringSubmatch(o)
	newFF = true
	if m != nil {
		v, _ := strconv.Atoi(m[1])
		newFF = v >= 7
	}
	return true
}

func run(name string, a ...string) (string, error) {
	c := exec.Command(name, a...)
	hide(c)
	o, e := c.Output()
	return string(o), e
}

// ---------------------------------------------------------------- media
func fail(m Media, s string) Media { m.Error = &s; return m }

func in(s string, l ...string) bool {
	for _, x := range l {
		if x == s {
			return true
		}
	}
	return false
}

func importMedia(p string) Media {
	p = abs(p)
	h := sha1.Sum([]byte(p))
	m := Media{ID: hex.EncodeToString(h[:])[:16], Path: filepath.ToSlash(p), Name: filepath.Base(p), Kind: kinds[ext(p)]}
	st, err := os.Stat(p)
	if err != nil || !st.Mode().IsRegular() {
		return fail(m, "File not found")
	}
	if m.Kind == "" {
		return fail(m, "This type of file isn't supported")
	}
	key := sf("%s-%d", m.ID, st.ModTime().Unix())
	m.thumb, m.play, m.Ready = filepath.Join(cache, key+".jpg"), p, true
	if m.Kind == "image" {
		m.thumb = p
	} else {
		o, _ := run(ffprobe, "-v", "error", "-show_format", "-show_streams", "-of", "json", inFile(p))
		var j struct {
			Streams []struct {
				Type   string         `json:"codec_type"`
				Name   string         `json:"codec_name"`
				Pix    string         `json:"pix_fmt"`
				Space  string         `json:"color_space"`
				Height int            `json:"height"`
				Dur    string         `json:"duration"`
				Disp   map[string]int `json:"disposition"`
			}
			Format struct {
				Duration string
			}
		}
		if json.Unmarshal([]byte(o), &j) != nil || len(j.Streams) == 0 {
			return fail(m, "Couldn't read this file")
		}
		v, a := -1, -1
		for i, s := range j.Streams {
			if s.Type == "video" && s.Disp["attached_pic"] == 0 && v < 0 {
				v = i
			}
			if s.Type == "audio" && a < 0 {
				a = i
			}
		}
		if m.Kind == "video" && v < 0 {
			m.Kind = "audio"
		}
		if m.Kind == "audio" && a < 0 {
			return fail(m, "There's no sound or video in this file")
		}
		d := j.Format.Duration
		for _, i := range []int{v, a} {
			if d == "" && i >= 0 {
				d = j.Streams[i].Dur
			}
		}
		m.Duration, _ = strconv.ParseFloat(d, 64)
		m.Audio = a >= 0
		if m.Duration <= 0 {
			return fail(m, "Couldn't tell how long this file is")
		}
		okA := a < 0 || in(j.Streams[a].Name, "aac", "mp3", "opus", "vorbis", "flac", "pcm_s16le")
		ok := okA && in(ext(p), ".mp3", ".wav", ".ogg", ".oga", ".opus", ".flac", ".m4a", ".aac")
		if m.Kind == "video" {
			s := j.Streams[v]
			m.hd = in(s.Space, "", "unknown", "bt709") && s.Height >= 720
			ok = okA && in(ext(p), ".mp4", ".m4v", ".mov", ".webm") && in(s.Name, "h264", "vp8", "vp9", "av1") && in(s.Pix, "yuv420p", "yuvj420p")
		}
		if !ok {
			e := ".m4a"
			if m.Kind == "video" {
				e = ".mp4"
			}
			m.play = filepath.Join(cache, key+e)
			m.Ready = isFile(m.play)
		}
		if !isFile(m.thumb) {
			if m.Kind == "video" {
				run(ffmpeg, "-v", "error", "-y", "-ss", g(math.Min(1, m.Duration/4)), "-i", inFile(p), "-frames:v", "1", "-vf", "scale=320:180:force_original_aspect_ratio=decrease,pad=320:180:-1:-1", m.thumb)
			} else {
				run(ffmpeg, "-v", "error", "-y", "-i", inFile(p), "-filter_complex", "[0:a]aformat=channel_layouts=mono,showwavespic=s=800x80:colors=0x2d6f8f,format=rgba[w];color=0xd3e9f2:s=800x80[b];[b][w]overlay", "-frames:v", "1", m.thumb)
			}
		}
	}
	mu.Lock()
	defer mu.Unlock()
	if old := media[m.ID]; old != nil {
		if old.busy && old.play == m.play {
			return *old
		}
	} else {
		order = append(order, m.ID)
	}
	n := m
	media[m.ID] = &n
	if !n.Ready {
		n.busy = true
		go makeProxy(&n)
	}
	return n
}

func makeProxy(m *Media) {
	tmp := filepath.Join(filepath.Dir(m.play), "part-"+filepath.Base(m.play))
	a := []string{"-v", "error", "-y", "-i", inFile(filepath.FromSlash(m.Path))}
	if m.Kind == "video" {
		a = append(a, "-map", "0:v:0", "-map", "0:a:0?", "-vf", "scale=-2:'min(540,ih)',format=yuv420p", "-c:v", "libx264", "-preset", "veryfast", "-crf", "24", "-g", "30", "-movflags", "+faststart")
	} else {
		a = append(a, "-vn")
	}
	_, err := run(ffmpeg, append(a, "-c:a", "aac", "-b:a", "160k", "-ac", "2", tmp)...)
	if err == nil {
		err = os.Rename(tmp, m.play)
	}
	mu.Lock()
	defer mu.Unlock()
	if err == nil {
		m.Ready = true
	} else {
		s := "Couldn't convert this file for preview"
		m.Error = &s
	}
	m.busy = false
}

// ---------------------------------------------------------------- places and folders
func places() []M {
	seen, out := map[string]bool{}, []M{}
	for _, d := range userDirs() {
		if isDir(d[1]) && !seen[d[1]] {
			seen[d[1]] = true
			out = append(out, M{"name": d[0], "path": filepath.ToSlash(d[1])})
		}
	}
	return out
}

func listing(p, want string) (M, error) {
	if p == "" {
		p, _ = os.UserHomeDir()
	}
	p = abs(p)
	for !isDir(p) && filepath.Dir(p) != p {
		p = filepath.Dir(p)
	}
	es, err := os.ReadDir(p)
	if err != nil {
		return nil, errors.New("You don't have permission to open that folder")
	}
	dirs, files := []string{}, []M{}
	for _, e := range es {
		n := e.Name()
		if strings.HasPrefix(n, ".") {
			continue
		}
		dir := e.IsDir()
		if e.Type()&(os.ModeSymlink|os.ModeIrregular) != 0 {
			dir = isDir(filepath.Join(p, n))
		}
		k := kinds[ext(n)]
		if dir {
			dirs = append(dirs, n)
		} else if want == "project" && strings.HasSuffix(n, ".homereel") {
			files = append(files, M{"name": n, "kind": "project"})
		} else if want != "project" && k != "" && (want == "media" || want == k) {
			files = append(files, M{"name": n, "kind": k})
		}
	}
	sort.Slice(dirs, func(i, j int) bool { return strings.ToLower(dirs[i]) < strings.ToLower(dirs[j]) })
	sort.Slice(files, func(i, j int) bool {
		return strings.ToLower(files[i]["name"].(string)) < strings.ToLower(files[j]["name"].(string))
	})
	return M{"path": filepath.ToSlash(p), "parent": filepath.ToSlash(filepath.Dir(p)), "dirs": dirs, "files": files, "places": places()}, nil
}

// ---------------------------------------------------------------- web server
type srv struct{ host string }

func send(w http.ResponseWriter, code int, v any) {
	b, ok := v.([]byte)
	if !ok {
		b, _ = json.Marshal(v)
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	w.Write(b)
}

func eq(a, b string) bool { return subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1 }

func (s srv) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	ok := eq(q.Get("t"), token)
	if c, e := r.Cookie("hr"); e == nil && eq(c.Value, token) {
		ok = true
	}
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	if !ok || r.Host != s.host {
		send(w, 403, M{"error": "Not allowed"})
		return
	}
	lastPing.Store(time.Now().Unix())
	var v any
	var err error
	if r.Method == "POST" {
		v, err = post(r, q)
	} else {
		v, err = get(w, r, q)
	}
	if err != nil {
		send(w, 400, M{"error": err.Error()})
	} else if v != nil {
		send(w, 200, v)
	}
}

func get(w http.ResponseWriter, r *http.Request, q url.Values) (any, error) {
	p := r.URL.Path
	if strings.HasPrefix(p, "/media/") || strings.HasPrefix(p, "/thumb/") {
		mu.Lock()
		m, f := media[p[7:]], ""
		if m != nil {
			f = m.play
			if p[1] == 't' {
				f = m.thumb
			}
		}
		mu.Unlock()
		fh, e := os.Open(f)
		if e != nil {
			http.Error(w, "", 404)
			return nil, nil
		}
		defer fh.Close()
		if t := mimes[ext(f)]; t != "" {
			w.Header().Set("Content-Type", t)
		}
		http.ServeContent(w, r, "", time.Time{}, fh)
		return nil, nil
	}
	switch p {
	case "/api/ls":
		want := q.Get("want")
		if want == "" {
			want = "media"
		}
		return listing(q.Get("path"), want)
	case "/api/media":
		mu.Lock()
		defer mu.Unlock()
		l := []Media{}
		for _, id := range order {
			l = append(l, *media[id])
		}
		return l, nil
	case "/api/job":
		return job.view(), nil
	case "/api/ping":
		return M{}, nil
	case "/api/autosave":
		if b, e := os.ReadFile(filepath.Join(data, "autosave.json")); e == nil {
			return b, nil
		}
		return M{}, nil
	case "/api/defaults":
		h, _ := os.UserHomeDir()
		v := filepath.ToSlash(h)
		for _, x := range places() {
			if x["name"] == "Videos" {
				v = x["path"].(string)
			}
		}
		return M{"videos": v, "version": version}, nil
	}
	n := strings.TrimPrefix(p, "/")
	if p == "/" {
		n = "index.html"
		http.SetCookie(w, &http.Cookie{Name: "hr", Value: token, HttpOnly: true, SameSite: http.SameSiteStrictMode, Path: "/"})
	}
	b, e := webFS.ReadFile("web/" + n)
	if e != nil {
		http.Error(w, "", 404)
		return nil, nil
	}
	w.Header().Set("Content-Type", mimes[ext(n)])
	w.Write(b)
	return nil, nil
}

func saveTo(dest string, b io.Reader) error {
	f, e := os.Create(dest)
	if e != nil {
		return e
	}
	_, e = io.Copy(f, b)
	if c := f.Close(); e == nil {
		e = c
	}
	return e
}

func exists(p string) bool { _, e := os.Stat(p); return e == nil }

func writeSafe(p string, b []byte) error {
	t := filepath.Join(filepath.Dir(p), "."+filepath.Base(p)+".tmp")
	if e := os.WriteFile(t, b, 0o644); e != nil {
		return e
	}
	return os.Rename(t, p)
}

func post(r *http.Request, q url.Values) (any, error) {
	switch r.URL.Path {
	case "/api/asset":
		id := randHex(8)
		dest := filepath.Join(cache, "asset-"+id+".png")
		if e := saveTo(dest, r.Body); e != nil {
			return nil, e
		}
		mu.Lock()
		assets[id] = dest
		mu.Unlock()
		return M{"id": id}, nil
	case "/api/upload":
		dir := filepath.Join(data, "dropped")
		os.MkdirAll(dir, 0o755)
		n := filepath.Base(q.Get("name"))
		base, e := strings.TrimSuffix(n, filepath.Ext(n)), filepath.Ext(n)
		dest := filepath.Join(dir, n)
		for i := 1; exists(dest); i++ {
			dest = filepath.Join(dir, sf("%s (%d)%s", base, i, e))
		}
		if e := saveTo(dest, r.Body); e != nil {
			return nil, e
		}
		if c := q.Get("convert"); c != "" { // a recording: browsers save these without a length
			o := strings.TrimSuffix(dest, filepath.Ext(dest)) + ".m4a"
			a := []string{"-v", "error", "-y", "-i", inFile(dest), "-vn"}
			if c == "video" {
				o = strings.TrimSuffix(dest, filepath.Ext(dest)) + ".mp4"
				a = append(a[:5], "-vf", "fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-af", "aresample=async=1:first_pts=0")
			}
			_, err := run(ffmpeg, append(a, "-c:a", "aac", "-b:a", "192k", o)...)
			os.Remove(dest)
			if err != nil {
				return nil, errors.New("The recording couldn't be saved. Nothing may have been picked up.")
			}
			dest = o
		}
		return importMedia(dest), nil
	case "/api/snapshot":
		f := abs(q.Get("path"))
		if ext(f) != ".png" {
			f += ".png"
		}
		if exists(f) && q.Get("overwrite") == "" {
			return M{"exists": filepath.ToSlash(f)}, nil
		}
		return M{"path": filepath.ToSlash(f)}, saveTo(f, r.Body)
	}
	raw, e := io.ReadAll(r.Body)
	if e != nil {
		return nil, e
	}
	var b struct {
		Paths     []string        `json:"paths"`
		Path      string          `json:"path"`
		ID        string          `json:"id"`
		Overwrite bool            `json:"overwrite"`
		Play      bool            `json:"play"`
		Project   json.RawMessage `json:"project"`
	}
	json.Unmarshal(raw, &b)
	switch r.URL.Path {
	case "/api/import":
		l := []Media{}
		for _, p := range b.Paths {
			l = append(l, importMedia(p))
		}
		return l, nil
	case "/api/save":
		f := abs(b.Path)
		if ext(f) != ".homereel" {
			f += ".homereel"
		}
		if exists(f) && !b.Overwrite {
			return M{"exists": filepath.ToSlash(f)}, nil
		}
		var o bytes.Buffer
		json.Indent(&o, b.Project, "", " ")
		return M{"path": filepath.ToSlash(f)}, writeSafe(f, o.Bytes())
	case "/api/open":
		o, e := os.ReadFile(abs(b.Path))
		if e == nil && !json.Valid(o) {
			e = errors.New("This isn't a project file, or it's damaged.")
		}
		return o, e
	case "/api/autosave":
		if !json.Valid(raw) {
			return nil, errors.New("Bad autosave")
		}
		return M{}, writeSafe(filepath.Join(data, "autosave.json"), raw)
	case "/api/scenes":
		mu.Lock()
		m := media[b.ID]
		mu.Unlock()
		if m == nil {
			return nil, errors.New("That file is missing")
		}
		p := m.play
		if !m.Ready {
			p = filepath.FromSlash(m.Path)
		}
		o, e := run(ffmpeg, "-v", "error", "-i", inFile(p), "-an", "-vf", "scale=320:-2,select='gt(scene,0.3)',metadata=print:file=-", "-f", "null", "-")
		if e != nil {
			return nil, errors.New("This video couldn't be checked for scenes")
		}
		l := []float64{}
		for _, x := range regexp.MustCompile(`pts_time:([0-9.]+)`).FindAllStringSubmatch(o, -1) {
			f, _ := strconv.ParseFloat(x[1], 64)
			l = append(l, f)
		}
		return l, nil
	case "/api/export":
		return startExport(raw)
	case "/api/cancel":
		job.stop()
		return M{}, nil
	case "/api/reveal":
		if o := job.output(); o != "" {
			reveal(o, b.Play)
		}
		return M{}, nil
	case "/api/email":
		if runtime.GOOS == "windows" || !has("xdg-email") {
			return nil, errors.New("The movie can't be attached automatically here. Choose Open folder and attach it to your email from there.")
		}
		c := exec.Command("xdg-email", "--attach", job.output())
		detach(c)
		return M{}, c.Start()
	}
	return nil, errors.New("Unknown request")
}

// ---------------------------------------------------------------- start
func main() {
	noWin := false
	for _, a := range os.Args[1:] {
		switch a {
		case "--version":
			fmt.Println(version)
			return
		case "--no-window":
			noWin = true
		}
	}
	cache, data = dirs()
	os.MkdirAll(cache, 0o755)
	os.MkdirAll(data, 0o755)
	if !findTools() {
		missingFFmpeg()
	}
	var tl []Trans
	b, _ := webFS.ReadFile("web/transitions.json")
	if e := json.Unmarshal(b, &tl); e != nil {
		fatal("Home Movie Maker is damaged. Please download it again.")
	}
	for _, t := range tl {
		trans[t.ID] = t
	}
	ln, e := net.Listen("tcp", "127.0.0.1:0")
	if e != nil {
		fatal("Home Movie Maker couldn't start: " + e.Error())
	}
	host := ln.Addr().String()
	u := "http://" + host + "/?t=" + token
	go http.Serve(ln, srv{host})
	if noWin {
		fmt.Println(u)
		select {}
	}
	defer job.stop()
	for _, b := range browsers() {
		c := exec.Command(b[0], append(b[1:], "--app="+u, "--no-first-run", "--no-default-browser-check", "--class=home-movie-maker", "--window-size=1366,860", "--autoplay-policy=no-user-gesture-required")...)
		t0 := time.Now()
		if c.Start() != nil {
			continue
		}
		c.Wait()
		if time.Since(t0) > 5*time.Second {
			return
		}
		watch() // handed over to a browser that was already running
		return
	}
	openURL(u)
	watch()
}

// watch keeps running until the window has been closed for a while. Waking from sleep doesn't count as closed.
func watch() {
	lastPing.Store(time.Now().Unix())
	prev := time.Now()
	for {
		time.Sleep(5 * time.Second)
		n := time.Now()
		if n.Round(0).Sub(prev.Round(0)) > 30*time.Second || job.running() {
			lastPing.Store(n.Unix())
		}
		prev = n
		if n.Unix()-lastPing.Load() > 300 {
			return
		}
	}
}
