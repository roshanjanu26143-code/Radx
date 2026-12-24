"""A stand-in for Acadamix, only for testing the installers: pairs one gateway and writes down what it reports.
   python fake_cloud.py <file for the last report>"""
import json
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path


class Cloud(BaseHTTPRequestHandler):
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        signed_in = self.headers.get("Authorization") == "Bearer test-token"
        if body["action"] == "pair":
            code, answer = (200, {"token": "test-token", "gateway_id": "g1", "name": "Test computer", "school_id": "TEST"}) if body["code"] == "TEST-CODE" else (400, {"error": "pairing_code_invalid"})
        elif not signed_in:
            code, answer = 401, {"error": "gateway_unauthorised"}
        elif body["action"] == "heartbeat":
            Path(sys.argv[1]).write_text(json.dumps(body["report"]))
            code, answer = 200, {"hash": "h1", "watching": [], "commands": []}
        else:
            code, answer = 200, {"hash": "h1", "cameras": [], "evidence": {}, "timezone": "Asia/Kolkata"}
        data = json.dumps(answer).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *_):
        pass


HTTPServer(("127.0.0.1", 8799), Cloud).serve_forever()
