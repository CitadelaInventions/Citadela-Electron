"""Refresh the extra component catalog from locally saved manufacturer index pages.

Save the Same Sky USB, single-stage Peltier, and audio catalog pages and the
Kingbright catalog pages 36 and 37 as usb1, tec, audio, king36, and king37.
The links below point to the source diagrams for hand-selected parts.
"""

import argparse
from collections import Counter
import json
from pathlib import Path
import re
from urllib.parse import urljoin

from lxml import html


ROOT = Path(__file__).resolve().parents[1]
SAME_SKY = "https://www.sameskydevices.com"
WURTH = "https://www.we-online.com/components/products/datasheet/"
KINGBRIGHT = "https://www.kingbrightusa.com"
MODEL_TYPES = {
    "Type A": "usb_a", "Type B": "usb_b", "Type C": "usb_c",
    "Micro B": "usb_micro", "Micro AB": "usb_micro",
    "Mini B": "usb_mini", "Mini AB": "usb_mini",
}


def model(kind, name, manufacturer, package, url, subtype="", dimensions=None, **ratings):
    row = {
        "id": re.sub(r"[^a-z0-9]+", "-", f"{kind}-{name}".lower()).strip("-"),
        "type": kind, "model": name, "manufacturer": manufacturer, "package": package,
        "source": url, "subtype": subtype, "ratings": ratings,
    }
    if dimensions:
        row["dimensionsMm"] = list(dimensions)
    return row


def same_sky_rows(source):
    for row in html.parse(str(source), html.HTMLParser(encoding="UTF-8")).xpath("//table//tr[td]"):
        cells = row.xpath("./td")
        if not cells:
            continue
        links = cells[0].xpath('.//a[contains(@href,"/product/resource/")]')
        models = [a.text_content().strip() for a in cells[0].xpath('.//a[contains(@href,"/product/")]')
                  if a.text_content().strip() and a.get("href") != (links[0].get("href") if links else "")]
        if not links or not models:
            continue
        yield models[0], urljoin(SAME_SKY, links[0].get("href")), [t.text_content().strip() for t in cells]


def value(text):
    try:
        return float(text)
    except ValueError:
        return None


def usb_models(root):
    parts = []
    counts = Counter()
    versions = Counter()
    for name, url, columns in same_sky_rows(root / "usb1"):
        if len(columns) != 18:
            continue
        port, speed = columns[3], columns[5]
        kind = MODEL_TYPES.get(port)
        if not kind or counts[kind] >= 20:
            continue
        profile = kind
        if kind == "usb_c":
            contacts = re.search(r"-P(24|16|6)(?:-|$)", name)
            if not contacts:
                # The catalog does not have a terminal-count column. Only use
                # Type-C ordering codes that explicitly identify the layout.
                continue
            number = contacts.group(1)
            if number == "6":
                continue
            profile = "usb_c" if number == "24" else "usb_c_16"
            bucket = (profile, speed, columns[1])
            if versions[bucket] >= 4:
                continue
        else:
            bucket = (kind, speed, columns[1])
            if speed.startswith(("USB 3", "USB4")):
                profile += "_3"
        dimensions = tuple(map(value, columns[12:15]))
        if not all(dimensions):
            continue
        counts[kind] += 1
        versions[bucket] += 1
        parts.append(model(profile, name, "Same Sky", f"{columns[4]} · {columns[2]}", url,
                           f"{port} · {columns[1]}", dimensions, usbStandard=speed,
                           dataRate=columns[6], ratedCurrent=value(columns[9]),
                           ingressRating=columns[15]))
    return parts


