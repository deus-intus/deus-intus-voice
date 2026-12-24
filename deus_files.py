"""Reads any file the founder adds in the phone app and turns it into plain text.

Recovered from the Omni Agent (03-Apps/deus-omni-agent, November 2026) and corrected.
deus_voice.py runs this file as a separate process with a time limit, so a damaged or
hostile file cannot stop the app. It never runs, unpacks to disk or changes the file.
Prints one JSON object: kind, about, text, pictures (JPEG files to look at), sound (a file to transcribe).
"""
from __future__ import annotations

import csv, io, json, re, sqlite3, subprocess, sys, tarfile, zipfile
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any, Iterable

LIMIT = 400_000          # characters of text kept from one file
PART = 60_000_000        # largest single part opened inside a zipped document
ROWS = 20_000            # rows read from one sheet
LOOK = 6                 # scanned pages or video stills looked at
MINUTES = 60             # longest recording transcribed

PICTURES = {".jpg", ".jpeg", ".png", ".webp", ".gif", ".heic", ".heif", ".tif", ".tiff", ".bmp"}
MEDIA = {".mp3", ".wav", ".m4a", ".aac", ".ogg", ".opus", ".flac", ".webm", ".mp4", ".mov", ".mkv", ".m4v"}
ARCHIVES = (".zip", ".tar", ".tgz", ".tar.gz", ".tar.bz2", ".tar.xz")
WORD = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
DRAW = "{http://schemas.openxmlformats.org/drawingml/2006/main}"


class Unreadable(Exception):
    """A reason the founder can understand."""


def part(archive: zipfile.ZipFile, name: str) -> bytes:
    if archive.getinfo(name).file_size > PART:
        raise Unreadable("This file unpacks to something far too large, so I stopped.")
    return archive.read(name)


def xml(data: bytes) -> ET.Element:
    if b"<!DOCTYPE" in data[:4000] or b"<!ENTITY" in data:  # never in a real Office file
        raise Unreadable("This document contains something unsafe, so I did not open it.")
    return ET.fromstring(data)


def table(rows: Iterable[list[str]]) -> str:
    rows = [[re.sub(r"\s+", " ", cell).replace("|", "/").strip() for cell in row] for row in rows]
    if not rows:
        return ""
    width = max(map(len, rows))
    lines = ["| " + " | ".join(row + [""] * (width - len(row))) + " |" for row in rows]
    return "\n".join([lines[0], "|" + " --- |" * width] + lines[1:])


# ---- one reader for each kind of file
def read_pdf(path: Path, work: Path) -> dict[str, Any]:
    import fitz
    with fitz.open(path) as book:
        if book.needs_pass:
            raise Unreadable("This PDF is locked with a password.")
        pages, pictures, skipped, size = [], [], 0, 0
        for number, page in enumerate(book, 1):
            words = page.get_text("text").strip()
            if len(words) < 20 and page.get_images():  # a scan: it has to be looked at
                if len(pictures) < LOOK:
                    target = work / f"page-{number}.jpg"
                    scale = min(1600 / max(page.rect.width, page.rect.height), 3)
                    page.get_pixmap(matrix=fitz.Matrix(scale, scale)).pil_save(str(target), format="JPEG", quality=85)
                    pictures.append({"label": f"Page {number}", "path": str(target)})
                else:
                    skipped += 1
            pages.append(f"[Page {number}]\n{words}")
            size += len(words)
            if size > LIMIT:
                break
        about = f"PDF, {len(book)} page" + ("s" if len(book) != 1 else "")
        if skipped:
            about += f"; {skipped} further scanned pages were not read"
        return {"kind": "PDF", "about": about, "text": "\n\n".join(pages), "pictures": pictures}


def number(value: str) -> float | None:
    cleaned = re.sub(r"[£$€,\s]", "", value)
    return float(cleaned) if re.fullmatch(r"-?\d+(\.\d+)?", cleaned) else None


def sheet_text(name: str, rows: list[list[str]], more: bool) -> str:
    rows = [row for row in rows if any(cell.strip() for cell in row)]
    if not rows:
        return f"[Sheet {name}] empty"
    head, body = rows[0], rows[1:]
    out = [f"[Sheet {name}] {len(body)} rows below the headings" + (" (there are more that I did not read)" if more else "")]
    sums = []
    for i, title in enumerate(head):
        values = [v for v in (number(row[i]) for row in body if i < len(row)) if v is not None]
        if len(values) > 1 and len(values) >= len(body) / 2:
            sums.append(f"{title or 'column ' + str(i + 1)}: total {round(sum(values), 4):g}, lowest {min(values):g}, highest {max(values):g}" if abs(sum(values)) < 1e6
                        else f"{title or 'column ' + str(i + 1)}: total {round(sum(values), 2)}, lowest {min(values)}, highest {max(values)}")
    if sums:  # added up here, so the model never has to. A totals row in the sheet would be counted too.
        out.append("Every number in each column added up, including any totals row already in the sheet: " + "; ".join(sums))
    return "\n".join(out) + "\n" + table([head] + body)


