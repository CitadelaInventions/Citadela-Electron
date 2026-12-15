"""Refresh the in-app NPN/PNP catalog from the supplied Excel workbook."""

import argparse
from pathlib import Path
from import_mosfets import read_catalog, write_catalog


COLUMNS = {
    "Modelo": "model", "Fabricante(s)": "manufacturer", "Tipo (NPN/PNP)": "channel",
    "Encapsulado": "package", "Categoría": "category", "Vcbo (V)": "collectorBaseVoltage",
    "Vceo (V)": "collectorEmitterVoltage", "Vebo (V)": "emitterBaseVoltage",
    "Ic continua (A)": "collectorCurrent", "hFE mín": "gainMin", "hFE máx": "gainMax",
    "Ic de prueba hFE (mA)": "gainTestCurrent", "Vce(sat) máx (V)": "saturationVoltage",
    "fT (MHz)": "transitionFrequency", "Pd máx (W)": "powerDissipation",
    "Tj máx (°C)": "junctionTemperature", "Complemento (par)": "complement",
    "Estado": "status", "Aplicaciones típicas": "applications", "Fuente": "source",
}
NUMERIC_FIELDS = tuple(COLUMNS.values())[5:16]

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("workbook", type=Path)
    source = parser.parse_args().workbook
    output = Path(__file__).resolve().parents[1] / "src" / "data" / "bjts.json"
    write_catalog(source, output, read_catalog(source, COLUMNS, ("NPN", "PNP"), NUMERIC_FIELDS))