def peltiers(root):
    # Spread the catalog across realistic sizes and drive ratings without
    # picking extra copies of a package with only a seal or lead option.
    targets = [
        "CP20151", "CP20251", "CP20351", "CP30139", "CP30239", "CP30339",
        "CP40147", "CP40247", "CP40347", "CP40447", "CP60133", "CP60240",
        "CP60340", "CP60440", "CP081-1815", "CP140-4030-A", "CP252-6239-A",
        "CP057-5543-AS", "CP031-2525", "CP050-4040",
    ]
    available = {}
    for name, url, c in same_sky_rows(root / "tec"):
        if len(c) != 20:
            continue
        dims = tuple(map(value, c[14:17]))
        if all(dims) and all(value(c[i]) is not None for i in [2, 3, 4, 6, 8]):
            available[name] = model("peltier", name, "Same Sky", "Ceramic plate", url, c[1], dims,
                ratedCurrent=value(c[2]), maxVoltage=value(c[3]), maxHeatPumped=value(c[4]),
                maxDeltaTemperature=value(c[6]), dcResistance=value(c[8]))
    chosen = [available[name] for name in targets if name in available]
    sizes = {tuple(part["dimensionsMm"][:2]) for part in chosen}
    for part in sorted(available.values(), key=lambda p: p["ratings"]["ratedCurrent"]):
        size = tuple(part["dimensionsMm"][:2])
        if len(chosen) >= 20:
            break
        if size not in sizes:
            sizes.add(size)
            chosen.append(part)
    for part in available.values():
        if len(chosen) >= 20:
            break
        configuration = (part["dimensionsMm"], part["ratings"]["ratedCurrent"])
        if all(configuration != (item["dimensionsMm"], item["ratings"]["ratedCurrent"]) for item in chosen):
            chosen.append(part)
    if len(chosen) != 20:
        raise ValueError(f"Expected twenty distinct thermoelectric modules, found {len(chosen)}")
    return chosen


def displays(root):
    names = []
    for page in [36, 37]:
        catalog = html.parse(str(root / f"king{page}"))
        names.extend(link.text_content().strip() for link in catalog.xpath('//a[contains(@href,"product_id=")]'))
    chosen = [name for name in names if re.fullmatch(r"S[AC](?:04|05|56|08)-11(?:SUR|SY|CG)KWA", name)][:20]
    if len(chosen) != 20:
        raise ValueError("Kingbright catalog page did not contain twenty supported models")
    colors = {"SUR": ("Red", 630), "SY": ("Yellow", 590), "CG": ("Green", 570)}
    return [
        model("segment_display", name, "Kingbright", "Through hole", f"{KINGBRIGHT}/images/catalog/SPEC/{name}.pdf",
              "Common anode" if name[1] == "A" else "Common cathode",
              digitHeight={"04": 10.16, "05": 12.7, "56": 14.22, "08": 20.32}[name[2:4]],
              emissionColor=colors[re.search(r"(SUR|SY|CG)KWA$", name)[1]][0],
              wavelength=colors[re.search(r"(SUR|SY|CG)KWA$", name)[1]][1],
              common="Anode" if name[1] == "A" else "Cathode")
        for name in chosen
    ]


