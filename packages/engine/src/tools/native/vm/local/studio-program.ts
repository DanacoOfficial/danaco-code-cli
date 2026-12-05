// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/vm/local/studio-program.ts
// Responsibility:   Moduł studio-program.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: native/vm/local/studio-program — programy wbudowane sandboxa projektowego.
 *
 * Odpowiedzialność: moduł udostępnia treść programów osadzanych w obrazie sandboxa projektowego: program sesji
 * sterujący ekranem sesji, narzędziem głównym profilu, przesyłem plików przez katalog wymiany, arkuszem podglądu
 * oraz renderem finalnym, a także program nadrzędny narzędzia profilu animacji.
 *
 * Zależności: moduł nie korzysta z zależności zewnętrznych; treść programów jest przekazywana warstwie budowy obrazu.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

/**
 * Treść programu sesji osadzanego w obrazie sandboxa projektowego. Program steruje ekranem sesji, narzędziem głównym
 * profilu, przesyłem plików przez katalog wymiany, arkuszem podglądu oraz renderem finalnym; ścieżki i ustawienia
 * pochodzą ze zmiennych środowiskowych kontenera oraz z pliku ustawień sesji.
 */
const STUDIO_PROGRAM = String.raw`#!/usr/bin/env python3
import contextlib
import fcntl
import json
import os
import re
import secrets
import shutil
import signal
import socket
import stat
import subprocess
import sys
import tarfile
import tempfile
import threading
import time
import zipfile

RASTER = (".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".tif", ".tiff")
VECTOR = (".svg",)
DOCUMENT = (".pdf",)
LAYERED = (".ora", ".kra")
PAGE = (".html", ".htm")
VIDEO = (".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v")
SCENE = (".blend",)
EDIT = (".kdenlive", ".mlt")
TYPES = (("raster", RASTER), ("wektor", VECTOR), ("dokument", DOCUMENT), ("warstwy", LAYERED), ("strona", PAGE),
         ("wideo", VIDEO), ("scena", SCENE), ("montaz", EDIT))
PROFILE_TYPES = {"grafika": RASTER + VECTOR + DOCUMENT + LAYERED, "strony": PAGE, "3d": SCENE, "animacja": PAGE + VIDEO, "wideo": EDIT + VIDEO}
SKIPPED = {"node_modules", ".git", "__pycache__"}
INKSCAPE_PREFERENCES = (
    '<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n'
    '<inkscape version="1" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape">\n'
    '  <group id="options"><group id="boot" enabled="0" /></group>\n'
    "</inkscape>\n"
)


def env(name):
    return os.environ[name]


def fail(text):
    print(text, file=sys.stderr, flush=True)
    sys.exit(1)


def emit(value):
    print(json.dumps(value, ensure_ascii=False), flush=True)


def read_json(path):
    try:
        with open(path, encoding="utf-8") as file:
            return json.load(file)
    except (OSError, ValueError):
        return None


def write_json(path, value):
    temporary = path + ".tmp-" + secrets.token_hex(4)
    with open(temporary, "w", encoding="utf-8") as file:
        json.dump(value, file, ensure_ascii=False)
    os.replace(temporary, path)


def settings():
    value = read_json(os.path.join(env("STUDIO_USTAWIENIA"), "ustawienia.json"))
    if not isinstance(value, dict):
        fail("brak ustawień sesji studia")
    return value


def logs():
    path = os.path.join(env("STUDIO_STAN"), "dzienniki")
    os.makedirs(path, exist_ok=True)
    return path


def background(arguments, log):
    target = open(os.path.join(logs(), log), "ab")
    return subprocess.Popen(arguments, stdin=subprocess.DEVNULL, stdout=target, stderr=subprocess.STDOUT,
                            cwd=env("STUDIO_PRACA"), start_new_session=True)


def until(condition, limit_s, what):
    deadline = time.monotonic() + limit_s
    while time.monotonic() < deadline:
        if condition():
            return
        time.sleep(0.05)
    raise RuntimeError("nie wystartował: " + what)


def listens(port):
    with socket.socket() as probe:
        probe.settimeout(0.2)
        return probe.connect_ex(("127.0.0.1", port)) == 0


def log_tail():
    parts = []
    with contextlib.suppress(OSError):
        for name in sorted(os.listdir(logs())):
            with open(os.path.join(logs(), name), "rb") as file:
                parts.append(name + ": " + file.read()[-300:].decode("utf-8", "replace").strip())
    return " | ".join(parts)[-800:]


# --- ekran i narzędzie główne ---------------------------------------------------------------

def prepare_home():
    path = os.path.join(env("HOME"), ".config", "inkscape", "preferences.xml")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as file:
        file.write(INKSCAPE_PREFERENCES)
    os.makedirs(env("XDG_RUNTIME_DIR"), mode=0o700, exist_ok=True)


def start():
    config = settings()
    state = env("STUDIO_STAN")
    os.makedirs(state, exist_ok=True)
    limit = float(config["start_s"])
    try:
        prepare_home()
        bus = config.get("magistrala") or ""
        if bus and shutil.which("dbus-daemon"):
            background(["dbus-daemon", "--session", "--address", "unix:path=" + bus, "--nofork", "--nopidfile"], "dbus.log")
            until(lambda: os.path.exists(bus), limit, "dbus-daemon")
        display = config["ekran"]
        background(["Xvfb", display, "-screen", "0", config["rozdzielczosc"], "-nolisten", "tcp", "-noreset",
                    "+extension", "GLX", "+extension", "RANDR"], "xvfb.log")
        until(lambda: os.path.exists("/tmp/.X11-unix/X" + display.lstrip(":")), limit, "Xvfb")
        if config["menedzer_okien"]:
            background(config["menedzer_okien"], "okna.log")
        with open(os.path.join(env("STUDIO_USTAWIENIA"), "haslo-vnc"), encoding="utf-8") as file:
            password = file.read().strip()
        password_file = os.path.join(env("HOME"), ".vnc-haslo")
        subprocess.run(["x11vnc", "-storepasswd", password, password_file], stdout=subprocess.DEVNULL,
                       stderr=subprocess.DEVNULL, check=True)
        vnc = int(config["port_vnc"])
        background(["x11vnc", "-display", display, "-rfbport", str(vnc), "-rfbportv6", "-1", "-rfbauth", password_file,
                    "-forever", "-shared", "-noxdamage", "-quiet"], "x11vnc.log")
        until(lambda: listens(vnc), limit, "x11vnc")
        preview = int(config["port_podgladu"])
        background(["websockify", "--web", config["novnc"], "0.0.0.0:" + str(preview), "127.0.0.1:" + str(vnc)], "websockify.log")
        until(lambda: listens(preview), limit, "websockify")
        run_tool(config, config["profil"])
        write_json(os.path.join(state, "gotowe.json"), {"czas": time.time()})
    except (OSError, RuntimeError, KeyError, ValueError, subprocess.SubprocessError) as error:
        write_json(os.path.join(state, "blad.json"), {"blad": str(error), "dzienniki": log_tail()})
    signal.signal(signal.SIGCHLD, signal.SIG_IGN)
    while True:
        signal.pause()


def readiness(limit):
    state = env("STUDIO_STAN")
    deadline = time.monotonic() + float(limit)
    while time.monotonic() < deadline:
        error = read_json(os.path.join(state, "blad.json"))
        if isinstance(error, dict):
            fail("sandbox nie wystartował: " + str(error.get("blad")) + " (" + str(error.get("dzienniki") or "") + ")")
        if os.path.exists(os.path.join(state, "gotowe.json")):
            emit({"gotowe": True})
            return
        time.sleep(0.2)
    fail("sandbox nie wystartował w " + str(limit) + " s: " + log_tail())


def alive(pid):
    try:
        with open("/proc/%d/stat" % pid, encoding="utf-8") as file:
            return file.read().rsplit(") ", 1)[-1][:1] not in ("Z", "X")
    except OSError:
        return False


def stop_group(pid):
    try:
        os.killpg(pid, signal.SIGTERM)
    except ProcessLookupError:
        return
    deadline = time.monotonic() + 5
    while alive(pid) and time.monotonic() < deadline:
        time.sleep(0.1)
    if alive(pid):
        with contextlib.suppress(ProcessLookupError):
            os.killpg(pid, signal.SIGKILL)


def latest_project_file(extension):
    project = env("STUDIO_PROJEKT")
    try:
        entries = [e for e in os.scandir(project) if not e.name.startswith(".") and e.name.lower().endswith(extension)
                   and e.is_file(follow_symlinks=False)]
    except OSError:
        return None
    return max(entries, key=lambda e: e.stat(follow_symlinks=False).st_mtime).path if entries else None


def project_composition():
    project = env("STUDIO_PROJEKT")
    try:
        candidates = [project] + sorted(e.path for e in os.scandir(project) if e.is_dir(follow_symlinks=False)
                                        and not e.name.startswith(".") and e.name not in SKIPPED)
    except OSError:
        return None
    for directory in candidates:
        index = os.path.join(directory, "index.html")
        with contextlib.suppress(OSError):
            if os.path.isfile(index) and not os.path.islink(index):
                with open(index, "rb") as file:
                    if b"data-composition-id" in file.read(65536):
                        return directory
    return None


def tree_size(directory):
    total = 0
    for root, directories, files in os.walk(directory, followlinks=False):
        directories[:] = [d for d in directories if d not in SKIPPED and not d.startswith(".")]
        for name in files:
            with contextlib.suppress(OSError):
                total += os.lstat(os.path.join(root, name)).st_size
    return total


def load_project_work(config, tool_name):
    work = env("STUDIO_PRACA")
    extension = (config.get("rozszerzenia_pracy") or {}).get(tool_name)
    if extension:
        source = latest_project_file(extension)
        if source is None:
            return []
        target = os.path.join(work, os.path.basename(source))
        if not os.path.exists(target):
            shutil.copy2(source, target)
        return [target]
    if tool_name and tool_name == config.get("narzedzie_kompozycji"):
        source = project_composition()
        if source is None or tree_size(source) > int(config["kompozycja_maks_b"]):
            return []
        target = os.path.join(work, "kompozycja" if source == env("STUDIO_PROJEKT") else os.path.basename(source))
        if not os.path.exists(target):
            shutil.copytree(source, target, symlinks=True,
                            ignore=lambda _d, names: [n for n in names if n in SKIPPED or n.startswith(".")])
    return []


def run_tool(config, profile):
    command = list((config.get("narzedzia") or {}).get(profile) or [])
    name = os.path.basename(command[0]) if command else ""
    try:
        loaded = load_project_work(config, name)
    except OSError:
        loaded = []
    command = command + loaded
    record_path = os.path.join(env("STUDIO_STAN"), "narzedzie.json")
    previous = read_json(record_path) or {}
    pid = int(previous.get("pid") or 0)
    closed = ""
    if pid and alive(pid):
        if previous.get("polecenie") == command:
            write_json(record_path, {**previous, "profil": profile})
            return {"profil": profile, "narzedzie": name or None}
        closed = str(previous.get("nazwa") or "")
        stop_group(pid)
    process = background(command, "narzedzie-" + profile + ".log") if command else None
    write_json(record_path, {"pid": process.pid if process else 0, "polecenie": command, "nazwa": name, "profil": profile})
    result = {"profil": profile, "narzedzie": name or None}
    if loaded:
        result["wczytano"] = loaded
    if closed:
        result["zamkniete_narzedzie"] = closed
        result["uwaga"] = ("narzędzie " + closed + " zostało zamknięte bez zapisu: niezapisana praca w jego oknie przepadła, pliki w "
                           + env("STUDIO_PRACA") + " zostały")
    return result


# --- pliki ------------------------------------------------------------------------------------

def safe_path(text):
    work = env("STUDIO_PRACA")
    parts = [c for c in str(text).replace("\\", "/").split("/") if c not in ("", ".")]
    if not parts or str(text).startswith("/") or ".." in parts:
        raise ValueError("niedozwolona ścieżka: " + repr(text) + " (względna wobec " + work + ", bez ..)")
    return os.path.join(work, *parts)


def upload(archive, replace):
    work = env("STUDIO_PRACA")
    if replace == "1":
        for entry in os.listdir(work):
            if entry == ".podglad":
                continue
            path = os.path.join(work, entry)
            if os.path.isdir(path) and not os.path.islink(path):
                shutil.rmtree(path)
            else:
                os.remove(path)
    count = 0
    try:
        with tarfile.open(archive, "r:*") as tar:
            for member in tar:
                if not (member.isfile() or member.isdir()):
                    continue
                tar.extract(member, work, filter="data")
                count += member.isfile()
    finally:
        with contextlib.suppress(OSError):
            os.remove(archive)
    emit({"plikow": count, "katalog": work})


def download(archive, paths):
    work = env("STUDIO_PRACA")
    try:
        full = [safe_path(p) for p in paths]
    except ValueError as error:
        fail(str(error))
    existing = [p for p in full if os.path.lexists(p)]
    if not existing:
        fail("nie znaleziono żadnej ze wskazanych ścieżek w " + work)
    skipped = []
    cache = [0]

    def keep(info):
        name = os.path.basename(info.name)
        if name == "__pycache__" or name.endswith(".pyc"):
            cache[0] += 1
            return None
        if info.isfile() or info.isdir():
            info.uid = info.gid = 0
            info.uname = info.gname = ""
            return info
        skipped.append(info.name)
        return None

    with tarfile.open(archive, "w:gz", compresslevel=3) as tar:
        for path in existing:
            tar.add(path, arcname=os.path.relpath(path, work), recursive=True, filter=keep)
    emit({"pominiete": skipped[:50], "pamiec_podreczna": cache[0]})


# --- arkusz podglądu --------------------------------------------------------------------------

def kind_of(path):
    extension = os.path.splitext(path)[1].lower()
    for kind, extensions in TYPES:
        if extension in extensions:
            return kind
    return ""


def candidates(work, depth):
    found = []
    base = work.rstrip("/").count("/")
    for root, directories, files in os.walk(work, followlinks=False):
        directories[:] = [d for d in directories if not d.startswith(".") and d not in SKIPPED and root.count("/") - base < depth]
        for name in files:
            if name.startswith("."):
                continue
            path = os.path.join(root, name)
            with contextlib.suppress(OSError):
                info = os.lstat(path)
                if stat.S_ISREG(info.st_mode) and kind_of(path):
                    found.append((info.st_mtime_ns, path))
    return found


def current_source(work, profile, depth):
    files = candidates(work, depth)
    preferred = [item for item in files if os.path.splitext(item[1])[1].lower() in PROFILE_TYPES.get(profile, ())]
    pool = preferred or files
    if not pool:
        fail("w " + work + " nie ma pliku, z którego powstaje arkusz (obraz, SVG, PDF, strona, wideo, scena .blend, projekt montażu)")
    return max(pool)[1]


def settle(path, quiet_s, limit_s):
    deadline = time.monotonic() + limit_s
    last = os.stat(path).st_mtime_ns
    while time.monotonic() < deadline:
        time.sleep(quiet_s)
        now = os.stat(path).st_mtime_ns
        if now == last:
            return
        last = now


def tool_call(arguments, limit, cwd):
    process = subprocess.Popen(arguments, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                               cwd=cwd, start_new_session=True)
    try:
        output, _ = process.communicate(timeout=limit)
    except subprocess.TimeoutExpired:
        with contextlib.suppress(ProcessLookupError):
            os.killpg(process.pid, signal.SIGKILL)
        process.communicate()
        raise RuntimeError(os.path.basename(arguments[0]) + ": przekroczony czas " + str(limit) + " s")
    if process.returncode != 0:
        raise RuntimeError(os.path.basename(arguments[0]) + ": kod " + str(process.returncode) + ": "
                           + output.decode("utf-8", "replace").strip()[-200:])
    return output.decode("utf-8", "replace")


def images_in(directory, prefix):
    return sorted(os.path.join(directory, n) for n in os.listdir(directory) if n.startswith(prefix) and n.endswith(".png"))


def tiles_for(kind, path, sheet, scratch, note):
    from PIL import Image

    limit = float(sheet["narzedzia_s"])
    width = int(sheet["kafel"][0])
    if kind == "raster":
        with Image.open(path) as image:
            note["wymiary"] = "%dx%d" % image.size
            return [("obraz", image.convert("RGBA").copy())]
    if kind == "warstwy":
        with zipfile.ZipFile(path) as archive, archive.open("mergedimage.png") as member, Image.open(member) as image:
            note["wymiary"] = "%dx%d" % image.size
            return [("obraz", image.convert("RGBA").copy())]
    if kind == "wektor":
        target = os.path.join(scratch, "wektor.png")
        if shutil.which("rsvg-convert"):
            tool_call(["rsvg-convert", "-w", str(width * 2), "-o", target, path], limit, scratch)
        else:
            tool_call(["inkscape", path, "--export-type=png", "--export-filename=" + target, "-w", str(width * 2)], limit, scratch)
        return [("wektor", Image.open(target))]
    if kind == "dokument":
        tool_call(["pdftoppm", "-png", "-r", "60", "-f", "1", "-l", str(sheet["strony"]), path, os.path.join(scratch, "strona")], limit, scratch)
        pages = images_in(scratch, "strona")
        note["strony_w_arkuszu"] = len(pages)
        return [("strona %d" % (i + 1), Image.open(p)) for i, p in enumerate(pages)]
    if kind == "strona":
        result = []
        for size in sheet["rozmiary_stron"]:
            target = os.path.join(scratch, "strona-%s.png" % size.replace("x", "-"))
            tool_call([sheet["przegladarka"], "--headless", "--no-sandbox", "--disable-gpu", "--hide-scrollbars",
                       "--window-size=" + size.replace("x", ","), "--screenshot=" + target, "file://" + path], limit, scratch)
            result.append((size, Image.open(target)))
        return result
    if kind == "wideo":
        duration = float(tool_call(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", path],
                                   limit, scratch).strip() or 0)
        note["czas_trwania_s"] = round(duration, 2)
        count = max(1, int(sheet["klatki_wideo"]))
        result = []
        for i in range(count):
            moment = duration * (i + 0.5) / count
            target = os.path.join(scratch, "klatka-%d.png" % i)
            tool_call(["ffmpeg", "-nostdin", "-v", "error", "-y", "-ss", "%.3f" % moment, "-i", path, "-frames:v", "1", target], limit, scratch)
            result.append(("%.1f s" % moment, Image.open(target)))
        return result
    if kind == "scena":
        expression = "import bpy; bpy.context.scene.render.resolution_percentage = %d" % int(sheet["procent_sceny"])
        tool_call(["blender", "-b", path, "-noaudio", "-E", "BLENDER_WORKBENCH", "--python-expr", expression,
                   "-o", os.path.join(scratch, "scena_#"), "-F", "PNG", "-f", "1"], limit, scratch)
        return [("scena", Image.open(p)) for p in images_in(scratch, "scena_")]
    if kind == "montaz":
        result = []
        for frame in sheet["klatki_montazu"]:
            prefix = "montaz-%d-" % frame
            with contextlib.suppress(RuntimeError):
                tool_call(["melt", path, "in=%d" % frame, "out=%d" % frame, "-consumer",
                           "avformat:" + os.path.join(scratch, prefix + "%05d.png")], limit, scratch)
            found = images_in(scratch, prefix)
            if found:
                result.append(("klatka %d" % frame, Image.open(found[0])))
        return result
    return []


def font(size):
    from PIL import ImageFont

    try:
        return ImageFont.load_default(size=size)
    except TypeError:
        return ImageFont.load_default()


def compose(tiles, header, sheet):
    from PIL import Image, ImageDraw

    width, height = int(sheet["kafel"][0]), int(sheet["kafel"][1])
    columns = max(1, min(int(sheet["kolumny"]), len(tiles)))
    rows = (len(tiles) + columns - 1) // columns
    label = max(16, height // 10)
    gap = max(8, width // 40)
    top = label * 2
    canvas = Image.new("RGB", (columns * (width + gap) + gap, top + rows * (height + label + gap) + gap), (24, 27, 34))
    draw = ImageDraw.Draw(canvas)
    draw.text((gap, gap // 2), header, fill=(235, 238, 245), font=font(label))
    for index, (name, image) in enumerate(tiles):
        x = gap + (index % columns) * (width + gap)
        y = top + (index // columns) * (height + label + gap)
        frame = image.convert("RGBA")
        frame.thumbnail((width, height))
        backdrop = Image.new("RGBA", frame.size, (255, 255, 255, 255))
        backdrop.alpha_composite(frame)
        canvas.paste(backdrop.convert("RGB"), (x + (width - frame.width) // 2, y + (height - frame.height) // 2))
        draw.rectangle((x, y, x + width - 1, y + height - 1), outline=(70, 76, 90))
        draw.text((x, y + height + 2), name, fill=(200, 205, 215), font=font(max(12, label - 4)))
    return canvas


def text_tile(text, sheet):
    from PIL import Image, ImageDraw

    width, height = int(sheet["kafel"][0]), int(sheet["kafel"][1])
    image = Image.new("RGBA", (width, height), (245, 245, 245, 255))
    ImageDraw.Draw(image).multiline_text((12, 12), text, fill=(30, 30, 30), font=font(max(12, height // 16)))
    return image


def prune(preview, keep):
    sheets = sorted(n for n in os.listdir(preview) if re.fullmatch(r"arkusz-[0-9]{8}-[0-9]{6}-[0-9a-f]{6}\.png", n))
    for name in (sheets[:-keep] if keep > 0 else []):
        for extension in (".png", ".json"):
            with contextlib.suppress(OSError):
                os.remove(os.path.join(preview, name[:-4] + extension))


def build_sheet(order):
    config = settings()
    sheet = config["arkusz"]
    work = env("STUDIO_PRACA")
    profile = order.get("profil") or config.get("profil") or ""
    if order.get("plik"):
        source = safe_path(order["plik"])
        if not os.path.isfile(source) or os.path.islink(source):
            fail("nie ma pliku " + order["plik"] + " w " + work)
    else:
        source = current_source(work, profile, int(sheet["glebokosc"]))
    settle(source, float(order["stabilizacja_s"]), float(order["stabilizacja_maks_s"]))
    preview = os.path.join(work, ".podglad")
    os.makedirs(preview, exist_ok=True)
    relative = os.path.relpath(source, work)
    changed = os.stat(source).st_mtime_ns
    current = read_json(os.path.join(preview, "biezacy.json"))
    if (isinstance(current, dict) and current.get("zrodlo") == relative and current.get("zrodlo_mtime_ns") == changed
            and current.get("profil") == profile and os.path.isfile(os.path.join(preview, "arkusz-" + str(current.get("arkusz_id")) + ".png"))):
        return current, os.path.join(preview, "arkusz-" + current["arkusz_id"] + ".png")
    began = time.time()
    kind = kind_of(source) or "plik"
    note = {"typ": kind, "rozmiar_b": os.stat(source).st_size}
    scratch = tempfile.mkdtemp(dir=env("STUDIO_STAN"))
    try:
        try:
            tiles = tiles_for(kind, source, sheet, scratch, note)
        except (OSError, RuntimeError, ValueError, KeyError, zipfile.BadZipFile) as error:
            tiles = []
            note["bledy"] = [str(error)[:300]]
        if not tiles:
            tiles = [(os.path.basename(source), text_tile(relative + "\n" + kind + ", " + str(note["rozmiar_b"]) + " B", sheet))]
        note["kafelki"] = len(tiles)
        identifier = time.strftime("%Y%m%d-%H%M%S", time.localtime(began)) + "-" + secrets.token_hex(3)
        header = relative + " · " + profile + " · " + time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(began))
        image = compose(tiles, header, sheet)
    finally:
        shutil.rmtree(scratch, ignore_errors=True)
    png = os.path.join(preview, "arkusz-" + identifier + ".png")
    image.save(png, "PNG")
    finished = time.time()
    description = {
        "arkusz_id": identifier, "czas": round(finished, 3), "profil": profile, "zrodlo": relative, "zrodlo_mtime_ns": changed,
        "czas_generowania_s": round(finished - began, 2), "opoznienie_od_zapisu_s": round(max(0.0, finished - changed / 1e9), 2),
        "ocena": note, "uzupelnienie": {}, "pliki_dodatkowe": {},
    }
    write_json(os.path.join(preview, "arkusz-" + identifier + ".json"), description)
    write_json(os.path.join(preview, "biezacy.json"), description)
    prune(preview, int(sheet["zachowaj"]))
    return description, png


def sheet_command(raw):
    order = json.loads(raw)
    try:
        description, png = build_sheet(order)
    except ValueError as error:
        fail(str(error))
    if order.get("wyjscie"):
        shutil.copyfile(png, order["wyjscie"])
    emit(description)


# --- render finalny ---------------------------------------------------------------------------

def compose_video(spec, prefix):
    directory = spec["katalog"]
    frames = sorted(int(m.group(1)) for n in os.listdir(directory) if (m := re.fullmatch(r"klatka_(\d+)\.png", n)))
    if len(frames) < 2:
        return ""
    fps = spec.get("fps")
    if not fps:
        try:
            with open(spec["fps_plik"], encoding="utf-8") as file:
                fps = float(file.read())
        except (OSError, ValueError):
            fps = float(spec["fps_domyslne"])
    result = subprocess.run([*prefix, "ffmpeg", "-nostdin", "-v", "error", "-y", "-framerate", "%.4f" % float(fps), "-start_number", str(frames[0]),
                             "-i", os.path.join(directory, "klatka_%04d.png"), "-c:v", "libx264", "-pix_fmt", "yuv420p",
                             "-crf", str(spec["crf"]), "-threads", str(spec["watki"]), spec["plik"]],
                            stdin=subprocess.DEVNULL, capture_output=True)
    if result.returncode != 0:
        return "sekwencja klatek zapisana, ale ffmpeg nie złożył MP4: " + result.stderr.decode("utf-8", "replace").strip()[-150:]
    return ""


def render(order_path):
    with open(order_path, encoding="utf-8") as file:
        order = json.load(file)
    record = os.path.join(order["stan"], "stan.json")
    write_json(record, {"stan": "w kolejce"})
    lock = open(os.path.join(order["blokada"], "render.lock"), "a")
    fcntl.flock(lock, fcntl.LOCK_EX)
    began = time.time()
    write_json(record, {"stan": "trwa", "start": began})
    if order.get("katalog"):
        os.makedirs(order["katalog"], exist_ok=True)
    expired = threading.Event()
    process = subprocess.Popen([*order["priorytet"], *order["polecenie"]], cwd=order["wyniki"], stdin=subprocess.DEVNULL,
                               stdout=subprocess.PIPE, stderr=subprocess.STDOUT, start_new_session=True)

    def expire():
        expired.set()
        with contextlib.suppress(ProcessLookupError):
            os.killpg(process.pid, signal.SIGKILL)

    timer = threading.Timer(float(order["maks_s"]), expire)
    timer.start()
    for raw in process.stdout:
        sys.stdout.write(raw.decode("utf-8", "replace"))
        sys.stdout.flush()
    code = process.wait()
    timer.cancel()
    message = "przekroczony limit czasu renderu (" + str(order["maks_s"]) + " s)" if expired.is_set() else ""
    if code == 0 and order.get("skladanie"):
        message = compose_video(order["skladanie"], order["priorytet"])
    write_json(record, {"stan": "gotowe" if code == 0 else "blad", "kod": code, "start": began, "koniec": time.time(), "komunikat": message})
    sys.exit(code)


def main():
    command = sys.argv[1] if len(sys.argv) > 1 else ""
    arguments = sys.argv[2:]
    if command == "start":
        start()
    elif command == "gotowosc" and len(arguments) == 1:
        readiness(arguments[0])
    elif command == "narzedzie" and len(arguments) == 1:
        emit(run_tool(settings(), arguments[0]))
    elif command == "przeslij" and len(arguments) == 2:
        upload(arguments[0], arguments[1])
    elif command == "pobierz" and len(arguments) >= 2:
        download(arguments[0], arguments[1:])
    elif command == "arkusz" and len(arguments) == 1:
        sheet_command(arguments[0])
    elif command == "render" and len(arguments) == 1:
        render(arguments[0])
    else:
        fail("użycie: studio-sesja start | gotowosc S | narzedzie PROFIL | przeslij ARCHIWUM 0|1 | pobierz ARCHIWUM ŚCIEŻKA… | arkusz JSON | render ZLECENIE")


if __name__ == "__main__":
    main()
`;

