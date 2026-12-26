"""Pair Contra clients through a private Tailscale Serve route."""

import base64
import json
import os
from pathlib import Path
import re
import shutil
import subprocess


HOST = re.compile(r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.){2,}ts\.net", re.I)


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


def private_route(port, run=None):
    if not isinstance(port, int) or not 1 <= port <= 65535:
        raise ValueError("Start a local Contra server first.")
    if run is None:
        cli = executable()

        def run(*args):
            outcome = subprocess.run([cli, *args], capture_output=True, text=True, timeout=30,
                                     creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            if outcome.returncode:
                raise ValueError((outcome.stderr or outcome.stdout or "Tailscale could not set up remote access.").strip()[:300])
            return outcome.stdout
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