def antennas():
    rows = [
        ("ACAR0301-SG3", "GNSS", "1561–1610 MHz", (3, 1.6, .5)),
        ("ACAG0301-1575-T", "GNSS", "1561–1610 MHz", (3.2, 1.6, 1.2)),
        ("AANI-CH-0171", "Sub-GHz", "863–928 MHz", (7, 2, .8)),
        ("AANI-CH-0211", "Sub-GHz", "858–878 MHz", (12, 4, 1.6)),
        ("AANI-CH-0212", "Sub-GHz", "902–928 MHz", (12, 4, 1.6)),
        ("ACAG1204-433-T", "Sub-GHz", "433 MHz", (12, 4)),
        ("AANI-CH-0136", "UWB", "6240–8240 MHz", (3.2, 1.6, 1.1)),
        ("ACR0301U", "UWB", "6240–8500 MHz", (3.2, 1.6, 1.1)),
        ("ACG0502U", "UWB", "3700–4200 MHz", (5.2, 2, 1)),
        ("AANI-FB-0083", "Flexible Wi-Fi", "2400–2500 / 5150–5850 / 5925–7125 MHz", (41, 9, .7)),
        ("AANI-FB-0084", "Flexible Wi-Fi", "2400–2500 / 5150–5850 / 5925–7125 MHz", (34.8, 8.9, .2)),
        ("AANI-FB-0085", "Flexible Sub-GHz", "863–870 / 902–928 MHz", (79, 10, .2)),
        ("AANI-FB-0178", "Flexible Sub-GHz", "863–870 / 902–928 MHz", (38, 10, .2)),
        ("AANI-FB-0086", "Flexible Wi-Fi", "2400–2500 / 5150–5850 / 5925–7125 MHz", (15.5, 6.5, .2)),
        ("AANI-FB-0112", "Flexible UWB", "6240–8240 MHz", (18.5, 15.5, .15)),
        ("AANI-FB-0028", "Flexible RFID/NFC", "13.56 MHz", (40, 20, .2)),
        ("AANI-PP-0227", "GNSS patch", "1570–1606 MHz", (18, 18, 4)),
        ("AANI-PP-0228", "GNSS patch", "1570–1606 MHz", (18, 18, 4)),
        ("APARM1804-SG3", "GNSS patch", "1561–1610 MHz", (18, 18, 4)),
        ("AANI-PP-0055", "GNSS patch", "1561–1610 MHz", (25, 25, 4)),
    ]
    return [model("rf_antenna", name, "Abracon", "Flexible PCB" if form.startswith("Flexible") else
                  "Ceramic patch" if "patch" in form else "Chip antenna",
                  f"https://abracon.com/datasheets/{name}.pdf", form, dims, frequencyBand=frequency)
            for name, form, frequency, dims in rows]


def audio(root):
    selected = []
    counts = Counter()
    for name, url, c in same_sky_rows(root / "audio"):
        if len(c) != 18 or c[1:3] != ["Jack", "3.5"]:
            continue
        kind = {("4", "0"): "aux_trrs", ("3", "2"): "aux_trs_switched"}.get(tuple(c[9:11]))
        if kind and counts[kind] < 5:
            counts[kind] += 1
            selected.append(model(kind, name, "Same Sky", c[3], url, c[4],
                                  contacts=f"{c[9]} conductors, {c[10]} switches"))
    return selected