def read_sheet(path: Path, work: Path) -> dict[str, Any]:
    if path.suffix == ".xls":
        raise Unreadable("This is the old Excel format. Save it as .xlsx or .csv and add it again.")
    if path.suffix in (".csv", ".tsv"):
        words = decode(path.read_bytes())
        try:
            kind: Any = csv.Sniffer().sniff(words[:4000], ",;\t|")
        except csv.Error:
            kind = csv.excel
        rows = []
        for row in csv.reader(io.StringIO(words), kind):
            rows.append(row)
            if len(rows) > ROWS:
                break
        return {"kind": "Spreadsheet", "about": "Spreadsheet", "text": sheet_text(path.stem, rows, len(rows) > ROWS)}
    from openpyxl import load_workbook
    with zipfile.ZipFile(path) as z:
        if sum(i.file_size for i in z.infolist()) > PART * 5:
            raise Unreadable("This spreadsheet unpacks to something far too large, so I stopped.")
    book = load_workbook(path, data_only=True, read_only=True)
    out = []
    for sheet in book.worksheets:
        rows = []
        for row in sheet.iter_rows(values_only=True):
            rows.append(["" if v is None else str(v) for v in row])
            if len(rows) > ROWS:
                break
        out.append(sheet_text(sheet.title, rows, len(rows) > ROWS))
    names = ", ".join(book.sheetnames)
    book.close()
    return {"kind": "Spreadsheet", "about": "Spreadsheet with sheets: " + names, "text": "\n\n".join(out)}


def words_in(node: ET.Element) -> str:
    out = []
    for item in node.iter():
        if item.tag == WORD + "t":
            out.append(item.text or "")
        elif item.tag in (WORD + "tab", WORD + "br", WORD + "cr"):
            out.append(" ")
    return "".join(out).strip()


def read_word(path: Path, work: Path) -> dict[str, Any]:
    with zipfile.ZipFile(path) as z:
        body = xml(part(z, "word/document.xml")).find(WORD + "body")
    out = []

    def walk(parent: ET.Element) -> None:
        for block in parent:  # in reading order, so tables stay where the writer put them
            if block.tag == WORD + "p":
                text = words_in(block)
                if text:
                    style = block.find(f"{WORD}pPr/{WORD}pStyle")
                    level = re.fullmatch(r"[Hh]eading ?(\d)", style.get(WORD + "val", "") if style is not None else "")
                    listed = block.find(f"{WORD}pPr/{WORD}numPr") is not None
                    out.append(("#" * int(level[1]) + " " if level else "- " if listed else "") + text)
            elif block.tag == WORD + "tbl":
                out.append(table([[words_in(cell) for cell in row.findall(WORD + "tc")] for row in block.findall(WORD + "tr")]))
            elif block.tag in (WORD + "sdt", WORD + "sdtContent"):
                walk(block)
    if body is not None:
        walk(body)
    return {"kind": "Word document", "about": "Word document", "text": "\n\n".join(out)}


def read_slides(path: Path, work: Path) -> dict[str, Any]:
    out = []
    with zipfile.ZipFile(path) as z:
        slides = sorted((int(m[1]), n) for n in z.namelist() for m in [re.fullmatch(r"ppt/slides/slide(\d+)\.xml", n)] if m)
        for order, (_, name) in enumerate(slides, 1):
            lines = ["".join(t.text or "" for t in p.iter(DRAW + "t")).strip() for p in xml(part(z, name)).iter(DRAW + "p")]
            out.append(f"[Slide {order}]\n" + "\n".join(line for line in lines if line))
    return {"kind": "Presentation", "about": f"Presentation, {len(slides)} slides", "text": "\n\n".join(out)}


