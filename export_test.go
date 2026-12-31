package main

import (
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

func setup(t *testing.T) (dir, clip string) {
	t.Helper()
	dir = t.TempDir()
	cache, data = filepath.Join(dir, "cache"), filepath.Join(dir, "data")
	os.MkdirAll(cache, 0o755)
	os.MkdirAll(data, 0o755)
	if !findTools() {
		t.Skip("FFmpeg isn't installed")
	}
	b, _ := webFS.ReadFile("web/transitions.json")
	var l []Trans
	if e := json.Unmarshal(b, &l); e != nil {
		t.Fatal(e)
	}
	for _, x := range l {
		trans[x.ID] = x
	}
	job = Job{}
	clip = filepath.Join(dir, "my clip.mp4")
	if _, e := run(ffmpeg, "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=2", "-f", "lavfi", "-i", "sine=440:d=2", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-c:a", "aac", clip); e != nil {
		t.Fatal("making a test clip:", e)
	}
	return
}

func length(t *testing.T, p string) float64 {
	t.Helper()
	o, e := run(ffprobe, "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", p)
	if e != nil {
		t.Fatal(e)
	}
	f, _ := strconv.ParseFloat(strings.TrimSpace(o), 64)
	return f
}

// Publishes a movie with a clip, an animated title, music, an overlay and transitions, in every format.
func TestPublish(t *testing.T) {
	dir, clip := setup(t)
	m := importMedia(clip)
	if m.Error != nil || !m.Ready || !m.Audio {
		t.Fatalf("import: %+v", m)
	}
	for _, ext := range []string{".mp4", ".wmv", ".avi"} {
		pic := filepath.Join(cache, "title.png")
		im := image.NewNRGBA(image.Rect(0, 0, 320, 180))
		im.Set(9, 9, color.White)
		f, _ := os.Create(pic)
		png.Encode(f, im)
		f.Close()
		assets["a"] = pic
		out := filepath.Join(dir, "My movie"+ext)
		seq := make([]int, 45)
		r := Req{Out: out, Width: 320, Height: 180, Assets: []string{"a"},
			Clips: []Clip{
				{Kind: "video", Media: m.ID, N: 60, FX: []string{"sepia", "quad"}, Speed: 1, Volume: 1, AFI: true},
				{Kind: "title", N: 45, TN: 15, TR: "star", BG: "#12395c", Title: Title{Anim: "type", Frames: []string{"a"}, Seq: seq}},
				{Kind: "video", Media: m.ID, N: 30, TN: 10, TR: "fadeblack", FX: []string{"fast"}, Speed: 2, Volume: .5}},
			Music:  []Music{{Media: m.ID, Out: 2, Volume: .5, AFO: true}},
			Titles: []Title{{Asset: "a", Anim: "slide", Start: 1, Dur: 1}}}
		if e := export(r); e != nil {
			t.Fatal(ext, e)
		}
		if d, want := length(t, out), 110.0/30; d < want-.15 || d > want+.15 {
			t.Errorf("%s is %.2f s long, want %.2f", ext, d, want)
		}
	}
}

func TestEveryEffectAndTransition(t *testing.T) {
	dir, _ := setup(t)
	seg := filepath.Join(dir, "s.mp4")
	for _, f := range strings.Fields("blur bright dark contrast vivid gray sepia film1 film2 film3 huecycle negative posterize threshold edges pixelate vignette zoomin zoomout panl panr panu pand pulse shake warm cool rose cyan night sharpen glow solar scan bars mirrorh quad tile fliph flipv inblack outblack inwhite outwhite") {
		x := fxFilter(f, 160, 90, 6, 0)
		if x == "" {
			t.Errorf("effect %s is missing", f)
			continue
		}
		if _, e := run(ffmpeg, "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=160x90:r=30:d=0.2", "-filter_complex", "[0:v]format=gbrp,"+x+"[v]", "-map", "[v]", "-f", "null", "-"); e != nil {
			t.Errorf("effect %s: %v", f, e)
		}
	}
	if _, e := run(ffmpeg, "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=160x90:r=30:d=0.2", "-pix_fmt", "yuv420p", seg); e != nil {
		t.Fatal(e)
	}
	for id := range trans {
		if _, e := run(ffmpeg, "-v", "error", "-y", "-i", seg, "-i", seg, "-filter_complex", transitionGraph(id, 6, 160, 90), "-map", "[m]", "-f", "null", "-"); e != nil {
			t.Errorf("transition %s: %v", id, e)
		}
	}
}

func TestFolders(t *testing.T) {
	dir, _ := setup(t)
	l, e := listing(dir, "video")
	if e != nil || len(l["files"].([]M)) != 1 {
		t.Fatalf("%v %v", l, e)
	}
	if strings.Contains(l["path"].(string), `\`) {
		t.Error("paths sent to the window must use forward slashes")
	}
}
