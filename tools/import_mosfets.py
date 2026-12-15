"""Refresh the in-app MOSFET catalog from the supplied Excel workbook."""

import argparse
import json
from pathlib import Path

from openpyxl import load_workbook


OUTPUT = Path(__file__).resolve().parents[1] / "src" / "data" / "mosfets.json"
COLUMNS = {
    "Modelo": "model",
    "Fabricante(s)": "manufacturer",
    "Canal (N/P)": "channel",
    "Encapsulado": "package",
    "Vdss (V)": "drainVoltage",
    "Id continua 25 °C (A)": "drainCurrent",
    "Vgs(th) mín (V)": "thresholdMin",
    "Vgs(th) máx (V)": "thresholdMax",
    "Rds(on) máx (mΩ)": "onResistanceMilliohms",
    "Vgs de prueba Rds(on) (V)": "testGateVoltage",
    "Qg (nC)": "gateCharge",
    "Pd máx (W)": "powerDissipation",
    "Tj máx (°C)": "junctionTemperature",
    "Estado": "status",
    "Fuente": "source",
    "IDs de catálogo JLC/LCSC en tu archivo": "catalogIds",
}
NUMERIC_FIELDS = ("drainVoltage", "drainCurrent", "thresholdMin", "thresholdMax",
                  "onResistanceMilliohms", "testGateVoltage", "gateCharge",
                  "powerDissipation", "junctionTemperature")


def read_catalog(source, columns=COLUMNS, channels=("N", "P"), numeric_fields=NUMERIC_FIELDS):
    workbook = load_workbook(source, read_only=True, data_only=True)
    try:
        rows = workbook["Base de datos"].values
        headers = next(rows)
        if not columns.keys() <= set(headers):
            raise ValueError(f"Missing workbook columns: {', '.join(columns.keys() - set(headers))}")
        indices = {field: headers.index(header) for header, field in columns.items()}
        models = []
        seen = set()
        for row_number, row in enumerate(rows, start=2):
            if not any(value is not None for value in row):
                continue
            part = {field: row[index] for field, index in indices.items()}
            model = part["model"]
            if not isinstance(model, str) or not model.strip() or model.casefold() in seen:
                raise ValueError(f"Invalid or duplicate model in row {row_number}.")
            if part["channel"] not in channels:
                raise ValueError(f"Invalid transistor type in row {row_number}.")
            for field in numeric_fields:
                if part[field] is not None and type(part[field]) not in (int, float):
                    raise ValueError(f"Expected a numeric cell for {field} in row {row_number}.")
            seen.add(model.casefold())
            models.append(part)
        if not models:
            raise ValueError("The workbook contains no transistors.")
        return models
    finally:
        workbook.close()


def write_catalog(source, output, catalog):
    data = json.dumps({"source": source.name, "models": catalog},
                      ensure_ascii=False, allow_nan=False, indent=2)
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(data + "\n", encoding="utf-8")
    print(f"Imported {len(catalog)} transistors from {source.name}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("workbook", type=Path)
    source = parser.parse_args().workbook
    write_catalog(source, OUTPUT, read_catalog(source))
