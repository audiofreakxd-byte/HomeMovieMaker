package main

import (
	"bufio"
	"encoding/json"
	"errors"
	"io"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

type Job struct {
	mu       sync.Mutex
	state    string
	step     string
	progress float64
	out, err string
	cancel   bool
	proc     *exec.Cmd
}

func (j *Job) view() M {
	j.mu.Lock()
	defer j.mu.Unlock()
	s := j.state
	if s == "" {
		s = "idle"
	}
	return M{"state": s, "step": j.step, "progress": j.progress, "out": filepath.ToSlash(j.out), "error": j.err}
}
func (j *Job) output() string { j.mu.Lock(); defer j.mu.Unlock(); return j.out }
func (j *Job) running() bool  { j.mu.Lock(); defer j.mu.Unlock(); return j.state == "running" }
func (j *Job) say(s string)   { j.mu.Lock(); j.step = s; j.mu.Unlock() }
func (j *Job) stop() {
	j.mu.Lock()
	defer j.mu.Unlock()
	j.cancel = true
	if j.proc != nil && j.proc.Process != nil {
		j.proc.Process.Kill()
	}
}

type Title struct {
	Asset  string   `json:"asset"`
	Frames []string `json:"frames"`
	Seq    []int    `json:"seq"`
	Anim   string   `json:"anim"`
	Start  float64  `json:"start"`
	Dur    float64  `json:"dur"`
}
type Clip struct {
	Title
	Kind   string   `json:"kind"`
	Media  string   `json:"media"`
	In     float64  `json:"in"`
	N      int      `json:"n"`
	TN     int      `json:"tn"`
	TR     string   `json:"tr"`
	FX     []string `json:"fx"`
	Speed  float64  `json:"speed"`
	Rot    int      `json:"rot"`
	Volume float64  `json:"volume"`
	AFI    bool     `json:"afi"`
	AFO    bool     `json:"afo"`
	BG     string   `json:"bg"`
}
type Music struct {
	Media  string  `json:"media"`
	Start  float64 `json:"start"`
	In     float64 `json:"in"`
	Out    float64 `json:"out"`
	Volume float64 `json:"volume"`
	AFI    bool    `json:"afi"`
	AFO    bool    `json:"afo"`
}
type Req struct {
	Out       string   `json:"out"`
	Width     int      `json:"width"`
	Height    int      `json:"height"`
	Clips     []Clip   `json:"clips"`
	Music     []Music  `json:"music"`
	Titles    []Title  `json:"titles"`
	Assets    []string `json:"assets"`
	Overwrite bool     `json:"overwrite"`
}

func startExport(raw []byte) (any, error) {
	var r Req
	if e := json.Unmarshal(raw, &r); e != nil || len(r.Clips) == 0 {
		return nil, errors.New("There's nothing to publish")
	}
	r.Out = abs(r.Out)
	if !in(ext(r.Out), ".mp4", ".wmv", ".avi") {
		r.Out += ".mp4"
	}
	if !isDir(filepath.Dir(r.Out)) {
		return nil, errors.New("That folder doesn't exist")
	}
	mu.Lock()
	for _, m := range media {
		if strings.EqualFold(filepath.FromSlash(m.Path), r.Out) {
			mu.Unlock()
			return nil, errors.New("That would replace one of the clips in this project. Pick another name.")
		}
	}
	mu.Unlock()
	if exists(r.Out) && !r.Overwrite {
		return M{"exists": filepath.ToSlash(r.Out)}, nil
	}
	job.mu.Lock()
	defer job.mu.Unlock()
	if job.state == "running" {
		return nil, errors.New("A movie is already being made")
	}
	job.state, job.step, job.progress, job.out, job.err, job.cancel, job.proc = "running", "Starting", 0, "", "", false, nil
	go func() {
		e := export(r)
		job.mu.Lock()
		defer job.mu.Unlock()
		switch {
		case e == nil:
			job.state, job.progress, job.out = "done", 1, r.Out
		case errors.Is(e, errCancelled):
			job.state = "cancelled"
		default:
			job.state, job.err = "error", e.Error()
		}
	}()
	return M{"ok": true}, nil
}

func ff(args []string, base, span, seconds float64) error {
	c := exec.Command(ffmpeg, append([]string{"-v", "error", "-nostdin", "-y", "-progress", "pipe:1"}, args...)...)
	hide(c)
	var errb strings.Builder
	c.Stderr = &errb
	o, e := c.StdoutPipe()
	if e != nil {
		return e
	}
	job.mu.Lock()
	if job.cancel {
		job.mu.Unlock()
		return errCancelled
	}
	e = c.Start()
	job.proc = c
	job.mu.Unlock()
	if e != nil {
		return e
	}
	s := bufio.NewScanner(o)
	for s.Scan() {
		if v, ok := strings.CutPrefix(s.Text(), "out_time_us="); ok {
			if n, e := strconv.ParseFloat(strings.TrimSpace(v), 64); e == nil && n > 0 {
				job.mu.Lock()
				job.progress = base + span*math.Min(1, n/1e6/seconds)
				job.mu.Unlock()
			}
		}
	}
	io.Copy(io.Discard, o)
	e = c.Wait()
	job.mu.Lock()
	defer job.mu.Unlock()
	if job.cancel {
		return errCancelled
	}
	if e != nil {
		l := strings.Split(strings.TrimSpace(errb.String()), "\n")
		if len(l) > 6 {
			l = l[len(l)-6:]
		}
		return errors.New("FFmpeg stopped: " + strings.Join(l, "\n") + " (" + e.Error() + ")")
	}
	return nil
}

const to709 = "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p"
const gray = "colorchannelmixer=.2126:.7152:.0722:0:.2126:.7152:.0722:0:.2126:.7152:.0722:0"
const sepia = "colorchannelmixer=.393:.769:.189:0:.349:.686:.168:0:.272:.534:.131:0"

var tags = []string{"-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv"}
var quick = append([]string{"-c:v", "libx264", "-preset", "ultrafast", "-crf", "12"}, tags...)

func lut(e string) string { return sf("lutrgb=r='%s':g='%s':b='%s'", e, e, e) }

func fxFilter(f string, W, H, n, i int) string {
	d := float64(n) / FPS
	fd := math.Min(1, d/2)
	h := float64(H)
	conv := func(k string) string { return sf("convolution='%s':'%s':'%s'", k, k, k) }
	film := func(a int, fl string) string {
		return sf("noise=alls=%d:allf=t,vignette=PI/4.5,format=yuv444p,eq=brightness='%s*sin(t*23)*sin(t*7)':eval=frame,format=gbrp", a, fl)
	}
	zp := func(z, x, y string) string {
		return sf("scale=%d:%d,zoompan=z='%s':x='%s':y='%s':d=1:s=%dx%d:fps=%d,format=gbrp", W*2, H*2, z, x, y, W, H, FPS)
	}
	zoom := func(z string) string { return zp(z, "iw/2-iw/zoom/2", "ih/2-ih/zoom/2") }
	pan := func(x, y string) string { return zp("1.25", "(iw-iw/zoom)*"+x, "(ih-ih/zoom)*"+y) }
	l := func(s string) string { return strings.ReplaceAll(s, "#", strconv.Itoa(i)) }
	switch f {
	case "warm":
		return "colorchannelmixer=1.15:.05:0:0:0:1:0:0:0:0:.8:0"
	case "cool":
		return "colorchannelmixer=.8:0:0:0:0:1:.05:0:0:.05:1.2:0"
	case "night":
		return "colorchannelmixer=.05:.1:.02:0:.3:.9:.1:0:.05:.15:.05:0"
	case "rose":
		return "colorchannelmixer=.6:.6:.1:0:.25:.45:.1:0:.3:.5:.2:0"
	case "cyan":
		return "colorchannelmixer=.1:.25:.05:0:.25:.6:.1:0:.3:.7:.15:0"
	case "sharpen":
		return conv("0 -1 0 -1 5 -1 0 -1 0")
	case "edges":
		return conv("-1 -1 -1 -1 8 -1 -1 -1 -1")
	case "solar":
		return lut("255-abs(2*val-255)")
	case "bars":
		b := rnd(h * .12)
		return sf("drawbox=x=0:y=0:w=iw:h=%d:color=black:t=fill,drawbox=x=0:y=%d:w=iw:h=%d:color=black:t=fill", b, H-b, b)
	case "scan":
		return sf("drawgrid=x=0:y=0:w=0:h=%d:t=%d:color=black@0.4", max(2, rnd(h/120)), max(1, rnd(h/240)))
	case "mirrorh":
		return l("crop=iw/2:ih:0:0,split[ma#][mb#];[mb#]hflip[mc#];[ma#][mc#]hstack")
	case "quad":
		return l("crop=iw/2:ih/2:0:0,split[ma#][mb#];[mb#]hflip[mc#];[ma#][mc#]hstack,split[md#][me#];[me#]vflip[mf#];[md#][mf#]vstack")
	case "tile":
		return sf("scale=%d:%d,", W/2, H/2) + l("split[ma#][mb#];[ma#][mb#]hstack,split[mc#][md#];[mc#][md#]vstack") + sf(",scale=%d:%d", W, H)
	case "shake":
		return sf("scale=%d:%d,crop=%d:%d:x='(iw-ow)/2*(1+0.8*sin(t*31))':y='(ih-oh)/2*(1+0.8*sin(t*23+1))'", rnd(float64(W)*.55)*2, rnd(h*.55)*2, W, H)
	case "glow":
		return l("split[ma#][mb#];[mb#]") + sf("gblur=sigma=%.2f", h*.022) + l("[mc#];[ma#][mc#]blend=all_mode=screen:all_opacity=0.55")
	case "pulse":
		return zoom("1.08+0.08*sin(on/30*6.2832)")
	case "zoomin":
		return zoom(sf("1+0.35*on/%d", n))
	case "zoomout":
		return zoom(sf("1.35-0.35*on/%d", n))
	case "panl":
		return pan(sf("(1-on/%d)", n), ".5")
	case "panr":
		return pan(sf("on/%d", n), ".5")
	case "panu":
		return pan(".5", sf("(1-on/%d)", n))
	case "pand":
		return pan(".5", sf("on/%d", n))
	case "blur":
		return sf("gblur=sigma=%.2f", h*.011)
	case "bright":
		return lut("clip(val*1.35,0,255)")
	case "dark":
		return lut("val*0.65")
	case "contrast":
		return lut("clip((val-127.5)*1.5+127.5,0,255)")
	case "gray":
		return gray
	case "sepia":
		return sepia
	case "negative":
		return lut("255-val")
	case "vivid":
		return "format=yuv444p,hue=s=2.2,format=gbrp"
	case "huecycle":
		return "format=yuv444p,hue=h='t*72',format=gbrp"
	case "posterize":
		return lut("clip(floor(val/64),0,3)*85")
	case "threshold":
		return gray + "," + lut("gte(val,128)*255")
	case "pixelate":
		return sf("scale=64:%d:flags=area,scale=%d:%d:flags=neighbor", rnd(64*h/float64(W)), W, H)
	case "vignette":
		return "vignette=PI/3.6"
	case "fliph":
		return "hflip"
	case "flipv":
		return "vflip"
	case "film1":
		return film(9, "0.02")
	case "film2":
		return sepia + "," + film(18, "0.05")
	case "film3":
		return gray + "," + film(34, "0.1")
	case "inblack":
		return sf("fade=t=in:st=0:d=%.4f", fd)
	case "outblack":
		return sf("fade=t=out:st=%.4f:d=%.4f", d-fd, fd)
	case "inwhite":
		return sf("fade=t=in:st=0:d=%.4f:color=white", fd)
	case "outwhite":
		return sf("fade=t=out:st=%.4f:d=%.4f:color=white", d-fd, fd)
	}
	return ""
}

func titleAnim(a string, start, dur float64) (string, string) {
	t := sf("(t-%.4f)", start)
	switch a {
	case "scroll":
		return "0", sf("main_h-(main_h+overlay_h)*%s/%.4f", t, dur)
	case "ticker":
		return sf("main_w-(main_w+overlay_w)*%s/%.4f", t, dur), "0"
	case "slide":
		return sf("-main_w*pow(1-min(1,%s/0.7),3)+main_w*pow(max(0,1-(%.4f-%s)/0.7),3)", t, dur, t), "0"
	}
	return "0", "0"
}

func titleFade(a string, dur float64) string {
	if a != "fade" {
		return ""
	}
	f := math.Min(.7, dur/3)
	return sf(",fade=t=in:st=0:d=%.3f:alpha=1,fade=t=out:st=%.3f:d=%.3f:alpha=1", f, dur-f, f)
}

func soundFades(i, o bool, d float64) (s string) {
	f := math.Min(1, d/2)
	if i {
		s += sf(",afade=t=in:d=%.4f", f)
	}
	if o {
		s += sf(",afade=t=out:st=%.4f:d=%.4f", d-f, f)
	}
	return
}

var axis = regexp.MustCompile(`\b[uvaxy]\b`)

func transitionGraph(id string, tn, W, H int) string {
	t, ok := trans[id]
	if !ok {
		t = trans["fade"]
	}
	src := sf("[0:v]settb=1/30,setpts=N,format=gbrp[a];[1:v]settb=1/30,setpts=N,trim=end_frame=%d,format=gbrp[b];", tn)
	if t.X == "fadeblack" || t.X == "fadewhite" {
		h, c := max(1, tn/2), t.X[4:]
		return src + sf("[a]trim=end_frame=%d,fade=t=out:s=0:n=%d:color=%s[c];[b]trim=start_frame=%d,setpts=N,fade=t=in:s=0:n=%d:color=%s[d];[c][d]concat=n=2:v=1:a=0,settb=1/30,setpts=N[m]", h, h, c, h, tn-h, c)
	}
	if t.X != "" {
		return src + sf("[a][b]xfade=transition=%s:duration=%.6f:offset=0,trim=end_frame=%d[m]", t.X, float64(tn)/FPS, tn)
	}
	sub := map[string]string{"u": "((X+0.5)/W)", "v": "((Y+0.5)/H)", "a": "(W/H)", "x": "(((X+0.5)/W-0.5)*W/H)", "y": "((Y+0.5)/H-0.5)"}
	f := axis.ReplaceAllStringFunc(t.F, func(s string) string { return sub[s] })
	s := t.S
	if s == 0 {
		s = .04
	}
	k := sf("255*clip((N/%d*%s-(%s))/%s,0,1)", tn, g(1+s), f, g(s))
	mw := 360
	if float64(W)/float64(H) > 1.5 {
		mw = 480
	}
	return src + sf("color=black:s=%dx270:r=30,trim=end_frame=%d,settb=1/30,setpts=N,format=gbrp,geq=r='%s':g='%s':b='%s',scale=%d:%d:flags=bilinear,setsar=1[k];[a][b][k]maskedmerge[m]", mw, tn, k, k, k, W, H)
}

func assetPath(id string) (string, error) {
	mu.Lock()
	defer mu.Unlock()
	if p := assets[id]; p != "" {
		return p, nil
	}
	return "", errors.New("A picture for the movie went missing. Try publishing again.")
}

// titleInput gives one picture, or a numbered run of pictures for the fancier animations.
func titleInput(t Title, secs float64, dir string) ([]string, error) {
	if len(t.Seq) == 0 {
		p, e := assetPath(t.Asset)
		return []string{"-loop", "1", "-framerate", "30", "-t", sf("%.4f", secs), "-i", p}, e
	}
	if e := os.Mkdir(dir, 0o755); e != nil {
		return nil, e
	}
	for i, k := range t.Seq {
		if k < 0 || k >= len(t.Frames) {
			return nil, errors.New("Bad title")
		}
		p, e := assetPath(t.Frames[k])
		if e != nil {
			return nil, e
		}
		d := filepath.Join(dir, sf("%06d.png", i))
		if os.Link(p, d) != nil { // some drives don't support links
			f, e := os.Open(p)
			if e != nil {
				return nil, e
			}
			e = saveTo(d, f)
			f.Close()
			if e != nil {
				return nil, e
			}
		}
	}
	return []string{"-framerate", "30", "-i", filepath.Join(dir, "%06d.png")}, nil
}

func encoder(out string) []string {
	switch ext(out) {
	case ".wmv":
		return []string{"-c:v", "wmv2", "-b:v", "8M", "-c:a", "wmav2", "-b:a", "192k", "-f", "asf"}
	case ".avi":
		return []string{"-c:v", "mpeg4", "-vtag", "XVID", "-q:v", "3", "-c:a", "libmp3lame", "-b:a", "192k", "-f", "avi"}
	}
	return append(append([]string{"-c:v", "libx264", "-preset", "veryfast", "-crf", "19"}, tags...), "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", "-f", "mp4")
}

func export(r Req) error {
	W, H, clips := r.Width, r.Height, r.Clips
	part := filepath.Join(filepath.Dir(r.Out), "."+strings.TrimSuffix(filepath.Base(r.Out), filepath.Ext(r.Out))+".part")
	tmp, e := os.MkdirTemp(cache, "movie-")
	if e != nil {
		return e
	}
	defer func() {
		os.Remove(part)
		os.RemoveAll(tmp)
		mu.Lock()
		for _, a := range r.Assets {
			os.Remove(assets[a])
			delete(assets, a)
		}
		mu.Unlock()
	}()
	src := func(id string) (Media, string, error) {
		mu.Lock()
		defer mu.Unlock()
		m := media[id]
		if m == nil || !isFile(filepath.FromSlash(m.Path)) {
			return Media{}, "", errors.New("A clip's file is missing. Was it moved or deleted?")
		}
		return *m, inFile(filepath.FromSlash(m.Path)), nil
	}
	seg := func(p string, i int, x string) string { return filepath.Join(tmp, sf("%s%d.%s", p, i, x)) }
	totalN := 0
	for _, c := range clips {
		totalN += c.N - c.TN
	}
	total := float64(totalN) / FPS
	for i, c := range clips {
		d, sp := float64(c.N)/FPS, c.Speed
		if sp == 0 {
			sp = 1
		}
		job.say(sf("Preparing clip %d of %d", i+1, len(clips)))
		var fx strings.Builder
		for k, f := range c.FX {
			if s := fxFilter(f, W, H, c.N, k); s != "" {
				fx.WriteString("," + s)
			}
		}
		tail := sf("format=gbrp%s,tpad=stop_mode=clone:stop_duration=2,trim=end_frame=%d,setpts=N/30/TB,setsar=1,%s", fx.String(), c.N, to709)
		var inp []string
		var gr string
		sound := false
		matrix := ""
		var m Media
		var p string
		if c.Kind == "video" {
			if m, p, e = src(c.Media); e != nil {
				return e
			}
			if m.hd {
				matrix = ":in_color_matrix=bt709"
			}
		}
		fit := sf("scale=%d:%d:force_original_aspect_ratio=decrease:flags=bicubic%s,format=gbrp,pad=%d:%d:-1:-1,setsar=1", W, H, matrix, W, H)
		switch c.Kind {
		case "title":
			x, y := titleAnim(c.Anim, 0, d)
			col := regexp.MustCompile(`[^0-9a-fA-F]`).ReplaceAllString(c.BG, "")
			ti, e := titleInput(c.Title, d+1, filepath.Join(tmp, sf("title%d", i)))
			if e != nil {
				return e
			}
			inp = append([]string{"-f", "lavfi", "-t", g(d + 1), "-i", sf("color=0x%.6s:s=%dx%d:r=30", col, W, H)}, ti...)
			gr = sf("[1:v]format=rgba%s[t];[0:v][t]overlay=x='%s':y='%s':format=gbrp,%s[v]", titleFade(c.Anim, d), x, y, tail)
		case "image":
			a, e := assetPath(c.Asset)
			if e != nil {
				return e
			}
			inp = []string{"-loop", "1", "-framerate", "30", "-t", g(d + 1), "-i", a}
			gr = sf("[0:v]%s,%s[v]", fit, tail)
		default:
			sound = m.Audio && c.Volume > 0
			rot := map[int]string{90: "transpose=1,", 180: "hflip,vflip,", 270: "transpose=2,"}[c.Rot%360]
			inp = []string{"-ss", sf("%.4f", c.In), "-t", sf("%.4f", d*sp+.5), "-i", p}
			gr = sf("[0:v:0]setpts=(PTS-STARTPTS)/%s,fps=30,%s%s,%s[v]", g(sp), rot, fit, tail)
		}
		if sound {
			gr += sf(";[0:a:0]aresample=48000:async=1:first_pts=0,aformat=sample_fmts=fltp:channel_layouts=stereo,atempo=%s,volume=%.4f,apad,atrim=end=%.5f%s[a]", g(sp), c.Volume, d, soundFades(c.AFI, c.AFO, d))
		} else {
			gr += sf(";anullsrc=r=48000:cl=stereo,atrim=end=%.5f[a]", d)
		}
		a := append(inp, "-filter_complex", gr, "-map", "[v]", "-r", "30")
		a = append(append(a, quick...), seg("", i, "mp4"), "-map", "[a]", "-c:a", "pcm_s16le", seg("", i, "wav"))
		if e := ff(a, .6*float64(i)/float64(len(clips)), .6/float64(len(clips)), d); e != nil {
			return e
		}
	}
	joins := []int{}
	for i := 1; i < len(clips); i++ {
		if clips[i].TN > 0 {
			joins = append(joins, i)
		}
	}
	for j, i := range joins {
		job.say(sf("Making transition %d of %d", j+1, len(joins)))
		tn := clips[i].TN
		nj := float64(len(joins))
		a := append([]string{"-ss", sf("%.4f", math.Max(0, float64(clips[i-1].N-tn)/FPS-.005)), "-i", seg("", i-1, "mp4"), "-i", seg("", i, "mp4"),
			"-filter_complex", transitionGraph(clips[i].TR, tn, W, H) + ";[m]" + to709 + "[v]", "-map", "[v]", "-r", "30", "-frames:v", strconv.Itoa(tn)}, quick...)
		if e := ff(append(a, seg("t", i, "mp4")), .6+.1*float64(j)/nj, .1/nj, float64(tn)/FPS); e != nil {
			return e
		}
	}
	job.say("Putting the movie together")
	next := func(i int) int {
		if i+1 < len(clips) {
			return clips[i+1].TN
		}
		return 0
	}
	var inp, gr, labels []string
	k, parts := 0, ""
	n := 0
	add := func(f, trim string) {
		inp = append(inp, "-i", f)
		gr = append(gr, sf("[%d:v]%ssettb=1/30,setpts=N,setsar=1[p%d]", k, trim, k))
		parts += sf("[p%d]", k)
		k++
		n++
	}
	for i, c := range clips {
		if c.TN > 0 {
			add(seg("t", i, "mp4"), "")
		}
		if e := c.N - next(i); e > c.TN {
			add(seg("", i, "mp4"), sf("trim=start_frame=%d:end_frame=%d,", c.TN, e))
		}
	}
	rgb := ""
	if len(r.Titles) > 0 {
		rgb = ",format=gbrp"
	}
	gr = append(gr, sf("%sconcat=n=%d:v=1:a=0,settb=1/30,setpts=N%s[joined]", parts, n, rgb))
	cur := "joined"
	for j, t := range r.Titles {
		d := math.Min(t.Dur, total-t.Start)
		if d <= 0 {
			continue
		}
		ti, e := titleInput(t, d, filepath.Join(tmp, sf("overlay%d", j)))
		if e != nil {
			return e
		}
		inp = append(inp, ti...)
		x, y := titleAnim(t.Anim, t.Start, t.Dur)
		gr = append(gr, sf("[%d:v]format=rgba%s,setpts=PTS+%.4f/TB[o%d]", k, titleFade(t.Anim, t.Dur), t.Start, j),
			sf("[%s][o%d]overlay=x='%s':y='%s':eof_action=pass:format=gbrp:enable='between(t,%.4f,%.4f)'[t%d]", cur, j, x, y, t.Start, t.Start+d, j))
		cur = sf("t%d", j)
		k++
	}
	gr = append(gr, sf("[%s]trim=end_frame=%d,%s[v]", cur, totalN, to709))
	start := 0
	for i, c := range clips {
		start -= c.TN
		f := sf("[%d:a]anull", k)
		if c.TN > 0 {
			f += sf(",afade=t=in:d=%.4f", float64(c.TN)/FPS)
		}
		if x := next(i); x > 0 {
			f += sf(",afade=t=out:st=%.4f:d=%.4f", float64(c.N-x)/FPS, float64(x)/FPS)
		}
		gr = append(gr, f+sf(",adelay=%d:all=1[a%d]", rnd(float64(start)*1000/FPS), i))
		inp = append(inp, "-i", seg("", i, "wav"))
		labels = append(labels, sf("[a%d]", i))
		start += c.N
		k++
	}
	for j, m := range r.Music {
		d := math.Min(m.Out-m.In, total-m.Start)
		if d <= 0 || m.Volume <= 0 {
			continue
		}
		_, p, e := src(m.Media)
		if e != nil {
			return e
		}
		inp = append(inp, "-ss", sf("%.4f", m.In), "-t", sf("%.4f", d), "-i", p)
		gr = append(gr, sf("[%d:a:0]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=%.4f,atrim=end=%.4f%s,adelay=%d:all=1[m%d]", k, m.Volume, d, soundFades(m.AFI, m.AFO, d), rnd(m.Start*1000), j))
		labels = append(labels, sf("[m%d]", j))
		k++
	}
	gr = append(gr, sf("%samix=inputs=%d:normalize=0:dropout_transition=0,alimiter=limit=0.97:level=0,apad,atrim=end=%.5f[a]", strings.Join(labels, ""), len(labels), total))
	script := filepath.Join(tmp, "graph.txt")
	if e := os.WriteFile(script, []byte(strings.Join(gr, ";\n")), 0o644); e != nil {
		return e
	}
	opt := "-filter_complex_script"
	if newFF {
		opt = "-/filter_complex"
	}
	a := append(inp, opt, script, "-map", "[v]", "-map", "[a]", "-r", "30")
	if e := ff(append(append(a, encoder(r.Out)...), part), .7, .3, total); e != nil {
		return e
	}
	for try := 0; ; try++ { // Windows briefly locks new files while scanning them
		e = os.Rename(part, r.Out)
		if e == nil || try > 10 {
			return e
		}
		time.Sleep(300 * time.Millisecond)
	}
}
