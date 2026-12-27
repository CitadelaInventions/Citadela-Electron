"""Install the current Contra build as a local Windows sign-in server."""

import filecmp
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
from urllib.request import build_opener, ProxyHandler

from publish_desktop import verify_windows_x64


ROOT = Path(__file__).resolve().parents[1]
ADDRESS = "http://127.0.0.1:8765/v1/health"


def reachable():
    try:
        opener = build_opener(ProxyHandler({}))
        with opener.open(ADDRESS, timeout=1) as response:
            return json.loads(response.read(2048)).get("service") == "Citadela Contra"
    except (OSError, ValueError):
        return False


def install(source):
    if sys.platform != "win32":
        raise RuntimeError("Contra sign-in installation requires Windows.")
    import winreg

    verify_windows_x64(source)
    destination = Path(os.environ["LOCALAPPDATA"]) / "Programs" / "Citadela Contra" / "Citadela Contra.exe"
    destination.parent.mkdir(parents=True, exist_ok=True)
    if not destination.is_file() or not filecmp.cmp(source, destination, shallow=False):
        with tempfile.NamedTemporaryFile(dir=destination.parent, prefix="contra-", delete=False) as file:
            staging = Path(file.name)
        try:
            shutil.copyfile(source, staging)
            staging.replace(destination)
        finally:
            staging.unlink(missing_ok=True)

    if not reachable():
        process = subprocess.Popen([str(destination), "--serve"], cwd=destination.parent,
                                   stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                   creationflags=subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP)
        for _ in range(60):
            if reachable():
                break
            if process.poll() is not None:
                raise RuntimeError("Contra exited before it answered on local port 8765.")
            time.sleep(.25)
        else:
            raise RuntimeError("Contra did not answer on local port 8765.")

    with winreg.CreateKey(winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Run") as startup:
        winreg.SetValueEx(startup, "Citadela Contra", 0, winreg.REG_SZ, f'"{destination}" --serve')
    print(f"Installed {destination}")
    print("Contra is running at http://127.0.0.1:8765 and starts at Windows sign-in.")


if __name__ == "__main__":
    try:
        version = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]
        source = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "release" / f"Citadela Contra {version}.exe"
        install(source.resolve())
    except (OSError, RuntimeError) as error:
        sys.exit(str(error))
