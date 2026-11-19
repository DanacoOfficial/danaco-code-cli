# (c) 2026 Danaco Official. All rights reserved.
# Danaco Code
# Version: 1.1.0
#
# Serwer HTTP nagrywania: odpowiada specyfikacjami z plików JSON katalogu i zapisuje dziennik żądań.

import json, os, sys, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

DIRECTORY = sys.argv[2]


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        parts = self.path.split("/")
        spec_path = os.path.join(DIRECTORY, parts[1] + ".json") if len(parts) > 1 else ""
        try:
            with open(spec_path, encoding="utf-8") as f:
                spec = json.load(f)
        except OSError:
            self.send_response(404)
            self.end_headers()
            return
        with open(os.path.join(DIRECTORY, "log.txt"), "a", encoding="utf-8") as log:
            log.write(json.dumps({"path": self.path, "auth": self.headers.get("Authorization"), "accept": self.headers.get("Accept")}) + "\n")
        if spec.get("delay"):
            time.sleep(spec["delay"])
        if spec.get("redirect"):
            self.send_response(302)
            self.send_header("Location", spec["redirect"])
            self.end_headers()
            return
        self.send_response(spec.get("status", 200))
        self.send_header("Content-Type", "application/json")
        body = spec.get("body", "").encode("utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1])), Handler).serve_forever()
