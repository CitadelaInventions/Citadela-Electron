"""Run Citadela's existing checks and Windows release build from one command."""

import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time

from publish_desktop import publish_portable, verify_windows_x64
from publish_github import publish_if_enabled


ROOT = Path(__file__).resolve().parents[1]
RELEASE = ROOT / "release"
PACKAGED_APP = RELEASE / "win-unpacked" / "Citadela Electron.exe"
WATCH_DIRECTORIES = ("src", "electron", "assets", "contra")
WATCH_FILES = ("package.json", "package-lock.json", "vite.config.js", ".nvmrc")


def run_step(label, command):
    started = time.monotonic()
    print(f"Running {label}...", flush=True)
    with tempfile.TemporaryFile() as output:
        result = subprocess.run(command, cwd=ROOT, stdout=output, stderr=subprocess.STDOUT)
        if result.returncode:
            output.seek(max(0, output.tell() - 8000))
            print(output.read().decode("utf-8", errors="replace").strip(), file=sys.stderr)
            raise RuntimeError(f"{label} failed (exit {result.returncode}).")
    print(f"PASS {label} ({time.monotonic() - started:.1f}s)", flush=True)


def ensure_dependencies(npm):
    lock = ROOT / "package-lock.json"
    installed_lock = ROOT / "node_modules" / ".package-lock.json"
    electron = ROOT / "node_modules" / "electron" / "dist" / "electron.exe"
    if (not electron.is_file() or not installed_lock.is_file()
            or installed_lock.stat().st_mtime_ns < lock.stat().st_mtime_ns):
        run_step("Windows dependency install", [npm, "ci", "--no-audit", "--no-fund"])


