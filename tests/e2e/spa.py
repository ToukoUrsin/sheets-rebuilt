# Tiny static server for the built app (webout/ or dist/): unknown paths without a dot get index.html.
import http.server, os, sys, functools
root = sys.argv[1]; port = int(sys.argv[2])
class H(http.server.SimpleHTTPRequestHandler):
    def send_head(self):
        p = self.path.split('?')[0].split('#')[0]
        fp = os.path.join(root, p.lstrip('/'))
        if not os.path.exists(fp) and '.' not in os.path.basename(p):
            self.path = '/index.html'
        return super().send_head()
    def log_message(self, *a): pass
http.server.ThreadingHTTPServer(('127.0.0.1', port), functools.partial(H, directory=root)).serve_forever()
