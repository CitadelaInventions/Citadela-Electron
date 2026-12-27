"""Citadela Contra desktop host and versioned CI2E project API."""

import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
import ssl
import subprocess
import threading
import time
import sys
import tempfile
import tkinter as tk
from collections import defaultdict, deque
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tkinter import filedialog, messagebox, simpledialog, ttk
from urllib.parse import unquote
from urllib.request import urlopen
from remote import private_route, setup_remote

ARCHIVE_LIMIT = 64 * 1024**2
ACCOUNT_QUOTA = 5_000_000_000
DATABASE = Path(os.environ.get("LOCALAPPDATA", Path.home())) / "Citadela Contra" / "projects.sqlite3"
LOCAL_CONNECTION = DATABASE.with_name("connection.json")
LOCAL_PORT = 8765
USER = re.compile(r"[a-z0-9][a-z0-9_.-]{2,39}")
PROJECT = re.compile(r"/v1/projects/([\w-]{16})(/join)?", re.ASCII)


class APIError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def password_hash(password, salt):
    return hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=2, dklen=32)


class Storage:
    def __init__(self, filename=DATABASE):
        self.filename = Path(filename)
        self.filename.parent.mkdir(parents=True, exist_ok=True)
        with self.connect() as db:
            db.execute("PRAGMA journal_mode=WAL")
            db.executescript("""
                CREATE TABLE IF NOT EXISTS setup (id INTEGER PRIMARY KEY, salt BLOB, verifier BLOB);
                CREATE TABLE IF NOT EXISTS accounts (name TEXT PRIMARY KEY, salt BLOB, verifier BLOB);
                CREATE TABLE IF NOT EXISTS sessions (key BLOB PRIMARY KEY, account TEXT REFERENCES accounts(name), expires INTEGER);
                CREATE TABLE IF NOT EXISTS projects (
                    code TEXT PRIMARY KEY, owner TEXT REFERENCES accounts(name), title TEXT, revision INTEGER, content BLOB);
                CREATE INDEX IF NOT EXISTS projects_owner ON projects(owner);
                CREATE TABLE IF NOT EXISTS members (
                    code TEXT REFERENCES projects(code), account TEXT REFERENCES accounts(name), PRIMARY KEY(code, account));
            """)

    @contextmanager
    def connect(self, write=False):
        db = sqlite3.connect(self.filename, timeout=15)
        try:
            db.execute("PRAGMA foreign_keys=ON")
            if write:
                db.execute("BEGIN IMMEDIATE")
            with db:
                yield db
        finally:
            db.close()

    def admin(self, password=None):
        with self.connect(write=password is not None) as db:
            row = db.execute("SELECT salt, verifier FROM setup WHERE id=1").fetchone()
            if password is None:
                return row is not None
            if row:
                return hmac.compare_digest(password_hash(password, row[0]), row[1])
            if not 10 <= len(password) <= 256:
                raise ValueError("Use a setup password of 10 to 256 characters.")
            salt = secrets.token_bytes(16)
            db.execute("INSERT INTO setup VALUES (1, ?, ?)", (salt, password_hash(password, salt)))
            return True

    def authenticate(self, account, password, register):
        name = account.strip().lower() if isinstance(account, str) else ""
        if not USER.fullmatch(name) or not isinstance(password, str) or not 10 <= len(password) <= 256:
            raise APIError(400, "Use a 3–40 character account name and a 10–256 character password.")
        if register:
            salt = secrets.token_bytes(16)
            verifier = password_hash(password, salt)
            with self.connect(write=True) as db:
                if db.execute("SELECT 1 FROM accounts WHERE name=?", (name,)).fetchone():
                    raise APIError(409, "That account is already registered.")
                db.execute("INSERT INTO accounts VALUES (?, ?, ?)", (name, salt, verifier))
        else:
            with self.connect() as db:
                row = db.execute("SELECT salt, verifier FROM accounts WHERE name=?", (name,)).fetchone()
            computed = password_hash(password, row[0] if row else b"contra-login-mask")
            if not row or not hmac.compare_digest(computed, row[1]):
                raise APIError(401, "Account or password is incorrect.")
        token = secrets.token_urlsafe(32)
        with self.connect(write=True) as db:
            now = int(time.time())
            db.execute("DELETE FROM sessions WHERE expires<=?", (now,))
            db.execute("INSERT INTO sessions VALUES (?, ?, ?)", (self.token_id(token), name, now + 86400))
        return {"account": name, "token": token}

    @staticmethod
    def token_id(token):
        return hashlib.sha256(token.encode()).digest()

    def account(self, header):
        token = header.removeprefix("Bearer ")
        if not header.startswith("Bearer ") or not re.fullmatch(r"[\w-]{43}", token, re.ASCII):
            raise APIError(401, "Sign in to Contra.")
        with self.connect() as db:
            row = db.execute("SELECT account FROM sessions WHERE key=? AND expires>?",
                             (self.token_id(token), int(time.time()))).fetchone()
        if not row:
            raise APIError(401, "Your Contra session expired. Sign in again.")
        return row[0]

    def logout(self, header):
        self.account(header)
        with self.connect(write=True) as db:
            db.execute("DELETE FROM sessions WHERE key=?", (self.token_id(header.removeprefix("Bearer ")),))

    def project(self, account, action, code=None, title="", revision=None, content=None):
        with self.connect(write=action != "pull") as db:
            if action == "create":
                code = secrets.token_urlsafe(12)
                self.check_quota(db, account, len(content))
                db.execute("INSERT INTO projects VALUES (?, ?, ?, 1, ?)", (code, account, title, content))
                db.execute("INSERT INTO members VALUES (?, ?)", (code, account))
                return {"code": code, "revision": 1}
            head = db.execute("SELECT owner, revision, length(content) FROM projects WHERE code=?", (code,)).fetchone()
            if not head:
                raise APIError(404, "Project code was not found.")
            if action == "join":
                db.execute("INSERT OR IGNORE INTO members VALUES (?, ?)", (code, account))
            elif not db.execute("SELECT 1 FROM members WHERE code=? AND account=?", (code, account)).fetchone():
                raise APIError(403, "Join the project before opening it.")
            owner, current, previous_size = head
            if action == "push":
                if str(current) != revision:
                    raise APIError(409, "A collaborator pushed a newer revision. Save a CI2E copy of your edits before pulling.")
                self.check_quota(db, owner, len(content) - previous_size)
                db.execute("UPDATE projects SET revision=revision+1, content=? WHERE code=?", (content, code))
                return {"code": code, "revision": current + 1}
            snapshot = db.execute("SELECT revision, content FROM projects WHERE code=?", (code,)).fetchone()
            return snapshot

    @staticmethod
    def check_quota(db, owner, incoming):
        size = db.execute("SELECT coalesce(sum(length(content)), 0) FROM projects WHERE owner=?", (owner,)).fetchone()[0]
        if size + incoming > ACCOUNT_QUOTA:
            raise APIError(413, "This account's 5 GB storage allowance is full.")