def run_tests(npm, node, suite):
    if suite == "quick":
        run_step("Windows update, package integrity and local AI setup tests", [node, "tools/windows-maintenance.test.cjs"])
        run_step("Citadela IDE and ESP GPIO simulation", [node, "tools/citadela-ide.test.mjs"])
        run_step("model, AI pipeline and PCB logic tests", [npm, "run", "test:models"])
        run_step("CNC toolpath and G-code tests", [node, "tools/cnc.test.mjs"])
        run_step("CNC controller protocol tests", [node, "tools/cnc-controller.test.cjs"])
        run_step("CNC live sender protocol tests", [node, "tools/cnc-job.test.cjs"])
        run_step("Optical mill alignment and image checks", [node, "tools/optical-mill.test.mjs"])
        run_step("CNC designer and artwork tests", [node, "tools/cnc-design.test.mjs"])
        run_step("Gerber and native PCB import tests", [node, "tools/pcb-cam-import.test.mjs"])
        run_step("Editable native PCB and CNC transfer tests", [node, "tools/pcb-native-edit.test.mjs"])
        run_step("PCB package and lead alignment tests", [node, "tools/pcb-component-model.test.mjs"])
        run_step("Component tutorials and terminal labels", [node, "tools/tutorials.test.mjs"])
        run_step("electromagnetism tests", [npm, "run", "test:field"])
    elif suite == "maintenance":
        run_step("Windows update, package integrity and local AI setup tests", [node, "tools/windows-maintenance.test.cjs"])
    elif suite == "ide":
        run_step("Citadela IDE and ESP GPIO simulation", [node, "tools/citadela-ide.test.mjs"])
        run_step("Citadela IDE interface build", [npm, "run", "build"])
        run_step("Citadela IDE interface and Arduino CLI integration", [node, "tools/citadela-ide-ui.mjs"])
    elif suite == "browser":
        run_step("Browser interface build", [npm, "run", "build"])
        run_step("In-app browser tabs, shortcuts and workspace transfers", [node, "tools/workspace-browser-ui.mjs"])
    elif suite == "documentation":
        run_step("Documentation interface build", [npm, "run", "build"])
        run_step("Documentation captures, exports, AI draft and project previews", [node, "tools/documentation-ui.mjs"])
    elif suite == "phone":
        run_step("Large mesh archives and sculpt math", [node, "tools/mesh-cap.test.mjs"])
        run_step("Phone workspace interface build", [npm, "run", "build"])
        run_step("Phone pairing, touch, reminders, stress and sculpt UI", [node, "tools/phone-workbench-ui.mjs"])
    elif suite == "labs":
        run_step("Water flow and thermal solver checks", [node, "tools/physical-lab.test.mjs"])
        run_step("Physics interface build", [npm, "run", "build"])
        for label, script in (("Liquidity and Heat dissipation", "physical-lab-ui"),
                              ("Phone landscape dashboard and photo upload", "phone-workbench-ui"),
                              ("Project draft recovery", "project-home-ui"),
                              ("Page, link and editing browser wheel", "workspace-browser-ui")):
            run_step(label, [node, f"tools/{script}.mjs"])
    elif suite == "workflow-lan":
        run_step("Room votes, permissions, manufacturing lock and attachments", [node, "tools/workflow-rooms.test.cjs"])
        run_step("Water volume conservation and thermal solver checks", [node, "tools/physical-lab.test.mjs"])
        run_step("Citadela workbench and browser frontend build", [npm, "run", "build"])
        for label, script in (("LAN access and independent browser workspaces", "workflow-lan-ui"),
                              ("Options layout and workbench sidebars", "workbench-layout-ui"),
                              ("Tank, tracer count and Heat dissipation", "physical-lab-ui"),
                              ("Project Phone Access", "phone-workbench-ui")):
            run_step(label, [node, f"tools/{script}.mjs"])
    elif suite == "studio":
        run_step("Project archive, mechanical, aerodynamic and Python logic", [node, "tools/studio.test.mjs"])
        run_step("Engineering constraints and exact STEP round-trip", [node, "tools/exact-cad.test.mjs"])
        run_step("Contra collaboration, access and account quota", [sys.executable, "tools/contra_test.py"])
        run_step("Studio interface build", [npm, "run", "build"])
        run_step("Citadela studio UI checks", [node, "tools/studio-ui.mjs"])
        run_step("Project homepage, File Manager and recent projects", [node, "tools/project-home-ui.mjs"])
        run_step("In-app browser tabs and persistent session", [node, "tools/workspace-browser-ui.mjs"])
    elif suite == "project-builder":
        run_step("Workbench command guide, dimmer recovery and enclosure", [node, "tools/project-builder-guide.test.mjs"])
        run_step("Heart LED panel, enclosure fit and builder recovery", [node, "tools/project-builder-light-panel.test.mjs"])
        run_step("Arduino toolchain preparation", [npm, "run", "prepare:arduino"])
        run_step("Potentiometer fan simulation, independent casing and Engineering commands", [node, "tools/project-builder-fan.test.mjs"])
        run_step("Motorized curtain firmware, PCB and full assembly travel", [node, "tools/project-builder-curtain.test.mjs"])
        run_step("Engineering rail physics and exact CAD", [node, "tools/exact-cad.test.mjs"])
        run_step("Project Builder interface build", [npm, "run", "build"])
        run_step("Project Builder preview, checks, approval and revision", [node, "tools/project-builder-ui.mjs"])
    elif suite == "assembly":
        run_step("Assembly electrical and rigid-body tests", [node, "tools/assembly.test.mjs"])
        run_step("3D Assembly Core interface build", [npm, "run", "build"])
        run_step("3D Assembly Core and compiled Arduino drive", [node, "tools/assembly-ui.mjs"])
    elif suite == "workbench":
        run_step("3018-PRO mechanics and studio geometry", [node, "tools/studio.test.mjs"])
        run_step("Workbench interface build", [npm, "run", "build"])
        run_step("Workbench cards and vertical Tutorials", [node, "tools/workbench-layout-ui.mjs"])
    elif suite == "esp":
        run_step("Espressif emulator and test firmware preparation", [sys.executable, "tools/prepare-esp-emulator.py", "--fixtures"])
        run_step("Compiled ESP32 firmware runtime", [node, "tools/esp-firmware.test.cjs"])
    elif suite in ("packaged", "ai"):
        script = "packaged-ai-smoke.mjs" if suite == "ai" else "packaged-smoke.mjs"
        label = "packaged Ask AI smoke test" if suite == "ai" else "packaged Electron smoke test"
        run_step(label, [node, f"tools/{script}", str(PACKAGED_APP)])
    elif suite == "cnc-ui":
        run_step("CNC interface build", [npm, "run", "build"])
        run_step("CNC designer and color interface", [node, "tools/cnc-design-ui.mjs"])
    elif suite == "hardware-ui":
        run_step("Hardware interface build", [npm, "run", "build"])
        run_step("Hardware catalog, controls and models", [node, "tools/hardware-ui.mjs"])
    elif suite == "optical-ui":
        run_step("Optical inspection interface build", [npm, "run", "build"])
        run_step("Optical camera and CNC inspection workflow", [node, "tools/optical-mill-ui.mjs"])
    elif suite == "arduino":
        run_step("Arduino toolchain preparation", [npm, "run", "prepare:arduino"])
        run_step("Arduino firmware and circuit integration tests", [node, "tools/uno-firmware.test.mjs"])
    else:
        run_step(f"{suite} tests", [npm, "run", f"test:{suite}"])