def read_database(path: Path, work: Path) -> dict[str, Any]:
    book = sqlite3.connect(f"file:{path}?mode=ro&immutable=1", uri=True)
    out = []
    try:
        names = [r[0] for r in book.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")]
        for name in names[:60]:
            safe = '"' + name.replace('"', '""') + '"'
            count = book.execute(f"SELECT COUNT(*) FROM {safe}").fetchone()[0]
            found = book.execute(f"SELECT * FROM {safe} LIMIT 5")
            head = [c[0] for c in found.description]
            rows = [["(data)" if isinstance(v, bytes) else "" if v is None else str(v)[:200] for v in r] for r in found]
            out.append(f"[Table {name}] {count} rows. The first few:\n" + table([head] + rows))
    except sqlite3.DatabaseError:
        raise Unreadable("This database is damaged or locked with a password.") from None
    finally:
        book.close()
    return {"kind": "Database", "about": f"Database with {len(names)} tables", "text": "\n\n".join(out)}


def read_archive(path: Path, work: Path) -> dict[str, Any]:
    items: list[tuple[str, int]] = []
    if zipfile.is_zipfile(path):
        with zipfile.ZipFile(path) as z:
            items = [(i.filename, i.file_size) for i in z.infolist() if not i.is_dir()]
    else:
        with tarfile.open(path, "r:*") as t:
            for member in t:
                if member.isfile():
                    items.append((member.name, member.size))
                if len(items) >= 5000:
                    break
    lines = [f"{name} ({max(1, size // 1024)} KB)" for name, size in items[:2000]]
    return {"kind": "Archive", "about": f"Archive holding {len(items)} files", "text": "Only the list of files was read, not what is in them.\n" + "\n".join(lines)}


def read_picture(path: Path, work: Path) -> dict[str, Any]:
    target = work / "picture.jpg"  # sips is part of macOS and understands iPhone photos
    done = subprocess.run(["/usr/bin/sips", "-s", "format", "jpeg", "-Z", "1600", str(path), "--out", str(target)], capture_output=True, timeout=40)
    if done.returncode or not target.exists():
        raise Unreadable("I could not open this picture.")
    return {"kind": "Picture", "about": "Picture", "text": "", "pictures": [{"label": "Picture", "path": str(target)}]}


def read_media(path: Path, work: Path) -> dict[str, Any]:
    only_local = ["-protocol_whitelist", "file,pipe"]  # a media file must not be able to fetch anything
    done = subprocess.run(["ffprobe", "-v", "error", *only_local, "-print_format", "json", "-show_format", "-show_streams", str(path)], capture_output=True, text=True, timeout=30)
    if done.returncode:
        raise Unreadable("I could not open this recording.")
    seen = json.loads(done.stdout)
    kinds = {s.get("codec_type") for s in seen.get("streams", []) if not (s.get("disposition") or {}).get("attached_pic")}
    length = float(seen.get("format", {}).get("duration") or 0)
    result: dict[str, Any] = {"kind": "Video" if "video" in kinds else "Recording", "text": "", "pictures": []}
    result["about"] = result["kind"] + (f", {int(length // 60)} min {int(length % 60)} sec" if length else "")
    if length > MINUTES * 60:
        result["about"] += f"; only the first {MINUTES} minutes were listened to"
    quiet = ["ffmpeg", "-nostdin", "-v", "error", "-y", *only_local]
    if "audio" in kinds:
        sound = work / "sound-%03d.mp3"  # ten-minute pieces, small enough for the speech service
        subprocess.run([*quiet, "-t", str(MINUTES * 60), "-i", str(path), "-vn", "-ac", "1", "-ar", "16000", "-b:a", "48k", "-f", "segment", "-segment_time", "600", str(sound)], capture_output=True, timeout=240)
        result["sound"] = [str(p) for p in sorted(work.glob("sound-*.mp3"))]
    if "video" in kinds:
        stills = min(LOOK, max(1, int(length // 5)))
        for i in range(stills):
            at = length * (i + 0.5) / stills
            target = work / f"still-{i}.jpg"
            subprocess.run([*quiet, "-ss", f"{at:.2f}", "-i", str(path), "-frames:v", "1", "-vf", "scale='min(1280,iw)':-2", str(target)], capture_output=True, timeout=40)
            if target.exists():
                result["pictures"].append({"label": f"Still at {int(at // 60)}:{int(at % 60):02d}", "path": str(target)})
    return result


def decode(data: bytes) -> str:
    for kind in ("utf-8-sig", "utf-16") if data[:2] in (b"\xff\xfe", b"\xfe\xff") else ("utf-8-sig",):
        try:
            return data.decode(kind)
        except UnicodeDecodeError:
            continue
    return data.decode("cp1252", "replace")


def read_text(path: Path, work: Path) -> dict[str, Any]:
    data = path.read_bytes()
    if b"\0" in data[:4000] and data[:2] not in (b"\xff\xfe", b"\xfe\xff"):
        raise Unreadable("I don't know how to read this type of file.")
    words = decode(data)
    if path.suffix in (".html", ".htm"):
        words = re.sub(r"(?is)<(script|style)\b.*?</\1>|<[^>]+>", " ", words)
        words = re.sub(r"[ \t]+", " ", words)
    return {"kind": "Text", "about": "Text file", "text": words}


def read(path: Path, work: Path) -> dict[str, Any]:
    name = path.name.lower()
    head = path.open("rb").read(16)
    if head.startswith(b"%PDF") or name.endswith(".pdf"):
        reader = read_pdf
    elif name.endswith((".xlsx", ".xlsm", ".xls", ".csv", ".tsv")):
        reader = read_sheet
    elif name.endswith(".docx"):
        reader = read_word
    elif name.endswith(".pptx"):
        reader = read_slides
    elif head.startswith(b"SQLite format 3"):
        reader = read_database
    elif path.suffix in PICTURES:
        reader = read_picture
    elif path.suffix in MEDIA:
        reader = read_media
    elif name.endswith(ARCHIVES):
        reader = read_archive
    else:
        reader = read_text
    try:
        result = reader(path, work)
    except Unreadable:
        raise
    except Exception:  # each library has its own errors, and all of them mean the same thing here
        raise Unreadable("This file is damaged, or is not the type its name says.") from None
    if len(result["text"]) > LIMIT:
        result["text"], result["about"] = result["text"][:LIMIT], result["about"] + "; very long, so only the first part was read"
    return result


if __name__ == "__main__":
    try:
        answer = read(Path(sys.argv[1]), Path(sys.argv[2]))
    except Unreadable as reason:
        answer = {"error": str(reason)}
    print(json.dumps(answer))
