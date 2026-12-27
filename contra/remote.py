"""Pair Contra clients through a private Tailscale Serve route."""

import base64
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import time
import webbrowser


HOST = re.compile(r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.){2,}ts\.net", re.I)
AUTH_URL = re.compile(r"https://login\.tailscale\.com/(?:a/|f/serve\?)[A-Za-z0-9_?=.%&/-]+")
HIDDEN = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def connection_code(host):
    if not HOST.fullmatch(host) or len(host) > 190:
        raise ValueError("Enable MagicDNS for this computer in Tailscale.")
    return "CT1." + base64.urlsafe_b64encode(host.lower().encode("ascii")).decode("ascii").rstrip("=")


def executable():
    if os.name == "nt":
        for folder in (os.environ.get("ProgramFiles"), os.environ.get("ProgramFiles(x86)")):
            if folder:
                candidate = Path(folder) / "Tailscale" / "tailscale.exe"
                if candidate.is_file():
                    return str(candidate)
    candidate = shutil.which("tailscale")
    if candidate:
        return candidate
    raise ValueError("Install Tailscale on the host and sign in first.")


def run_tailscale(cli, *args):
    outcome = subprocess.run([cli, *args], capture_output=True, text=True, timeout=30, creationflags=HIDDEN)
    if outcome.returncode:
        raise ValueError((outcome.stderr or outcome.stdout or "Tailscale could not set up remote access.").strip()[:900])
    return outcome.stdout


def install_tailscale(report):
    try:
        return executable()
    except ValueError:
        winget = shutil.which("winget")
        if not winget:
            webbrowser.open("https://tailscale.com/download/windows")
            raise ValueError("Install Tailscale in the opened browser, then run Remote Setup again.")
    report("Installing Tailscale through Windows Package Manager…")
    outcome = subprocess.run([winget, "install", "--id", "Tailscale.Tailscale", "--exact", "--source", "winget",
                              "--silent", "--no-upgrade", "--accept-package-agreements", "--accept-source-agreements",
                              "--disable-interactivity"], creationflags=HIDDEN, capture_output=True, timeout=240, text=True)
    try:
        return executable()
    except ValueError as error:
        detail = "If Windows requested elevation, approve the installer and run setup again."
        raise ValueError(f"Tailscale installation did not finish. {detail} (code {outcome.returncode})") from error


def sign_in(cli, report):
    status = subprocess.run([cli, "status", "--json"], capture_output=True, text=True, timeout=20, creationflags=HIDDEN)
    try:
        state = json.loads(status.stdout).get("BackendState")
    except (ValueError, AttributeError):
        state = ""
    if state == "Running":
        return
    report("Approve the Tailscale sign-in in your browser when prompted…")
    with subprocess.Popen([cli, "up", "--timeout=300s"], stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                          text=True, creationflags=HIDDEN) as login:
        opened = set()
        for line in login.stdout:
            match = AUTH_URL.search(line)
            if match and match[0] not in opened:
                opened.add(match[0])
                webbrowser.open(match[0])
        if login.wait():
            raise ValueError("Tailscale is not connected. Finish signing in and run Remote Setup again.")


def setup_remote(port, report):
    cli = install_tailscale(report)
    sign_in(cli, report)
    def run(*args):
        return run_tailscale(cli, *args)
    report("Configuring private Tailscale Serve…")
    try:
        return private_route(port, run)
    except ValueError as error:
        approval = AUTH_URL.search(str(error))
        if not approval:
            raise
        webbrowser.open(approval[0])
        report("Approve private HTTPS sharing in Tailscale. Setup will continue when approval is complete.")
        for _ in range(24):
            time.sleep(5)
            try:
                return private_route(port, run)
            except ValueError as pending:
                if not AUTH_URL.search(str(pending)):
                    raise
        raise ValueError("Private HTTPS sharing is awaiting tailnet approval. Approve it, then run setup again.")


def private_route(port, run=None):
    if not isinstance(port, int) or not 1 <= port <= 65535:
        raise ValueError("Start a local Contra server first.")
    if run is None:
        cli = executable()

        def run(*args):
            return run_tailscale(cli, *args)
    node = json.loads(run("status", "--json"))
    if node.get("BackendState") != "Running":
        raise ValueError("Sign in to Tailscale on the host before enabling remote access.")
    host = str((node.get("Self") or {}).get("DNSName", "")).rstrip(".").lower()
    invite = connection_code(host)
    server = f"{host}:443"
    target = f"http://127.0.0.1:{port}"
    config = json.loads(run("serve", "status", "--json") or "{}") or {}
    if (config.get("AllowFunnel") or {}).get(server):
        raise ValueError("This host has a public Funnel on HTTPS port 443. Contra needs a private Serve route.")
    existing = ((config.get("Web") or {}).get(server) or {}).get("Handlers", {}).get("/")
    if existing is not None and existing.get("Proxy", "").rstrip("/") != target:
        raise ValueError("Tailscale HTTPS is already serving another app on this host.")
    if existing is None:
        run("serve", "--bg", "--https=443", target)
    return invite
