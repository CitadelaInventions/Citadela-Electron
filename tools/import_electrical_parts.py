"""Refresh Citadela's placement catalog from the component catalog workbook."""

import argparse
import json
import math
from pathlib import Path
from urllib.parse import urlparse

from openpyxl import load_workbook


IDENTITY = {"Catalog ID": "id", "Model": "model", "Manufacturer": "manufacturer",
            "Package or size": "package", "Subtype": "subtype"}
SOURCE = "Source URL"
DIODES = {"Vf (V)": "forwardVoltage", "Vf test (A)": "forwardTestCurrent",
          "Reverse rating (V)": "reverseVoltage", "Forward rating (A)": "ratedCurrent"}
RECTIFIERS = DIODES | {"Recovery (ns)": "recoveryTime"}
SHEETS = {
    "Silicon signal": ("diode", RECTIFIERS),
    "Silicon rectifiers": ("rectifier_diode", RECTIFIERS),
    "Fast rectifiers": ("rectifier_diode", RECTIFIERS),
    "Schottky": ("schottky", DIODES),
    "Zener": ("zener", {"Nominal Zener (V)": "breakdownVoltage", "Rated power (W)": "ratedPower",
                       "Test impedance (Ω)": "zenerImpedance"}),
    "TVS": ("tvs_diode", {"Breakdown (V)": "breakdownVoltage", "Stand-off (V)": "standoffVoltage",
                         "Clamping (V)": "clampingVoltage", "Pulse power (W)": "peakPulsePower"}),
    "Bridge rectifiers": ("bridge_rectifier", DIODES),
    "Photodiodes": ("photodiode", {"Peak wavelength (nm)": "wavelength",
                                  "Reverse rating (V)": "reverseVoltage", "Dark current (nA)": "darkCurrent"}),
    "Relays": ("relay", {"DC coil (V)": "coilVoltage", "Coil (Ω)": "coilResistance",
                        "Must operate (V)": "operateVoltage", "Contact rating (A)": "contactCurrent",
                        "Contact (Ω)": "contactResistance", "Contact form": "contactForm"}),
    "Servo motors": ("servo", {"Supply min (V)": "minSupply", "Supply max (V)": "maxSupply",
                               "Test voltage (V)": "testVoltage", "Speed (s/60°)": "speed",
                               "Stall torque (kgf·cm)": "torque", "Idle current (A)": "idleCurrent",
                               "Stall current (A)": "stallCurrent"}),
    "Inductors": ("inductor", {"Inductance (µH)": "inductance", "DC resistance (Ω)": "dcr",
                              "Rated current (A)": "ratedCurrent", "Saturation (A)": "saturationCurrent",
                              "Tolerance (±%)": "tolerance"}),
}
OUTPUT = Path(__file__).resolve().parents[1] / "src/data/electrical-parts.json"


def read_parts(workbook_path):
    seen = set()
    workbook = load_workbook(workbook_path, read_only=True, data_only=True)
    try:
        for sheet_name, (component_type, spec_columns) in SHEETS.items():
            rows = workbook[sheet_name].iter_rows(min_row=5, values_only=True)
            header = next(rows)
            required = [*IDENTITY, *spec_columns, SOURCE]
            if not set(required) <= set(header):
                raise ValueError(f"{sheet_name} is missing one or more catalog columns")
            columns = {label: header.index(label) for label in required}
            for number, row in enumerate(rows, start=6):
                if not any(value is not None for value in row):
                    continue
                location = f"{sheet_name} row {number}"
                part = {key: row[columns[label]] for label, key in IDENTITY.items()}
                source = row[columns[SOURCE]]
                if not all(isinstance(value, str) and value.strip() for value in part.values()):
                    raise ValueError(f"Missing part identity in {location}")
                if part["id"] in seen or len(part["id"]) > 160:
                    raise ValueError(f"Duplicate or invalid catalog ID in {location}")
                if not isinstance(source, str) or urlparse(source).scheme != "https" or not urlparse(source).netloc:
                    raise ValueError(f"Expected a source URL in {location}")
                ratings = {}
                for label, key in spec_columns.items():
                    value = row[columns[label]]
                    if value is None:
                        continue
                    if key == "contactForm" and isinstance(value, str) and value.strip():
                        ratings[key] = value
                        continue
                    if type(value) not in (int, float) or not math.isfinite(value) or value < 0:
                        raise ValueError(f"Invalid {label} in {location}")
                    ratings[key] = value
                if not ratings or component_type == "inductor" and ratings.get("inductance", 0) <= 0:
                    raise ValueError(f"Missing part ratings in {location}")
                seen.add(part["id"])
                yield {**part, "type": component_type, "ratings": ratings, "source": source}
    finally:
        workbook.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("workbook", type=Path)
    args = parser.parse_args()
    parts = list(read_parts(args.workbook))
    for sheet_type in {sheet_type for sheet_type, _ in SHEETS.values()}:
        if not any(part["type"] == sheet_type for part in parts):
            raise ValueError(f"The catalog is missing parts for {sheet_type}")
    OUTPUT.write_text(json.dumps({"source": args.workbook.name, "models": parts},
                                 ensure_ascii=False, allow_nan=False, indent=2) + "\n", encoding="utf-8")
    print(f"Imported {len(parts)} parts from {args.workbook.name}")
