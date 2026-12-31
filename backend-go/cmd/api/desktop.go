package main

import (
	"net/http"
	"net/http/httputil"
	"net/url"
	"path"
	"strconv"
	"strings"
)

// Desktop serves the bundled dashboard on the same origin as the API.
func desktopHandler(api http.Handler, web, renderer string, port int) http.Handler {
	target, err := url.Parse(renderer)
	if err != nil {
		panic(err)
	}
	proxy := httputil.NewSingleHostReverseProxy(target)
	files := http.FileServer(http.Dir(web))
	local := "localhost:" + strconv.Itoa(port)
	ip := "127.0.0.1:" + strconv.Itoa(port)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		if (r.Host != local && r.Host != ip) || (origin != "" && origin != "http://"+r.Host && r.Method != "GET" && r.Method != "HEAD") {
			http.Error(w, "Local requests only", http.StatusForbidden)
			return
		}
		p := r.URL.Path
		switch {
		case strings.HasPrefix(p, "/api/"), strings.HasPrefix(p, "/videos/"), p == "/health", p == "/ready":
			api.ServeHTTP(w, r)
		case strings.HasPrefix(p, "/output/"), p == "/render", strings.HasPrefix(p, "/render/"):
			proxy.ServeHTTP(w, r)
		case r.Method != "GET" && r.Method != "HEAD":
			http.NotFound(w, r)
		default:
			if path.Ext(p) == "" {
				r.URL.Path = "/"
			}
			files.ServeHTTP(w, r)
		}
	})
}
