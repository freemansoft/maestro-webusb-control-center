"""Serve the web app on localhost while you work on it.

The same as `python3 -m http.server --directory web`, except every response says
"Cache-Control: no-cache", so the browser checks each file with the server before using
its cached copy (unchanged files still come back as a quick 304). Plain http.server sends
no caching headers, so Chrome may keep old copies of some modules after files in web/
change; a mix of old and new modules can fail to import, and then app.js never runs and
Connect does nothing.

It also keeps connections open between requests (HTTP/1.1) and queues more waiting
connections than http.server's 5. Chrome fetches the page's ~40 modules at once; with a
new connection for each (http.server's HTTP/1.0), a request has failed with
ERR_CONNECTION_RESET, and one failed module stops the page from starting.

    python3 tools/serve.py              # http://localhost:8770/
    python3 tools/serve.py --port 8771
"""

import argparse
import functools
import http.server
from pathlib import Path

WEB = Path(__file__).resolve().parent.parent / "web"


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"   # keep connections open; every response has a length

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()


class Server(http.server.ThreadingHTTPServer):
    request_queue_size = 128   # waiting connections; http.server's is 5


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--port", type=int, default=8770)
    parser.add_argument("--directory", type=Path, default=WEB, help="folder to serve (default: web/)")
    args = parser.parse_args()
    handler = functools.partial(NoCacheHandler, directory=str(args.directory))
    with Server(("127.0.0.1", args.port), handler) as server:
        print(f"Serving {args.directory} at http://localhost:{args.port}/ (Ctrl+C to stop)")
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