/**
 * Treść programu nadrzędnego narzędzia głównego profilu animacji. Program uruchamia przeglądarkę ze stroną oczekiwania,
 * a gdy w katalogu pracy pojawia się kompozycja, uruchamia w jej katalogu podgląd kompozycji oraz otwiera jej widok.
 */
const COMPOSITION_WRAPPER = String.raw`#!/usr/bin/env bash
PORT="$STUDIO_PORT_KOMPOZYCJI"
BROWSER="$STUDIO_PRZEGLADARKA"
WORK="$STUDIO_PRACA"
LOGS="$STUDIO_STAN/dzienniki"
PAGE="$STUDIO_STAN/hyperframes-oczekiwanie.html"
mkdir -p "$LOGS"
cat > "$PAGE" <<'HTML'
<!doctype html><meta charset="utf-8"><title>HyperFrames Studio</title>
<body style="font:20px sans-serif;background:#10131a;color:#dfe6f3;padding:48px">
<h1>HyperFrames Studio</h1>
<p>Podgląd osi czasu uruchomi się sam, gdy w katalogu pracy pojawi się kompozycja: katalog z plikiem index.html zawierającym data-composition-id.</p>
</body>
HTML
"$BROWSER" "$@" "file://$PAGE" &
BROWSER_PID=$!
composition() {
  local file
  while IFS= read -r file; do
    if grep -q 'data-composition-id' "$file" 2>/dev/null; then
      dirname "$file"
      return 0
    fi
  done < <(find "$WORK" -maxdepth 4 -name index.html -not -path '*/.*' -not -path '*/node_modules/*' 2>/dev/null | sort)
  return 1
}
current=""
PREVIEW=""
while kill -0 "$BROWSER_PID" 2>/dev/null; do
  found=$(composition)
  if [ -n "$found" ] && [ "$found" != "$current" ]; then
    if [ -n "$PREVIEW" ]; then
      pkill -P "$PREVIEW" 2>/dev/null
      kill "$PREVIEW" 2>/dev/null
    fi
    (cd "$found" && exec hyperframes preview --foreground --port "$PORT") > "$LOGS/hyperframes-preview.log" 2>&1 &
    PREVIEW=$!
    current=$found
    for _ in $(seq 120); do
      (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null && break
      sleep 0.5
    done
    "$BROWSER" "$@" "http://127.0.0.1:$PORT/#project/$(basename "$found")" > /dev/null 2>&1 &
  fi
  sleep 2
done
`;

export { STUDIO_PROGRAM, COMPOSITION_WRAPPER };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
