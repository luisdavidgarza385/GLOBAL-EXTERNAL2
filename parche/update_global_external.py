#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
update_global_external.py
-------------------------
Aplica los cambios directos posibles sobre IPA_ORIGINAL/STAR_HACKS_v4.ipa sin
corromper el Mach-O y genera IPA_LISTO/Global_External_v4.ipa:
  1) Info.plist: CFBundleDisplayName y CFBundleName -> "Global External"
  2) SHLic.dylib: reemplaza "[STAR HACKS] licencia OK" -> "[Global External] OK"
  3) LealAIM.dylib:
     - "sensi reyes" (0x5f8a3, slot de 29 bytes) -> "Global External"
     - "XENZOExternal" / "XENZO" / "Verdict" / "xenzoexternal" -> "Global External"
     - "Bypass" / "Bypassed" / "Bypassing" -> "Original"
  4) Opcional: --logo <ruta.png> y --bg <ruta.png> para incrustar el logotipo
     Apple neón (StarHacksLogo.png / VerdictLogo.png / GlobalLogo.png) y el
     fondo con corazoncito (SicksBills.jpg / GlobalBg.png).
  5) No aplica el bypass de licencias (la base es el IPA original).

Uso:
    python parche/update_global_external.py
    python parche/update_global_external.py --logo apple_neon.png --bg heart_bg.png
