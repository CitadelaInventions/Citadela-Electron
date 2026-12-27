"""Build and smoke-test the standalone Windows 11 Citadela Contra server."""

import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import venv

from publish_desktop import desktop_directory, verify_windows_x64

ROOT = Path(__file__).resolve().parents[1]


def build():
    if sys.platform != "win32":
        raise RuntimeError("Citadela Contra release packaging requires Windows.")
    base = Path(os.environ["LOCALAPPDATA"]) / "CitadelaBuild" / "contra-tools"
    python = base / "Scripts" / "python.exe"
    if importlib.util.find_spec("PyInstaller"):
        python = Path(sys.executable)
    elif not python.is_file():
        venv.EnvBuilder(with_pip=True).create(base)
    if subprocess.run([python, "-c", "import PyInstaller"], capture_output=True).returncode:
        subprocess.run([python, "-m", "pip", "install", "--disable-pip-version-check", "PyInstaller==6.22.3"], check=True)
    version = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]
    release = ROOT / "release"
    release.mkdir(exist_ok=True)
    for product, entry in (("Citadela Contra", "contra.py"), ("Citadela Contra Remote Setup", "remote_setup.py")):
        name = f"{product} {version}"
        with tempfile.TemporaryDirectory(prefix="citadela-contra-") as work:
            subprocess.run([python, "-m", "PyInstaller", "--noconfirm", "--windowed", "--onefile", "--noupx",
                            "--name", name, "--icon", ROOT / "assets" / "icon.ico", "--specpath", work,
                            "--workpath", Path(work) / "work", "--distpath", release,
                            ROOT / "contra" / entry], cwd=ROOT, check=True)
        executable = release / f"{name}.exe"
        verify_windows_x64(executable)
        subprocess.run([executable, "--self-test"], check=True, timeout=60)
        publish_contra(executable, desktop_directory() / f"{product}.exe")


def publish_contra(executable, destination):
    with tempfile.NamedTemporaryFile(dir=destination.parent, prefix="citadela-contra-", suffix=".tmp", delete=False) as copy:
        temporary = Path(copy.name)
    try:
        shutil.copyfile(executable, temporary)
        try:
            temporary.replace(destination)
        except PermissionError:
            destination = destination.with_name(executable.name)
            temporary.replace(destination)
    finally:
        temporary.unlink(missing_ok=True)
    print(f"Copied to {destination}", flush=True)


if __name__ == "__main__":
    build()
