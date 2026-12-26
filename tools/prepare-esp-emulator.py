"""Install the pinned Espressif WASM runtime and its license for Windows builds."""

import argparse
import hashlib
import io
from pathlib import Path
import tarfile
from urllib.request import urlopen


ROOT = Path(__file__).resolve().parents[1]
VERSION = "1.6.0"
ARCHIVE = f"esp-emu-{VERSION}-wasm"
SHA256 = "781d255ed43d25341c14ee420b4c8ee2d0d80e7c4a7a2287e4abdbd0567e568b"
RUNTIME = {
    "pkg/esp_emu.js": "esp_emu.mjs",
    "pkg/esp_emu_bg.wasm": "esp_emu_bg.wasm",
    "pkg/LICENSE": "LICENSE",
    "vendor/esp_cosim_pb.js": "esp_cosim_pb.mjs",
}
FIXTURES = {"_adc_fw.bin": "adc-c3.bin", "_servo_fw.bin": "servo-c3.bin"}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--fixtures", action="store_true", help="Prepare Espressif test firmware for local checks")
    args = parser.parse_args()
    runtime = ROOT / "build" / "esp-emulator"
    fixtures = ROOT / "build" / "esp-fixtures"
    files = {source: runtime / target for source, target in RUNTIME.items()}
    if args.fixtures:
        files.update({source: fixtures / target for source, target in FIXTURES.items()})
    marker = runtime / "version.txt"
    if marker.is_file() and marker.read_text().strip() == VERSION and all(p.is_file() for p in files.values()):
        return
    with urlopen(f"https://github.com/espressif/esp-emulator/releases/download/v{VERSION}/{ARCHIVE}.tar.gz", timeout=60) as response:
        contents = response.read(16 * 1024 * 1024)
    if hashlib.sha256(contents).hexdigest() != SHA256:
        raise RuntimeError("The Espressif emulator download failed SHA-256 verification.")
    with tarfile.open(fileobj=io.BytesIO(contents), mode="r:gz") as archive:
        for source, target in files.items():
            member = archive.getmember(f"{ARCHIVE}/www/{source}")
            if not member.isfile():
                raise RuntimeError(f"Unexpected emulator archive entry {source}.")
            target.parent.mkdir(parents=True, exist_ok=True)
            with archive.extractfile(member) as file:
                target.write_bytes(file.read())
    marker.write_text(VERSION + "\n")
    print(f"Prepared Espressif esp-emu {VERSION}.")


if __name__ == "__main__":
    main()
