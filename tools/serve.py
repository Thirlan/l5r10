#!/usr/bin/env python3
"""Serve the site locally at the same path as GitHub Pages."""

from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit


SITE_PREFIX = "/l5r10/"
SITE_DIRECTORY = Path(__file__).resolve().parent.parent / "docs"


class SiteHandler(SimpleHTTPRequestHandler):
    def send_head(self):
        if not urlsplit(self.path).path.startswith(SITE_PREFIX):
            self.send_error(404, "Use /l5r10/ to access the site")
            return None
        return super().send_head()

    def translate_path(self, path):
        return super().translate_path(path[len(SITE_PREFIX) - 1 :])


if __name__ == "__main__":
    handler = partial(SiteHandler, directory=str(SITE_DIRECTORY))
    with ThreadingHTTPServer(("127.0.0.1", 8000), handler) as server:
        print("Open http://127.0.0.1:8000/l5r10/", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            print("\nServer stopped.")
