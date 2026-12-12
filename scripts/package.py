"""Package a built plugin from a fixed list of distributable files."""

import hashlib
import json
import re
import zipfile
from pathlib import Path


root = Path(__file__).resolve().parents[1]
manifest = json.loads((root / "manifest.json").read_text(encoding="utf-8"))
files = [
    "manifest.json",
    "main.js",
    "LICENSE",
    "styles.css",
    "README.md",
    "THIRD-PARTY-NOTICES.txt",
    "vendor/siwc/LICENSE",
    "vendor/siwc/THIRD_PARTY_NOTICES.md",
]
readme = (root / "README.md").read_text(encoding="utf-8")
files += sorted(set(re.findall(r'src="(docs/screenshots/[a-z0-9-]+\.webp)"', readme)))

files.append("docs/media/sidebar-chat.webp")
archive = root / "sidebar-chat.zip"
with zipfile.ZipFile(archive, "w") as output:
    for name in files:
        data = (root / name).read_bytes()
        if not data:
            raise ValueError(f"Empty file: {name}")
        # Use fixed timestamps and permissions regardless of the build machine.
        entry = zipfile.ZipInfo(name)
        entry.create_system = 3
        entry.external_attr = 0o100644 << 16
        output.writestr(entry, data, compress_type=zipfile.ZIP_DEFLATED)

with zipfile.ZipFile(archive) as result:
    if result.namelist() != files or any(result.read(f) != (root / f).read_bytes() for f in files):
        raise ValueError("ZIP contents differ from the build")

print(f"Verified {len(files)} files for {manifest['id']} {manifest['version']}")
print(f"SHA-256 {hashlib.sha256(archive.read_bytes()).hexdigest()}")
