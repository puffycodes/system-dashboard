package main

import (
	"embed"
	"encoding/json"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"path"
	"runtime"
	"strings"
	"time"
)

//go:embed www
var wwwFiles embed.FS

// Software is one installed program, serialised as { "Name": ..., "Version": ... }.
// Each OS provides getInstalledSoftware in software_<os>.go.
type Software struct {
	Name    string `json:"Name"`
	Version string `json:"Version"`
}

// Set explicitly: on Windows, Go's mime package takes types from the registry,
// which some machines map wrongly (e.g. .js as text/plain).
var contentTypes = map[string]string{
	".html": "text/html; charset=utf-8",
	".css":  "text/css; charset=utf-8",
	".js":   "text/javascript; charset=utf-8",
	".json": "application/json; charset=utf-8",
	".svg":  "image/svg+xml",
	".png":  "image/png",
	".ico":  "image/x-icon",
}

// newHandler builds the dashboard's routes:
//
//	GET /               -> www/index.html
//	GET /<file>         -> static file from www/
//	GET /api/host       -> { computerName, ipAddresses, generatedAt }
//	GET /api/software   -> { computerName, generatedAt, items: [{ Name, Version }] }
//	GET /api/executables?categories=executable,library
//	                    -> { computerName, generatedAt, categories, items: [{ Name, Directory, Size, Modified, Category }] }
//
// Requests are served concurrently, so the page stays responsive while the
// executables are being searched.
func newHandler(listSoftware func() []Software, listExecutables func(map[string]bool) []Executable) http.Handler {
	www, err := fs.Sub(wwwFiles, "www")
	if err != nil {
		panic(err)
	}
	static := http.FileServer(http.FS(www))

	mux := http.NewServeMux()
	mux.HandleFunc("/api/host", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{
			"computerName": computerName(),
			"ipAddresses":  ipAddresses(),
			"generatedAt":  time.Now().Format(time.RFC3339Nano),
		})
	})
	mux.HandleFunc("/api/software", func(w http.ResponseWriter, r *http.Request) {
		items := listSoftware()
		if items == nil {
			items = []Software{}
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"computerName": computerName(),
			"generatedAt":  time.Now().Format(time.RFC3339Nano),
			"items":        items,
		})
	})
	mux.HandleFunc("/api/executables", func(w http.ResponseWriter, r *http.Request) {
		param := "executable" // list_executables' default
		if values, ok := r.URL.Query()["categories"]; ok {
			param = strings.Join(values, ",")
		}
		want, err := parseCategories(param)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		generatedAt := time.Now()
		items := listExecutables(want)
		if items == nil {
			items = []Executable{}
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"computerName": computerName(),
			"generatedAt":  generatedAt.Format(time.RFC3339Nano),
			"categories":   categoryNames(want),
			"items":        items,
		})
	})
	mux.HandleFunc("/api/", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "Unknown endpoint: " + r.URL.Path})
	})
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if ct, ok := contentTypes[path.Ext(r.URL.Path)]; ok {
			w.Header().Set("Content-Type", ct)
		}
		static.ServeHTTP(w, r)
	})

	return logRequests(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store") // every response, errors too
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		mux.ServeHTTP(w, r)
	}))
}

func writeJSON(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(data)
}

// computerName matches $env:COMPUTERNAME in the PowerShell version on Windows,
// and uname -n in the .sh scripts on Linux and macOS.
func computerName() string {
	if name := os.Getenv("COMPUTERNAME"); name != "" {
		return name
	}
	name, _ := os.Hostname()
	return name
}

// ipAddresses lists the machine's addresses, IPv4 first, like
// list_host_information.ps1 and .sh: loopback and link-local addresses are
// skipped. On Windows and macOS only interfaces that are up count, as in the
// .ps1 and in the .sh's ifconfig on macOS; on Linux every interface counts, as
// with `ip addr show scope global` in the .sh. It never returns nil, so the
// API always sends an array.
func ipAddresses() []string {
	v4, v6 := []string{}, []string{}
	ifaces, _ := net.Interfaces()
	for _, iface := range ifaces {
		if runtime.GOOS != "linux" && iface.Flags&net.FlagUp == 0 {
			continue
		}
		addrs, _ := iface.Addrs()
		for _, addr := range addrs {
			ipnet, ok := addr.(*net.IPNet)
			if !ok || ipnet.IP.IsLoopback() || ipnet.IP.IsLinkLocalUnicast() || !ipnet.IP.IsGlobalUnicast() {
				continue
			}
			if ipnet.IP.To4() != nil {
				v4 = append(v4, ipnet.IP.String())
			} else {
				v6 = append(v6, ipnet.IP.String())
			}
		}
	}

	seen := map[string]bool{}
	ips := []string{}
	for _, ip := range append(v4, v6...) {
		if !seen[ip] {
			seen[ip] = true
			ips = append(ips, ip)
		}
	}
	return ips
}

type statusRecorder struct {
	http.ResponseWriter
	status int
}

func (s *statusRecorder) WriteHeader(status int) {
	s.status = status
	s.ResponseWriter.WriteHeader(status)
}

func logRequests(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		rec := &statusRecorder{ResponseWriter: w, status: http.StatusOK}
		next.ServeHTTP(rec, r)
		log.Printf("%s %s %d", r.Method, r.URL.Path, rec.status)
	})
}
