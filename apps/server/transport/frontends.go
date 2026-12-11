package transport

import (
	"fmt"
	"net"
	"net/url"
	"regexp"
	"strings"
)

var frontendHostname = regexp.MustCompile(`^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$`)

// FrontendRegistrations pairs each browser origin with its sole exact callback.
func FrontendRegistrations(fallback string, configured map[string]string) (map[string]string, error) {
	if len(configured) == 0 {
		configured = map[string]string{fallback: fallback + "/"}
	}
	frontends := make(map[string]string, len(configured))
	for origin, callback := range configured {
		registered, err := url.Parse(origin)
		if err != nil || registered.Scheme != "https" || (!frontendHostname.MatchString(registered.Hostname()) && net.ParseIP(registered.Hostname()) == nil) || registered.User != nil || origin != "https://"+registered.Host {
			return nil, fmt.Errorf("invalid HTTPS frontend origin %q", origin)
		}
		redirect, err := url.Parse(callback)
		if err != nil || redirect.Scheme != "https" || redirect.Host != registered.Host || redirect.User != nil || redirect.Path == "" || strings.Contains(callback, "#") {
			return nil, fmt.Errorf("invalid callback for frontend %q", origin)
		}
		params, err := url.ParseQuery(redirect.RawQuery)
		if err != nil || params.Has("state") || params.Has("code") || params.Has("error") {
			return nil, fmt.Errorf("invalid callback query for frontend %q", origin)
		}
		frontends[origin] = callback
	}
	return frontends, nil
}

func (s *Server) allowsOrigin(origin string) bool {
	return s.config.Frontends[origin] != ""
}
