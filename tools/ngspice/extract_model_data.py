#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 ZiroEDA and contributors.
"""
Turn KiCad's eeschema/sim/sim_model_ngspice_data_*.cpp into sim_model_ngspice_data.json.

Usage: extract_model_data.py <kicad source>/eeschema/sim <output.json>

Each `modelInfos[MODEL_TYPE::X] = {...}` and each `.modelParams/.instanceParams.emplace_back(...)`
is read as its C++ argument list; a statement this script does not recognise is an error, so a new
KiCad release cannot silently lose a table row.
"""
import json
import re
import sys
from pathlib import Path

TOKEN = re.compile(r'\s*("(?:[^"\\]|\\.)*"|[A-Za-z_][\w:]*|-?\d+|[{},])')
ENUM = {
    "SIM_MODEL::PARAM::DIR_IN": 0, "SIM_MODEL::PARAM::DIR_OUT": 1, "SIM_MODEL::PARAM::DIR_INOUT": 2,
    "true": True, "false": False,
}
VALUE_TYPES = ["BOOL", "INT", "FLOAT", "COMPLEX", "STRING", "BOOL_VECTOR", "INT_VECTOR",
               "FLOAT_VECTOR", "COMPLEX_VECTOR"]
CATEGORIES = ["PRINCIPAL", "GEOMETRY", "AC", "DC", "CAPACITANCE", "TEMPERATURE", "NOISE",
              "DISTRIBUTED_QUANTITIES", "LIMITING_VALUES", "S_PARAM", "ADVANCED", "FLAGS",
              "WAVEFORM", "INITIAL_CONDITIONS", "SUPERFLUOUS"]
ENUM.update({f"SIM_VALUE::TYPE_{n}": i for i, n in enumerate(VALUE_TYPES)})
ENUM.update({f"SIM_MODEL::PARAM::CATEGORY::{n}": i for i, n in enumerate(CATEGORIES)})


def parse_args(text):
    """The C++ initialiser list `text` as nested Python lists."""
    stack, pos = [[]], 0
    text = text.strip()
    while pos < len(text):
        m = TOKEN.match(text, pos)
        if not m:
            raise SystemExit(f"cannot read: {text[pos:pos + 80]!r}")
        pos, tok = m.end(), m.group(1)
        if tok == "{":
            stack.append([])
        elif tok == "}":
            done = stack.pop()
            stack[-1].append(done)
        elif tok == ",":
            continue
        elif tok[0] == '"':
            piece = json.loads(tok)
            stack[-1].append(piece)
        elif re.fullmatch(r"-?\d+", tok):
            stack[-1].append(int(tok))
        else:
            stack[-1].append(ENUM[tok])
        while pos < len(text) and text[pos].isspace():
            pos += 1
    assert len(stack) == 1
    return stack[0]


def statements(source):
    source = re.sub(r"/\*.*?\*/", "", source, flags=re.S)
    source = re.sub(r"^\s*//.*$", "", source, flags=re.M)
    source = re.sub(r"^#.*$", "", source, flags=re.M)
    for body in re.findall(r"void NGSPICE_MODEL_INFO_MAP::add\w+\(\)\s*\{(.*?)\n\}", source, flags=re.S):
        # split on ';' outside string literals
        cur, quoted, prev = "", False, ""
        for ch in body:
            if ch == '"' and prev != "\\":
                quoted = not quoted
            if ch == ";" and not quoted:
                if cur.strip():
                    yield cur.strip()
                cur = ""
            else:
                cur += ch
            prev = ch
        if cur.strip():
            raise SystemExit(f"trailing text: {cur.strip()[:80]!r}")


def main():
    models = {}
    for path in sorted(Path(sys.argv[1]).glob("sim_model_ngspice_data_*.cpp")):
        for st in statements(path.read_text(encoding="utf-8")):
            st = re.sub(r"\s+//[^\"]*$", "", st, flags=re.M)
            m = re.fullmatch(r"modelInfos\[\s*MODEL_TYPE::(\w+)\s*\]\s*=\s*(\{.*\})", st, flags=re.S)
            if m:
                name, v1, v2, pins, desc, mp, ip = parse_args(m.group(2))[0]
                assert mp == [] and ip == []
                models[m.group(1)] = [name, v1, v2, pins, desc, [], []]
                continue
            m = re.fullmatch(r"modelInfos\[\s*MODEL_TYPE::(\w+)\s*\]\.(model|instance)Params\."
                             r"emplace_back\((.*)\)", st, flags=re.S)
            if not m:
                raise SystemExit(f"{path.name}: unrecognised statement {st[:120]!r}")
            a = parse_args(m.group(3))
            # name, id, dir, type, unit, category, default, (unused), description, then optionals
            # A row may stop early (hicum/jfet have some without a description); the C++ constructor
            # fills the rest with its defaults, so a short row's last text is whatever slot it is in.
            assert len(a) >= 6, a
            row = a[:7] + a[8:]
            if len(a) < 9:
                print(f"short row: {m.group(1)} {a}", file=sys.stderr)
            models[m.group(1)][5 if m.group(2) == "model" else 6].append(row)
    out = "{\n" + ",\n".join(
        f"{json.dumps(k)}: [{', '.join(json.dumps(x, ensure_ascii=False) for x in v[:5])},\n [\n"
        + ",\n".join("  " + json.dumps(r, ensure_ascii=False, separators=(",", ":")) for r in v[5])
        + "\n ],\n [\n"
        + ",\n".join("  " + json.dumps(r, ensure_ascii=False, separators=(",", ":")) for r in v[6])
        + "\n ]]"
        for k, v in models.items()) + "\n}\n"
    json.loads(out)
    Path(sys.argv[2]).write_text(out, encoding="utf-8")
    print({k: (len(v[5]), len(v[6])) for k, v in models.items()})


main()