def port_references():
    # Mechanical package drawings and manufacturer ordering references. The
    # footprint is left provisional unless a matching model is maintained.
    entries = [
        ("usb_b", "5787834-1", "TE Connectivity", "Vertical THT", "https://www.te.com/en/product-5787834-1.html"),
        ("usb_b", "1734517-1", "TE Connectivity", "Vertical SMT", "https://www.te.com/en/product-1734517-1.html"),
        ("usb_b", "292304-1", "TE Connectivity", "Right-angle THT", "https://www.te.com/en/product-292304-1.html"),
        ("usb_b", "292304-2", "TE Connectivity", "Right-angle THT", "https://www.te.com/en/product-292304-2.html"),
        ("usb_b", "61729-0010BLF", "Amphenol", "Right-angle THT", "https://www.amphenol-cs.com/product/617290010blf.html"),
        ("usb_b", "MUSB-D511-30", "Amphenol", "Rugged vertical", "https://www.amphenolcanada.com/ProductSearch/drawings/AC/MUSBD511XX.pdf"),
        ("usb_b", "2411 02", "Lumberg", "Right-angle THT", "https://downloads.lumberg.com/datenblaetter/en/2411_02.pdf"),
        ("usb_b_3", "692221030100", "Würth Elektronik", "SuperSpeed Type B", WURTH + "692221030100.pdf"),
        ("usb_c", "12401610E4-2A", "Amphenol", "Right-angle receptacle", "https://www.amphenol-cs.com/product/12401610e42a.html"),
        ("usb_c_16", "USB4105-GF-A", "GCT", "16-contact receptacle", "https://gct.co/files/drawings/usb4105.pdf"),
        ("usb_c_6", "USB4135-GF-A", "GCT", "6-contact receptacle", "https://gct.co/files/drawings/usb4135.pdf"),
        ("usb_micro", "47346-0001", "Molex", "Micro-B SMT", "https://www.molex.com/en-us/products/part-detail/0473460001"),
        ("usb_micro", "105017-0001", "Molex", "Micro-B SMT", "https://www.molex.com/en-us/products/part-detail/1050170001"),
        ("usb_micro", "105133-0001", "Molex", "Micro-B SMT", "https://www.molex.com/en-us/products/part-detail/1051330001"),
        ("usb_micro", "105133-0031", "Molex", "Micro-B SMT", "https://www.molex.com/en-us/products/part-detail/1051330031"),
        ("usb_micro", "614105150721", "Würth Elektronik", "Micro-B vertical", WURTH + "614105150721.pdf"),
        ("usb_micro", "629105150521", "Würth Elektronik", "Micro-B SMT", WURTH + "629105150521.pdf"),
        ("usb_micro", "10103594-0001LF", "Amphenol", "Micro-B SMT", "https://www.amphenol-cs.com/product/101035940001lf.html"),
        ("usb_micro", "10164744-00011LF", "Amphenol", "Micro-B vertical", "https://www.amphenol-cs.com/product/1016474400011lf.html"),
        ("usb_micro", "USB3076-30-A", "GCT", "Micro-B SMT", "https://gct.co/files/drawings/usb3076.pdf"),
        ("usb_micro", "47590-0001", "Molex", "Micro-AB OTG", "https://www.molex.com/en-us/products/part-detail/0475900001"),
        ("usb_mini", "2486 01", "Lumberg", "Mini-B horizontal", "https://downloads.lumberg.com/datenblaetter/en/2486_01.pdf"),
        ("usb_mini", "65100516121", "Würth Elektronik", "Mini-B SMT", WURTH + "65100516121.pdf"),
        ("usb_mini", "502237-0517", "Molex", "Mini-B vertical", "https://www.molex.com/en-us/products/part-detail/5022370517"),
        ("usb_mini", "UX60-MB-5ST(70)", "Hirose", "Mini-B SMT", "https://www.hirose.com/en/product/series/UX"),
        ("usb_mini", "1734035-1", "TE Connectivity", "Mini-B SMT tray", "https://www.te.com/en/product-1734035-1.html"),
        ("usb_mini", "1734035-2", "TE Connectivity", "Mini-B SMT tape and reel", "https://www.te.com/en/product-1734035-2.html"),
        ("usb_mini", "1734205-1", "TE Connectivity", "Mini-B cable plug", "https://api.connector-world.com/storage/pdf/20220721/4a8df03e7bfa5c4d07c13d3e26f0ac34.pdf"),
        ("usb_mini", "1734753-1", "TE Connectivity", "Mini-B vertical THT", "https://www.te.com/en/product-1734753-1.html"),
        ("usb_mini", "54819-0519", "Molex", "Mini-B right-angle THT", "https://www.molex.com/en-us/products/part-detail/0548190519"),
        ("usb_mini", "54819-0572", "Molex", "Mini-B SMT with cover tape", "https://www.molex.com/en-us/products/part-detail/0548190572"),
        ("usb_mini", "54819-0589", "Molex", "Mini-B SMT LCP housing", "https://www.molex.com/en-us/products/part-detail/0548190589"),
        ("usb_a", "67643-0910", "Molex", "Type A THT", "https://www.molex.com/en-us/products/part-detail/0676430910"),
        ("vga", "618015325223", "Würth Elektronik", "DE-15 high-density", WURTH + "618015325223.pdf"),
        ("serial_de9", "5747844-4", "TE Connectivity", "DE-9", "https://www.te.com/en/product-5747844-4.html"),
        ("serial_db25", "747846-4", "TE Connectivity", "DB-25", "https://www.te.com/en/product-747846-4.html"),
        ("rca", "RCJ-013", "Same Sky", "Single RCA", SAME_SKY + "/product/interconnect/connectors/rca-connectors/rcj-013"),
        ("rca", "RCJ-014", "Same Sky", "Single RCA", SAME_SKY + "/product/interconnect/connectors/rca-connectors/rcj-014"),
        ("hdmi_a", "685119134923", "Würth Elektronik", "Type A", WURTH + "685119134923.pdf"),
        ("hdmi_c", "685119136923", "Würth Elektronik", "Type C Mini", WURTH + "685119136923.pdf"),
        ("hdmi_d", "685119248223", "Würth Elektronik", "Type D Micro", WURTH + "685119248223.pdf"),
        ("atx24", "39-28-1243", "Molex", "Mini-Fit Jr. 24 circuits", "https://www.molex.com/en-us/products/part-detail/0039281243?display=pdf&download=true"),
        ("atx20", "39-28-1203", "Molex", "Mini-Fit Jr. 20 circuits", "https://www.molex.com/en-us/products/part-detail/0039281203?display=pdf&download=true"),
        ("atx12v4", "39-28-1043", "Molex", "Mini-Fit Jr. 4 circuits", "https://www.molex.com/en-us/products/part-detail/0039281043?display=pdf&download=true"),
    ]
    return [model(*entry) for entry in entries]