"""

import argparse
import os
import plistlib
import shutil
import struct
import tempfile
import zipfile


def write_bytes(buf: bytearray, offset: int, data: bytes):
    buf[offset: offset + len(data)] = data


def patch_cfstring(buf: bytearray, cf_off: int, new_ptr: int, new_len: int):
    # struct __builtin_CFString { uint64 isa; uint64 flags; uint64 ptr; uint64 len; }
    struct.pack_into("<QQ", buf, cf_off + 16, new_ptr, new_len)


def patch_leal_aim(path: str):
    with open(path, "rb") as f:
        buf = bytearray(f.read())

    # 1) Slot 0x5f8a3 (29 bytes disponibles antes de 0x5f8c1 "Activation key")
    target_str = b"Global External"
    assert buf[0x5f8a3:0x5f8a3 + 11] == b"sensi reyes", "Offset 0x5f8a3 inesperado"
    write_bytes(buf, 0x5f8a3, target_str + b"\x00" * (29 - len(target_str)))

    # Actualizar __cfstring que apuntan a 0x5f8a3 y marcas anteriores -> "Global External"
    for cf_off in (0x65288, 0x65b28, 0x66a68, 0x67c08, 0x67c28, 0x67c48):
        patch_cfstring(buf, cf_off, 0x5f8a3, len(target_str))

    # 2) "Bypassed" (0x605e3, 8 bytes) -> "Original" (8 bytes)
    assert buf[0x605e3:0x605eb] == b"Bypassed", "Offset 0x605e3 inesperado"
    write_bytes(buf, 0x605e3, b"Original")

    # Apuntar "Bypass" (cfstring @0x65a08) a "Original" (0x605e3, len=8)
    patch_cfstring(buf, 0x65a08, 0x605e3, 8)

    # 3) "Bypassing" UTF-16LE (0x634ee, 10 UTF-16 chars) -> "Original"
    assert buf[0x634ee:0x634ee + 18] == "Bypassing".encode("utf-16le"), "Offset 0x634ee inesperado"
    orig_u16 = "Original".encode("utf-16le") + b"\x00\x00\x00\x00"
    write_bytes(buf, 0x634ee, orig_u16)
    patch_cfstring(buf, 0x66b28, 0x634ee, 8)

    # 4) WhatsApp link (0x5f85b, 26 bytes exactos)
    old_wa = b"https://wa.me/+19729284838"
    new_wa = b"https://wa.me/+50232509982"
    if buf[0x5f85b:0x5f85b + len(old_wa)] == old_wa:
        write_bytes(buf, 0x5f85b, new_wa)

    with open(path, "wb") as f:
        f.write(buf)


def patch_shlic(path: str):
    with open(path, "rb") as f:
        buf = bytearray(f.read())

    old = b"[STAR HACKS] licencia OK"
    assert buf[0x105e8:0x105e8 + len(old)] == old, "Offset 0x105e8 inesperado"
    new = b"[Global External] OK\x00\x00\x00\x00"
    write_bytes(buf, 0x105e8, new)
    # Solo actualizamos la longitud en cfstring @0x147c0 (conservando el pointer con rebase/chained bits)
    struct.pack_into("<Q", buf, 0x147c0 + 24, 20)

    # 4) WhatsApp link (0x5f85b, 26 bytes exactos)
    old_wa = b"https://wa.me/+19729284838"
    new_wa = b"https://wa.me/+50232509982"
    if buf[0x5f85b:0x5f85b + len(old_wa)] == old_wa:
        write_bytes(buf, 0x5f85b, new_wa)

    with open(path, "wb") as f:
        f.write(buf)


def build_ipa(src_ipa: str, dst_ipa: str, logo_path: str = None, bg_path: str = None):
    if not os.path.isfile(src_ipa):
        raise FileNotFoundError(f"No existe el IPA origen: {src_ipa}")

    tmp = tempfile.mkdtemp(prefix="ge_ipa_")
    try:
        with zipfile.ZipFile(src_ipa) as z:
            z.extractall(tmp)

        payload = os.path.join(tmp, "Payload")
        apps = [d for d in os.listdir(payload) if d.endswith(".app")]
        if not apps:
            raise RuntimeError("No se encontró Payload/*.app")
        app_dir = os.path.join(payload, apps[0])

        # 1) Info.plist -> Global External
        plist_path = os.path.join(app_dir, "Info.plist")
        with open(plist_path, "rb") as f:
            plist = plistlib.load(f)
        plist["CFBundleDisplayName"] = "Global External"
        plist["CFBundleName"] = "Global External"
        with open(plist_path, "wb") as f:
            plistlib.dump(plist, f)

        # 2) Parchear strings seguros en dylibs
        shlic = os.path.join(app_dir, "SHLic.dylib")
        leal = os.path.join(app_dir, "LealAIM.dylib")
        if os.path.isfile(shlic):
            patch_shlic(shlic)
        if os.path.isfile(leal):
            patch_leal_aim(leal)

        # 3) Reemplazar / incrustar imágenes (Apple neón + GIF corazoncito)
        if logo_path and os.path.isfile(logo_path):
            for target_name in ("GlobalLogo.png", "StarHacksLogo.png", "VerdictLogo.png", "Icon.png"):
                shutil.copy2(logo_path, os.path.join(app_dir, target_name))
        if bg_path and os.path.isfile(bg_path):
            ext = os.path.splitext(bg_path)[1].lower() or ".gif"
            shutil.copy2(bg_path, os.path.join(app_dir, "GlobalBg" + ext))
            # Reemplaza también SicksBills.jpg para que LealAIM use el fondo nuevo
            shutil.copy2(bg_path, os.path.join(app_dir, "SicksBills.jpg"))

        os.makedirs(os.path.dirname(os.path.abspath(dst_ipa)), exist_ok=True)
        if os.path.exists(dst_ipa):
            os.remove(dst_ipa)
        with zipfile.ZipFile(dst_ipa, "w", zipfile.ZIP_DEFLATED) as z:
            for root, _dirs, files in os.walk(tmp):
                for fn in files:
                    full = os.path.join(root, fn)
                    rel = os.path.relpath(full, tmp)
                    z.write(full, rel)
        print(f"OK -> {dst_ipa} ({os.path.getsize(dst_ipa) / 1048576.0:.2f} MB)")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", default=os.path.join("IPA_ORIGINAL", "STAR_HACKS_v4.ipa"))
    ap.add_argument("--dst", default=os.path.join("IPA_LISTO", "Global_External_v4.ipa"))
    default_logo = os.path.join("proyecto", "assets", "GlobalLogo.png")
    default_bg = os.path.join("proyecto", "assets", "GlobalBg.gif")
    ap.add_argument("--logo", default=default_logo if os.path.isfile(default_logo) else None)
    ap.add_argument("--bg", default=default_bg if os.path.isfile(default_bg) else None)
    args = ap.parse_args()
    build_ipa(args.src, args.dst, args.logo, args.bg)
