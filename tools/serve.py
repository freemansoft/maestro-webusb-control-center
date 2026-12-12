"""Serve the web app on localhost while you work on it.

The same as `python3 -m http.server --directory web`, except every response says
"Cache-Control: no-cache", so the browser checks each file with the server before using
its cached copy (unchanged files still come back as a quick 304). Plain http.server sends
no caching headers, so Chrome may keep old copies of some modules after files in web/
change; a mix of old and new modules can fail to import, and then app.js never runs and
Connect does nothing.

    python3 tools/serve.py              # http://localhost:8770/
    python3 tools/serve.py --port 8771
"""

import argparse
import functools
import http.server
from pathlib import Path

WEB = Path(__file__).resolve().parent.parent / "web"


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--port", type=int, default=8770)
    parser.add_argument("--directory", type=Path, default=WEB, help="folder to serve (default: web/)")
    args = parser.parse_args()
    handler = functools.partial(NoCacheHandler, directory=str(args.directory))
    with http.server.ThreadingHTTPServer(("127.0.0.1", args.port), handler) as server:
        print(f"Serving {args.directory} at http://localhost:{args.port}/ (Ctrl+C to stop)")
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
