"""Install the local Ollama model used by Citadela's AI Project Builder."""

import argparse
import os
from pathlib import Path
import re
import shutil
import struct
import subprocess
import tempfile


SOURCE = "hf.co/JThomas-CoE/coe-qwen3.5-coding-18b-a3b:Q4_K_M"
TARGET = "citadela-project-builder:18b"
WIDTH = {0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8}


def number(file, code):
    return struct.unpack("<" + code, file.read(struct.calcsize("<" + code)))[0]


def string(file):
    return file.read(number(file, "Q")).decode("utf-8")


def skip_value(file, kind):
    if kind == 8:
        file.seek(number(file, "Q"), 1)
    elif kind == 9:
        member, length = number(file, "I"), number(file, "Q")
        if member in WIDTH:
            file.seek(WIDTH[member] * length, 1)
        else:
            for _ in range(length):
                skip_value(file, member)
    else:
        file.seek(WIDTH[kind], 1)


def align(offset, alignment):
    return (offset + alignment - 1) // alignment * alignment


def copy_generation_model(source, destination):
    # The published checkpoint has a pruned controller with 128 experts and a
    # separate optional prediction head with 256. Ollama tries to load both.
    # Keep every generation tensor byte-for-byte and omit just the draft head.
    with source.open("rb") as model:
        magic, version, tensors, fields = struct.unpack("<4sIQQ", model.read(24))
        if magic != b"GGUF" or version != 3:
            raise RuntimeError("The Project Builder model must use GGUF v3.")
        metadata = []
        alignment = 32
        layers = None
        for _ in range(fields):
            start = model.tell()
            name, kind = string(model), number(model, "I")
            if name in {"general.alignment", "qwen35moe.block_count"}:
                value = number(model, "I")
                if name == "general.alignment":
                    alignment = value
                else:
                    layers = value
            else:
                skip_value(model, kind)
            end = model.tell()
            model.seek(start)
            metadata.append(model.read(end - start))
        if layers != 40:
            raise RuntimeError("The publisher changed the model layout. Verify the new file before preparing it.")
        entries = []
        for _ in range(tensors):
            start = model.tell()
            name, dimensions = string(model), number(model, "I")
            model.seek(dimensions * 8 + 4, 1)
            offset = number(model, "Q")
            end = model.tell()
            model.seek(start)
            entries.append((name, offset, model.read(end - start)))
        data_start = align(model.tell(), alignment)
        ordered = sorted(entries, key=lambda entry: entry[1])
        retained = [entry for entry in ordered if not entry[0].startswith("mtp.")]
        if len(retained) == len(entries):
            return False
        ends = [offset for _, offset, _ in ordered[1:]]
        ends.append(source.stat().st_size - data_start)
        sizes = {offset: end - offset for (_, offset, _), end in zip(ordered, ends)}
        with destination.open("wb") as target:
            target.write(struct.pack("<4sIQQ", magic, version, len(retained), fields))
            target.writelines(metadata)
            next_offset = 0
            for _, offset, header in retained:
                target.write(header[:-8] + struct.pack("<Q", next_offset))
                next_offset = align(next_offset + sizes[offset], alignment)
            target.write(bytes(align(target.tell(), alignment) - target.tell()))
            for _, offset, _ in retained:
                model.seek(data_start + offset)
                remaining = sizes[offset]
                while remaining:
                    chunk = model.read(min(remaining, 16 * 1024**2))
                    if not chunk:
                        raise RuntimeError("The source model ended early.")
                    target.write(chunk)
                    remaining -= len(chunk)
                target.write(bytes(align(sizes[offset], alignment) - sizes[offset]))
        return True


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Check if the prepared model is registered.")
    args = parser.parse_args()
    ollama = shutil.which("ollama")
    if not ollama:
        candidate = Path(os.environ.get("LOCALAPPDATA", "")) / "Programs" / "Ollama" / "ollama.exe"
        if not candidate.is_file():
            raise RuntimeError("Install and start Ollama to prepare the Project Builder model.")
        ollama = str(candidate)
    installed = subprocess.run([ollama, "show", TARGET], capture_output=True, text=True, encoding="utf-8")
    if installed.returncode == 0:
        print(installed.stdout, end="")
        return
    if args.check:
        raise RuntimeError(f"Ollama does not have {TARGET} installed.")
    subprocess.run([ollama, "pull", SOURCE], check=True)
    result = subprocess.check_output([ollama, "show", "--modelfile", SOURCE], encoding="utf-8")
    match = re.search(r"^FROM (.+)$", result, re.MULTILINE)
    if not match:
        raise RuntimeError("Could not locate the downloaded model file.")
    source = Path(match.group(1).strip().strip('"'))
    with tempfile.TemporaryDirectory(prefix="citadela-builder-", dir=source.parent.parent) as temp:
        folder = Path(temp)
        model = folder / "project-builder.gguf"
        if copy_generation_model(source, model):
            recipe = folder / "Modelfile"
            recipe.write_text("FROM ./project-builder.gguf\nPARAMETER num_ctx 4096\n", encoding="utf-8")
            subprocess.run([ollama, "create", TARGET, "-f", str(recipe)], check=True)
        else:
            subprocess.run([ollama, "cp", SOURCE, TARGET], check=True)
    subprocess.run([ollama, "show", TARGET], check=True)


if __name__ == "__main__":
    main()
