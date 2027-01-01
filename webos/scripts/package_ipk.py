"""Package the webOS application files as an IPK."""

import io
import json
from pathlib import Path
import re
import sys
import tarfile
import tempfile
import time


def archive(entries):
    buffer = io.BytesIO()
    packaged_at = int(time.time())
    with tarfile.open(fileobj=buffer, mode="w:gz", format=tarfile.USTAR_FORMAT) as tar:
        for name, content in entries:
            member = tarfile.TarInfo("./" + name)
            member.size = len(content)
            member.mode = 0o644
            # Some TV verifiers treat tar's epoch-zero warning as a failure.
            member.mtime = packaged_at
            tar.addfile(member, io.BytesIO(content))
    return buffer.getvalue()


def ar_member(name, content):
    header = f"{name + '/':16}{0:<12}{0:<6}{0:<6}{'100644':8}{len(content):<10}`\n"
    return header.encode("ascii") + content + (b"\n" if len(content) % 2 else b"")


def main(root):
    manifest = json.loads((root / "appinfo.json").read_text(encoding="utf-8-sig"))
    app_id, version = manifest["id"], manifest["version"]
    for value in (app_id, version):
        if not re.fullmatch(r"[a-z0-9][a-z0-9.\-]*", value):
            raise ValueError("Invalid package ID or version")

    files = [root / "appinfo.json", root / manifest["main"]]
    for directory in ("assets", "css", "js", "vendor"):
        folder = root / directory
        if not folder.is_dir():
            raise FileNotFoundError(folder)
        files.extend(
            path for path in sorted(folder.rglob("*"))
            if path.is_file() and path.suffix.lower() != ".bak"
        )
    for field in ("icon", "largeIcon", "splashBackground"):
        if manifest.get(field) and root / manifest[field] not in files:
            raise FileNotFoundError(manifest[field])

    prefix = f"usr/palm/applications/{app_id}/"
    payload = archive((prefix + path.relative_to(root).as_posix(), path.read_bytes()) for path in files)
    metadata = (
        f"Package: {app_id}\nVersion: {version}\nArchitecture: all\n"
        "Section: misc\nPriority: optional\nMaintainer: EDU\nDescription: EDU-IPTV PRO\n"
    ).encode("utf-8")
    content = b"!<arch>\n" + b"".join((
        ar_member("debian-binary", b"2.0\n"),
        ar_member("control.tar.gz", archive([("control", metadata)])),
        ar_member("data.tar.gz", payload),
    ))

    dist = root / "dist"
    dist.mkdir(exist_ok=True)
    target = dist / f"{app_id}_{version}_all.ipk"
    with tempfile.NamedTemporaryFile(dir=dist, delete=False) as temporary:
        temporary.write(content)
    Path(temporary.name).replace(target)
    print(target)


if __name__ == "__main__":
    main(Path(sys.argv[1]).resolve())