class ContraServer(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, address, storage):
        super().__init__(address, Handler)
        self.storage = storage
        self.rate = defaultdict(deque)
        self.rate_lock = threading.Lock()

    def limit_auth(self, address):
        now = time.monotonic()
        with self.rate_lock:
            if address not in self.rate and len(self.rate) >= 1024:
                self.rate = defaultdict(deque, {key: values for key, values in self.rate.items() if values[-1] > now - 60})
                if len(self.rate) >= 1024:
                    raise APIError(429, "Retry in one minute.")
            attempts = self.rate[address]
            while attempts and attempts[0] < now - 60:
                attempts.popleft()
            if len(attempts) >= 10:
                raise APIError(429, "Too many sign-in attempts. Retry in one minute.")
            attempts.append(now)


class Handler(BaseHTTPRequestHandler):
    server_version = "CitadelaContra/1"
    timeout = 20

    def log_message(self, fmt, *args):
        pass

    def reply(self, status, content, revision=None):
        if revision is None:
            content = json.dumps(content).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json" if revision is None else "application/octet-stream")
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-store")
        if revision is not None:
            self.send_header("X-Project-Revision", str(revision))
        self.end_headers()
        self.wfile.write(content)

    def read_body(self, limit):
        raw_size = self.headers.get("Content-Length", "")
        if not raw_size.isdecimal() or len(raw_size) > 10:
            raise APIError(411, "Content length is required.")
        size = int(raw_size)
        if not 0 < size <= limit:
            raise APIError(413, "Request exceeds the upload limit.")
        data = self.rfile.read(size)
        if len(data) != size:
            raise APIError(400, "Upload ended early.")
        return data

    def archive(self):
        data = self.read_body(ARCHIVE_LIMIT)
        if not data.startswith(b"PK\x03\x04"):
            raise APIError(400, "Upload a CI2E project archive.")
        return data

    def run(self):
        try:
            self.route()
        except APIError as error:
            self.reply(error.status, {"error": str(error)})
        except (json.JSONDecodeError, UnicodeError, AttributeError):
            self.reply(400, {"error": "Invalid request."})
        except (ConnectionError, TimeoutError):
            pass
        except sqlite3.Error:
            self.reply(503, {"error": "Contra storage is busy or unavailable."})

    do_GET = do_POST = do_PUT = run

    def route(self):
        route = self.path
        if route == "/v1/health" and self.command == "GET":
            self.reply(200, {"service": "Citadela Contra", "version": 1})
            return
        if route in ("/v1/login", "/v1/register") and self.command == "POST":
            self.server.limit_auth(self.client_address[0])
            data = json.loads(self.read_body(2500))
            if not isinstance(data, dict):
                raise APIError(400, "Invalid account details.")
            self.reply(200, self.server.storage.authenticate(data.get("account"), data.get("password"), route.endswith("register")))
            return
        if route == "/v1/logout" and self.command == "POST":
            self.server.storage.logout(self.headers.get("Authorization", ""))
            self.reply(200, {"signedOut": True})
            return
        project = PROJECT.fullmatch(route)
        if route != "/v1/projects" and not project:
            raise APIError(404, "No such Contra endpoint.")
        storage = self.server.storage
        account = storage.account(self.headers.get("Authorization", ""))
        if route == "/v1/projects" and self.command == "POST":
            title = unquote(self.headers.get("X-Project-Title", ""))[:100]
            self.reply(201, storage.project(account, "create", title=title, content=self.archive()))
        elif project and self.command == ("POST" if project[2] else "GET"):
            revision, content = storage.project(account, "join" if project[2] else "pull", code=project[1])
            self.reply(200, content, revision)
        elif project and not project[2] and self.command == "PUT":
            self.reply(200, storage.project(account, "push", code=project[1],
                                           revision=self.headers.get("If-Match"), content=self.archive()))
        else:
            raise APIError(405, "This request method is unavailable.")


