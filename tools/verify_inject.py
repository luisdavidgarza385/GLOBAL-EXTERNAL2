#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
verify_inject.py  ·  Global External
------------------------------------
Sirve para DOS cosas, y hay que usarlo SIEMPRE antes de decir "ya está":

  1) DIAGNOSTICAR un .ipa o .app: dice exactamente si el binario principal
     declara la librería SHLic.dylib (LC_LOAD_DYLIB), si el archivo existe dentro
     del bundle, su arquitectura y su plataforma mínima.
  2) INYECTAR el LC_LOAD_DYLIB si falta (--inject). Sin esa entrada en la lista
     de carga, iOS jamás ejecuta el dylib: la app abre normal, con nombre y logo
     nuevos, y la pantalla de licencia NUNCA aparece. Ese es exactamente el
     síntoma que describe el usuario.

Uso:
    python3 verify_inject.py --app Payload/3106.app
    python3 verify_inject.py --app Payload/3106.app --inject
    python3 verify_inject.py --ipa Global_External_v4_COMPILADO.ipa
    python3 verify_inject.py --ipa X.ipa --extract-audit      # descomprime y revisa

Códigos de error al final: AUDIT_OK / AUDIT_FAIL
"""

import argparse
import os
import plistlib
import shutil
import struct
import sys
import tempfile
import zipfile

LC_LOAD_DYLIB        = 0x0000000C
LC_LOAD_WEAK_DYLIB   = 0x80000018
LC_BUILD_VERSION     = 0x00000032
LC_VERSION_MIN_IPHONEOS = 0x00000025
MH_MAGIC_64          = 0xFEEDFACF
FAT_MAGIC            = 0xCAFEBABE
FAT_MAGIC_64         = 0xCAFEBABF

CPU_ARM64 = 0x0100000C
PLATFORM_IOS = 2


def _u32(b, o):
    return struct.unpack_from("<I", b, o)[0]


def parse_macho(path):
    """Devuelve dict con archs: [{arch, platform, minos, dylibs:[]}]"""
    with open(path, "rb") as f:
        data = f.read()

    out = {"path": path, "size": len(data), "archs": [], "fat": False}
    magic_be = struct.unpack_from(">I", data, 0)[0]

    slices = []
    if magic_be in (FAT_MAGIC, FAT_MAGIC_64):
        out["fat"] = True
        n = struct.unpack_from(">I", data, 4)[0]
        off = 8
        for _ in range(n):
            if magic_be == FAT_MAGIC_64:
                cpu, sub, offset, size, align = struct.unpack_from(">iiQQI", data, off)
                off += 32
            else:
                cpu, sub, offset, size, align = struct.unpack_from(">iiIII", data, off)
                off += 20
            slices.append((cpu, offset, size))
    else:
        slices.append((None, 0, len(data)))

    for cpu, offset, size in slices:
        magic = _u32(data, offset)
        if magic != MH_MAGIC_64:
            out["archs"].append({"arch": "desconocida", "dylibs": []})
            continue
        cputype, cpusub, filetype, ncmds, sizeofcmds = struct.unpack_from("<iIIII", data, offset + 4)
        arch = {CPU_ARM64: "arm64"}.get(cputype & 0xFFFFFFFF, "0x%x" % cputype)
        info = {"arch": arch, "filetype": filetype, "dylibs": [],
                "platform": None, "minos": None, "rpaths": []}
        off = offset + 32
        for _i in range(ncmds):
            cmd, cmdsize = struct.unpack_from("<II", data, off)
            base = cmd & 0x7FFFFFFF
            if base in (LC_LOAD_DYLIB, LC_LOAD_WEAK_DYLIB & 0x7FFFFFFF):
                name_off = struct.unpack_from("<I", data, off + 8)[0]
                raw = data[off + name_off: off + cmdsize]
                name = raw.split(b"\x00", 1)[0].decode("utf-8", "replace")
                info["dylibs"].append({"name": name, "weak": cmd == LC_LOAD_WEAK_DYLIB})
            elif base == LC_BUILD_VERSION:
                platform, minos = struct.unpack_from("<II", data, off + 8)
                info["platform"] = platform
                info["minos"] = "%d.%d" % (minos >> 16, (minos >> 8) & 0xFF)
            elif base == LC_VERSION_MIN_IPHONEOS:
                minos = struct.unpack_from("<I", data, off + 8)[0]
                info["platform"] = PLATFORM_IOS
                info["minos"] = "%d.%d" % (minos >> 16, (minos >> 8) & 0xFF)
            elif base == 0x8000001C:  # LC_RPATH
                name_off = struct.unpack_from("<I", data, off + 8)[0]
                raw = data[off + name_off: off + cmdsize]
                info["rpaths"].append(raw.split(b"\x00", 1)[0].decode("utf-8", "replace"))
            off += cmdsize
        out["archs"].append(info)
    return out


def audit_app(app_dir, inject=False):
    ok = True
    problems = []
    notes = []

    info_path = os.path.join(app_dir, "Info.plist")
    if not os.path.isfile(info_path):
        return False, ["No hay Info.plist en %s" % app_dir], notes
    with open(info_path, "rb") as f:
        info = plistlib.load(f)

    exe = info.get("CFBundleExecutable", "")
    exe_path = os.path.join(app_dir, exe)
    if not os.path.isfile(exe_path):
        return False, ["No existe el ejecutable %s" % exe], notes
    notes.append("Ejecutable: %s" % exe)
    notes.append("DisplayName: %s" % (info.get("CFBundleDisplayName") or "(vacío)"))
    notes.append("CFBundleIdentifier: %s" % info.get("CFBundleIdentifier", ""))

    macho = parse_macho(exe_path)
    notes.append("Mach-O: %s · fat=%s · %.1f MB" % (exe_path, macho["fat"], macho["size"] / 1048576.0))

    dylib_present = None
    for arch in macho["archs"]:
        notes.append("  arch=%s platform=%s minos=%s rpaths=%s" %
                     (arch["arch"], arch["platform"], arch["minos"], arch["rpaths"]))
        for d in arch["dylibs"]:
            notes.append("  LC_LOAD_DYLIB: %s" % d["name"])
            if "SHLic" in d["name"]:
                dylib_present = d["name"]
        if arch["platform"] not in (None, PLATFORM_IOS):
            problems.append("La arquitectura %s NO es iOS (platform=%s). El dylib se compiló para macOS?"
                            % (arch["arch"], arch["platform"]))
            ok = False

    if not dylib_present:
        problems.append("EL BINARIO NO DECLARA SHLic.dylib -> iOS nunca lo carga. "
                        "Esto explica que el nombre y el logo cambien (son estáticos) "
                        "y que la pantalla de licencia no aparezca jamás.")
        ok = False
        if inject:
            try:
                from macholib.MachO import MachO
                m = MachO(exe_path)
                m.add_dylib(exe_path, "@executable_path/SHLic.dylib")
                m.write()
                notes.append("INYECTADO: se agregó LC_LOAD_DYLIB @executable_path/SHLic.dylib")
                ok = True
                problems = [p for p in problems if "NO DECLARA" not in p]
            except ImportError:
                problems.append("Falta macholib: pip install macholib (o 'brew install optool').")
            except Exception as e:
                problems.append("No se pudo inyectar: %r" % (e,))

    dylib_file = os.path.join(app_dir, "SHLic.dylib")
    if os.path.isfile(dylib_file):
        dm = parse_macho(dylib_file)
        sz = os.path.getsize(dylib_file)
        notes.append("SHLic.dylib dentro del .app: SI (%.0f KB)" % (sz / 1024.0))
        for arch in dm["archs"]:
            notes.append("  dylib arch=%s platform=%s minos=%s" %
                         (arch["arch"], arch["platform"], arch["minos"]))
            if arch["platform"] not in (None, PLATFORM_IOS, 0):
                problems.append("SHLic.dylib está compilado para platform=%s (no iOS)" % arch["platform"])
                ok = False
        if sz < 20000:
            problems.append("SHLic.dylib pesa sólo %d bytes: parece que no se copió bien." % sz)
            ok = False
    else:
        problems.append("NO existe SHLic.dylib dentro del .app (se buscó en %s)" % app_dir)
        ok = False

    for asset in ("GlobalLogo.png", "GlobalBg.gif", "SicksBills.jpg"):
        p = os.path.join(app_dir, asset)
        if os.path.isfile(p):
            notes.append("asset %s: OK (%.0f KB)" % (asset, os.path.getsize(p) / 1024.0))
        else:
            notes.append("asset %s: FALTA (la UI sale sin fondo/logo, no rompe)" % asset)

    code_sig = os.path.join(app_dir, "_CodeSignature")
    if os.path.isdir(code_sig):
        notes.append("_CodeSignature presente (recordar re-firmar después de tocar el bundle)")
    else:
        notes.append("_CodeSignature ausente (normal si se firmó ad-hoc con ldid/TrollStore)")

    return ok, problems, notes


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--app", help="ruta a Payload/3106.app")
    ap.add_argument("--ipa", help="ruta al .ipa")
    ap.add_argument("--extract-audit", action="store_true", help="extrae el .ipa y audita la .app")
    ap.add_argument("--inject", action="store_true", help="inyecta LC_LOAD_DYLIB si falta")
    a = ap.parse_args()

    target = a.app
    tmp = None
    if a.ipa:
        tmp = tempfile.mkdtemp(prefix="ge_audit_")
        with zipfile.ZipFile(a.ipa) as z:
            z.extractall(tmp)
        payload = os.path.join(tmp, "Payload")
        apps = [d for d in os.listdir(payload) if d.endswith(".app")] if os.path.isdir(payload) else []
        if not apps:
            print("AUDIT_FAIL\nEl .ipa no tiene Payload/*.app")
            return 2
        target = os.path.join(payload, apps[0])
        print("== IPA: %s" % a.ipa)
        print("== app: %s" % target)

    if not target:
        print("Falta --app o --ipa")
        return 2

    ok, problems, notes = audit_app(target, inject=a.inject)
    for n in notes:
        print("  · " + n)
    if problems:
        print("\nPROBLEMAS:")
        for p in problems:
            print("  [!] " + p)
    print("\n" + ("AUDIT_OK" if ok else "AUDIT_FAIL"))

    if tmp:
        shutil.rmtree(tmp, ignore_errors=True)
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
