"""Copy the packaged Citadela Electron portable app to the Windows desktop."""

import ctypes
import json
from pathlib import Path
import shutil
import struct
import sys
import tempfile
import time


ROOT = Path(__file__).resolve().parents[1]
CSIDL_DESKTOPDIRECTORY = 0x0010


def verify_windows_x64(exe):
    with exe.open("rb") as file:
        if file.read(2) != b"MZ":
            raise RuntimeError(f"{exe.name} has an invalid Windows executable header.")
        file.seek(0x3C)
        file.seek(int.from_bytes(file.read(4), "little"))
        if file.read(6) != b"PE\0\0" + struct.pack("<H", 0x8664):
            raise RuntimeError(f"{exe.name} is not a Windows x64 executable.")


def desktop_directory():
    if sys.platform != "win32":
        raise RuntimeError("Desktop publishing requires Windows.")
    folder = ctypes.create_unicode_buffer(260)
    result = ctypes.windll.shell32.SHGetFolderPathW(None, CSIDL_DESKTOPDIRECTORY, None, 0, folder)
    if result != 0:
        raise RuntimeError(f"Windows could not locate the desktop (0x{result & 0xFFFFFFFF:08X}).")
    return Path(folder.value)


def publish_portable(portable):
    desktop = desktop_directory()
    destination = desktop / "Citadela Electron.exe"
    staged = None
    try:
        with portable.open("rb") as source:
            if source.read(2) != b"MZ":
                raise RuntimeError(f"{portable.name} is not a Windows executable.")
            source.seek(0)
            with tempfile.NamedTemporaryFile(dir=desktop, prefix="citadela-", suffix=".tmp",
                                             delete=False) as copy:
                staged = Path(copy.name)
                shutil.copyfileobj(source, copy)
        deadline = time.monotonic() + 10
        while True:
            try:
                staged.replace(destination)
                break
            except PermissionError as error:
                if not destination.is_file() or error.winerror not in (5, 32):
                    raise
                if time.monotonic() >= deadline:
                    raise RuntimeError(f"Windows has locked {destination.name}. Close it and retry desktop publishing.") from error
                time.sleep(.5)
    finally:
        if staged is not None:
            staged.unlink(missing_ok=True)
    return destination


if __name__ == "__main__":
    try:
        package = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
        name = package["build"]["productName"]
        version = package["version"]
        destination = publish_portable(ROOT / "release" / f"{name} {version}.exe")
        print(f"Copied to {destination}")
    except (OSError, RuntimeError) as error:
        sys.exit(str(error))
