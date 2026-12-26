import json
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "contra"))
import contra
from remote import connection_code, private_route


class ContraTest(unittest.TestCase):
    def test_private_route(self):
        host = "contra.test-tailnet.ts.net"
        listen = f"{host}:443"
        calls = []

        def responder(config):
            def run(*args):
                calls.append(args)
                if args[0] == "status":
                    return json.dumps({"BackendState": "Running", "Self": {"DNSName": host + "."}})
                return json.dumps(config) if args[1] == "status" else ""
            return run

        self.assertEqual(private_route(8765, responder({})), connection_code(host))
        self.assertEqual(calls[-1], ("serve", "--bg", "--https=443", "http://127.0.0.1:8765"))
        with self.assertRaisesRegex(ValueError, "public Funnel"):
            private_route(8765, responder({"AllowFunnel": {listen: True}}))
        with self.assertRaisesRegex(ValueError, "another app"):
            private_route(8765, responder({"Web": {listen: {"Handlers": {"/": {"Path": "C:/other"}}}}}))

    def test_collaboration(self):
        with tempfile.TemporaryDirectory() as folder:
            db = contra.Storage(Path(folder) / "projects.db")
            self.assertFalse(db.admin())
            self.assertTrue(db.admin("fixture-password"))
            self.assertFalse(db.admin("incorrect-password"))
            with contra.make_server("127.0.0.1", 0, db) as host:
                threading.Thread(target=host.serve_forever, daemon=True).start()
                address = f"http://127.0.0.1:{host.server_port}"

                def send(path, method="GET", body=None, token=None, headers=None, raw=False):
                    request = Request(address + path, method=method, data=body, headers=headers or {})
                    if token:
                        request.add_header("Authorization", f"Bearer {token}")
                    with urlopen(request, timeout=5) as reply:
                        data = reply.read()
                        return (int(reply.headers["X-Project-Revision"]), data) if raw else json.loads(data)

                def register(name):
                    return send("/v1/register", "POST", json.dumps({"account": name, "password": "fixture-password"}).encode())["token"]

                try:
                    first, second = register("alice"), register("bob")
                    source = b"PK\x03\x04scratch-fixture"
                    project = send("/v1/projects", "POST", source, first)
                    route = f"/v1/projects/{project['code']}"
                    with self.assertRaises(HTTPError) as forbidden:
                        send(route, token=second)
                    self.assertEqual(forbidden.exception.code, 403)
                    self.assertEqual(send(route + "/join", "POST", b"", second, raw=True), (1, source))
                    revised = source + b" changes"
                    self.assertEqual(send(route, "PUT", revised, second, {"If-Match": "1"})["revision"], 2)
                    self.assertEqual(send(route, token=first, raw=True), (2, revised))
                    with self.assertRaises(HTTPError) as conflict:
                        send(route, "PUT", source, first, {"If-Match": "1"})
                    self.assertEqual(conflict.exception.code, 409)
                    previous = contra.ACCOUNT_QUOTA
                    try:
                        contra.ACCOUNT_QUOTA = len(revised)
                        with self.assertRaises(HTTPError) as quota:
                            send(route, "PUT", revised + b"+", second, {"If-Match": "2"})
                        self.assertEqual(quota.exception.code, 413)
                    finally:
                        contra.ACCOUNT_QUOTA = previous
                    send("/v1/logout", "POST", b"", second)
                    with self.assertRaises(HTTPError) as signed_out:
                        send(route, token=second)
                    self.assertEqual(signed_out.exception.code, 401)
                finally:
                    host.shutdown()


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--fixture":
        storage = contra.Storage(Path(sys.argv[2]))
        with contra.make_server("127.0.0.1", 0, storage) as server:
            print(server.server_port, flush=True)
            server.serve_forever()
    else:
        unittest.main()