def modules():
    return [
        model("i2c_screen", "Adafruit 4440", "Adafruit", "OLED breakout", "https://www.adafruit.com/product/4440",
              "SSD1306", (30, 11.5, 1.45), displayDiagonal=.91, resolution="128 × 32", minSupply=3.3, maxSupply=5),
        model("i2c_screen", "Adafruit 326", "Adafruit", "OLED breakout", "https://www.adafruit.com/product/326",
              "SSD1306", displayDiagonal=.96, resolution="128 × 64", minSupply=3.3),
        model("i2c_screen", "Adafruit 5297", "Adafruit", "OLED breakout", "https://www.adafruit.com/product/5297",
              "SH1107", (40.5, 30.5, 6), displayDiagonal=1.12, resolution="128 × 128", minSupply=3, maxSupply=5),
        model("i2c_screen", "Adafruit 938", "Adafruit", "OLED breakout", "https://www.adafruit.com/product/938",
              "128 × 64 monochrome OLED", displayDiagonal=1.3, resolution="128 × 64", minSupply=3.3),
        model("i2c_screen", "Adafruit 292", "Adafruit", "Character LCD with I²C backpack",
              "https://learn.adafruit.com/i2c-spi-lcd-backpack", "HD44780-compatible", resolution="16 × 2 characters"),
        model("touch_sensor", "Adafruit 1374", "Adafruit", "AT42QT1010 breakout",
              "https://ww1.microchip.com/downloads/en/DeviceDoc/40001946A.pdf", "Momentary active high",
              (28, 20), minSupply=1.8, maxSupply=5.5, idleCurrent=.0005),
        model("touch_toggle", "Adafruit 1375", "Adafruit", "AT42QT1012 breakout",
              "https://www.adafruit.com/product/1375", "Touch on / touch off", minSupply=1.8, maxSupply=5.5),
        model("touch_sensor", "DFR0030", "DFRobot", "Gravity capacitive touch module",
              "https://wiki.dfrobot.com/Capacitive_Touch_Sensor_SKU_DFR0030", "Digital output",
              minSupply=3.3, maxSupply=5),
    ]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source_directory", type=Path)
    root = parser.parse_args().source_directory
    parts = (usb_models(root) + peltiers(root) + displays(root) + antennas() +
             audio(root) + port_references() + modules())
    if len({part["id"] for part in parts}) != len(parts):
        raise ValueError("Duplicate hardware part identifier")
    target = ROOT / "src/data/hardware-parts.json"
    target.write_text(json.dumps({"models": parts}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(Counter(part["type"] for part in parts))


if __name__ == "__main__":
    main()