def file_stamp(path):
    try:
        stat = path.stat()
    except FileNotFoundError:
        return None
    return stat.st_mtime_ns, stat.st_size


def build_release(npm, node):
    ensure_dependencies(npm)
    run_tests(npm, node, "esp")
    run_step("Large mesh archives and sculpt math", [node, "tools/mesh-cap.test.mjs"])
    run_step("Water flow and thermal solver checks", [node, "tools/physical-lab.test.mjs"])
    run_step("Room votes, permissions, manufacturing lock and attachments", [node, "tools/workflow-rooms.test.cjs"])
    run_step("Project archive, mechanical, aerodynamic and Python logic", [node, "tools/studio.test.mjs"])
    run_step("Assembly electrical and rigid-body tests", [node, "tools/assembly.test.mjs"])
    run_step("Engineering constraints and exact STEP round-trip", [node, "tools/exact-cad.test.mjs"])
    run_step("Contra collaboration, access and account quota", [sys.executable, "tools/contra_test.py"])
    run_tests(npm, node, "quick")
    package = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
    name = package["build"]["productName"]
    version = package["version"]
    portable = RELEASE / f"{name} {version}.exe"
    artifacts = (RELEASE / f"{name} Setup {version}.exe", portable)
    before = {path: file_stamp(path) for path in artifacts}
    run_step("Windows x64 packaging", [npm, "run", "package:win"])
    for path in artifacts:
        stamp = file_stamp(path)
        if stamp is None or stamp == before[path] or stamp[1] == 0:
            raise RuntimeError(f"Packaging did not produce a fresh {path.name}.")
    verify_windows_x64(PACKAGED_APP)
    run_step("Workbench command guide, dimmer recovery and enclosure", [node, "tools/project-builder-guide.test.mjs"])
    run_step("Potentiometer fan simulation, independent casing and Engineering commands", [node, "tools/project-builder-fan.test.mjs"])
    run_step("Heart LED panel, enclosure fit and builder recovery", [node, "tools/project-builder-light-panel.test.mjs"])
    run_step("Motorized curtain firmware, PCB and full assembly travel", [node, "tools/project-builder-curtain.test.mjs"])
    run_tests(npm, node, "packaged")
    run_step("Packaged Citadela studio UI checks", [node, "tools/studio-ui.mjs", str(PACKAGED_APP)])
    run_step("Packaged 3D Assembly Core and compiled Arduino drive", [node, "tools/assembly-ui.mjs", str(PACKAGED_APP)])
    run_step("Packaged AI Project Builder", [node, "tools/project-builder-ui.mjs", str(PACKAGED_APP)])
    run_step("Packaged project homepage and recent projects", [node, "tools/project-home-ui.mjs", str(PACKAGED_APP)])
    run_step("Packaged in-app browser and persistent session", [node, "tools/workspace-browser-ui.mjs", str(PACKAGED_APP)])
    run_step("Packaged Documentation and workspace previews", [node, "tools/documentation-ui.mjs", str(PACKAGED_APP)])
    run_step("Packaged phone pairing, touch and sculpt UI", [node, "tools/phone-workbench-ui.mjs", str(PACKAGED_APP)])
    run_step("Packaged Liquidity and Heat dissipation", [node, "tools/physical-lab-ui.mjs", str(PACKAGED_APP)])
    run_step("Packaged Citadela Workflow with browser clients", [node, "tools/workflow-lan-ui.mjs", str(PACKAGED_APP)])
    run_step("Packaged Options layout and workbench sidebars", [node, "tools/workbench-layout-ui.mjs", str(PACKAGED_APP)])
    run_step("Packaged interface animation checks", [node, "tools/ai-glow.test.mjs", str(PACKAGED_APP)])
    run_step("Citadela Contra Windows build and smoke test", [sys.executable, "tools/build_contra.py"])
    for path in artifacts:
        print(f"Built {path.relative_to(ROOT)} ({path.stat().st_size / 1024**2:.1f} MiB)", flush=True)
    print(f"Copied to {publish_portable(portable)}", flush=True)
    publish_if_enabled()