def make_server(host, port, db, cert="", key=""):
    remote = host not in ("127.0.0.1", "localhost")
    if remote and not (cert and key):
        raise ValueError("A LAN or internet listener requires a TLS certificate and key.")
    context = None
    if cert or key:
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.minimum_version = ssl.TLSVersion.TLSv1_2
        context.load_cert_chain(cert, key)
    server = ContraServer((host, port), db)
    if context is not None:
        server.socket = context.wrap_socket(server.socket, server_side=True)
    return server


def advertise_local_server(port):
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=LOCAL_CONNECTION.parent,
                                     prefix="connection-", suffix=".tmp", delete=False) as file:
        temporary = Path(file.name)
        json.dump({"port": port}, file)
    try:
        temporary.replace(LOCAL_CONNECTION)
    finally:
        temporary.unlink(missing_ok=True)


def serve_local():
    """Run the same account-protected API for the signed-in Windows user."""
    try:
        with make_server("127.0.0.1", LOCAL_PORT, Storage()) as server:
            advertise_local_server(server.server_port)
            server.serve_forever()
    except OSError as error:
        DATABASE.with_name("server-error.log").write_text(str(error), encoding="utf-8")
        raise


def desktop(auto_setup=False):
    root = tk.Tk()
    root.title("Citadela Contra Remote Setup" if auto_setup else "Citadela Contra")
    root.geometry("525x405")
    root.configure(padx=22, pady=16, background="#e8f4f1")
    root.withdraw()
    storage = Storage()
    setup = not storage.admin()
    while True:
        password = simpledialog.askstring("Citadela Contra", "Choose a setup password" if setup else "Enter the setup password", show="•", parent=root)
        if password is None:
            root.destroy()
            return
        try:
            if storage.admin(password):
                break
            messagebox.showerror("Citadela Contra", "Setup password is incorrect.", parent=root)
        except ValueError as error:
            messagebox.showerror("Citadela Contra", str(error), parent=root)
    root.deiconify()
    ttk.Label(root, text="Contra Remote Setup" if auto_setup else "Citadela Contra",
              font=("Segoe UI", 20, "bold")).pack(anchor="w", pady=(0, 10))
    form = ttk.Frame(root)
    form.pack(fill="x")
    form.columnconfigure(1, weight=1)
    fields = {}
    for row, (label, default) in enumerate((("Listen address", "127.0.0.1"), ("Port", str(LOCAL_PORT)), ("TLS certificate", ""), ("TLS key", ""))):
        value = fields[label] = tk.StringVar(value=default)
        ttk.Label(form, text=label).grid(row=row, column=0, sticky="w", pady=4)
        ttk.Entry(form, textvariable=value).grid(row=row, column=1, sticky="ew", padx=8)
        if row >= 2:
            def choose(field=value):
                filename = filedialog.askopenfilename(parent=root)
                if filename:
                    field.set(filename)
            ttk.Button(form, text="Browse", command=choose).grid(row=row, column=2)
    status = tk.StringVar(value="Server stopped · 5 GB per account")
    invite = tk.StringVar()
    server = None
    existing_port = None

    def stop():
        nonlocal server, existing_port
        if server:
            server.shutdown()
            server.server_close()
            server = None
        existing_port = None
        status.set("Server stopped · 5 GB per account")
        invite.set("")

    def start():
        nonlocal server, existing_port
        if server:
            return
        try:
            host = fields["Listen address"].get().strip()
            cert, key = fields["TLS certificate"].get(), fields["TLS key"].get()
            server = make_server(host, int(fields["Port"].get()), storage, cert, key)
            threading.Thread(target=server.serve_forever, daemon=True).start()
            status.set(f"{'https' if cert else 'http'}://{host}:{server.server_port} · accepting connections")
            if host in ("127.0.0.1", "localhost") and not cert:
                advertise_local_server(server.server_port)
        except (ValueError, OSError) as error:
            status.set(str(error))
            if auto_setup and fields["Listen address"].get().strip() == "127.0.0.1":
                try:
                    port = int(fields["Port"].get())
                    with urlopen(f"http://127.0.0.1:{port}/v1/health", timeout=2) as reply:
                        if json.loads(reply.read(2048)).get("service") == "Citadela Contra":
                            existing_port = port
                except (ValueError, OSError):
                    pass

    def share():
        port = server.server_port if server and server.server_address[0] == "127.0.0.1" else existing_port
        if not port or fields["TLS certificate"].get():
            status.set("Start Contra on 127.0.0.1 without a custom certificate before pairing Tailscale.")
            return
        current = server
        remote_button.state(["disabled"])
        status.set("Setting up a private Tailscale route…")

        def completed(code, message):
            remote_button.state(["!disabled"])
            if server is not current or (not server and existing_port != port):
                return
            invite.set(code)
            status.set(message)

        def configure():
            try:
                code = (setup_remote(port, lambda message: root.after(0, status.set, message))
                        if auto_setup else private_route(port))
            except (ValueError, OSError, subprocess.SubprocessError) as error:
                root.after(0, completed, "", str(error))
                return
            root.after(0, completed, code, "Remote access is ready for Tailscale members with access to this host.")

        threading.Thread(target=configure, daemon=True).start()

    def copy_invite():
        if invite.get():
            root.clipboard_clear()
            root.clipboard_append(invite.get())
            status.set("Connection code copied. Send it to your collaborators.")

    actions = ttk.Frame(root)
    actions.pack(anchor="w", pady=12)
    ttk.Button(actions, text="Start server", command=start).pack(side="left", padx=(0, 8))
    ttk.Button(actions, text="Stop", command=stop).pack(side="left")
    remote_button = ttk.Button(actions, text="Retry remote setup" if auto_setup else "Enable private remote access", command=share)
    remote_button.pack(side="left", padx=8)
    pairing = ttk.Frame(root)
    pairing.pack(fill="x", pady=(0, 10))
    ttk.Entry(pairing, textvariable=invite, state="readonly").pack(side="left", expand=True, fill="x", padx=(0, 8))
    ttk.Button(pairing, text="Copy code", command=copy_invite).pack(side="right")
    ttk.Label(root, textvariable=status, wraplength=420).pack(anchor="w")
    if auto_setup:
        def begin():
            start()
            if server or existing_port:
                share()
        root.after(200, begin)
    root.protocol("WM_DELETE_WINDOW", lambda: (stop(), root.destroy()))
    root.mainloop()


def run_app(auto_setup=False):
    if "--self-test" in sys.argv:
        with tempfile.TemporaryDirectory() as folder:
            fixture = Storage(Path(folder) / "smoke.sqlite3")
            with make_server("127.0.0.1", 0, fixture) as test_server:
                assert test_server.server_port
    elif "--serve" in sys.argv and not auto_setup:
        serve_local()
    else:
        desktop(auto_setup)


if __name__ == "__main__":
    run_app()