def source_snapshot():
    paths = [ROOT / name for name in WATCH_FILES]
    for directory in WATCH_DIRECTORIES:
        paths.extend(path for path in (ROOT / directory).rglob("*") if path.is_file())
    return {path: file_stamp(path) for path in paths}


def watch(npm, node):
    previous = source_snapshot()
    changed_at = None
    print("Watching Citadela source for updates. Press Ctrl+C to stop.", flush=True)
    while True:
        time.sleep(1)
        current = source_snapshot()
        if current != previous:
            previous = current
            changed_at = time.monotonic()
        if changed_at is not None and time.monotonic() - changed_at >= 2:
            changed_at = None
            try:
                build_release(npm, node)
            except (OSError, RuntimeError) as error:
                print(f"{error} Waiting for the next source update.", file=sys.stderr, flush=True)


def main():
    os.environ["CITADELA_TEST_PYTHON"] = sys.executable
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action")
    commands.add_parser("release", help="Test, package, and smoke-test the Windows x64 release")
    commands.add_parser("watch", help="Run the release workflow after source files change")
    commands.add_parser("contra", help="Build and smoke-test the standalone Citadela Contra server")
    test = commands.add_parser("test", help="Run an existing test suite without packaging")
    test.add_argument("suite", nargs="?", default="quick",
                      choices=("quick", "smoke", "pcb-ui", "cnc-ui", "hardware-ui", "optical-ui", "packaged", "ai", "arduino", "maintenance", "ide", "esp", "studio", "project-builder", "assembly", "browser", "documentation", "phone", "labs", "workflow-lan", "workbench"))
    args = parser.parse_args()

    if sys.platform != "win32":
        raise RuntimeError("Run this workflow on Windows.")
    if args.action == "contra":
        run_step("Citadela Contra Windows build and smoke test", [sys.executable, "tools/build_contra.py"])
        print(f"Contra built in {RELEASE} and copied to the desktop.", flush=True)
        return
    npm = shutil.which("npm.cmd")
    node = shutil.which("node.exe")
    if not npm or not node:
        raise RuntimeError("Put a Windows Node.js 24 installation with npm on PATH.")

    if args.action == "test":
        ensure_dependencies(npm)
        run_tests(npm, node, args.suite)
    elif args.action == "watch":
        watch(npm, node)
    else:
        build_release(npm, node)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit(130)
    except (OSError, RuntimeError) as error:
        print(error, file=sys.stderr)
        sys.exit(1)
