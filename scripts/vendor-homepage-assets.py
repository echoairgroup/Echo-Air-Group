#!/usr/bin/env python3
"""Download the public, licensed photos used by the Echo Air Group homepage.

The site serves these files from GitHub Pages instead of relying on expiring
Discord attachments or third-party hotlinks at visitor request time.
"""
from __future__ import annotations

import sys
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DESTINATION = ROOT / "assets" / "homepage"

# Unsplash photographs are used under the Unsplash License.
# The Commons aircraft photographs retain their file-page/licence credits in
# the homepage's "Photo credits & licences" disclosure.
ASSETS = {
    "hero-aircraft.jpg": "https://images.unsplash.com/photo-1436491865332-7a61a109cc05?auto=format&fit=crop&fm=jpg&w=2200&q=84",
    "story-aircraft.jpg": "https://images.unsplash.com/photo-1754857274074-1253c3f466a0?auto=format&fit=crop&fm=jpg&w=1400&q=84",
    "destination-paris.jpg": "https://images.unsplash.com/photo-1502602898657-3e91760cbb34?auto=format&fit=crop&fm=jpg&w=1100&q=82",
    "destination-greece.jpg": "https://images.unsplash.com/photo-1533105079780-92b9be482077?auto=format&fit=crop&fm=jpg&w=1100&q=82",
    "destination-london.jpg": "https://images.unsplash.com/photo-1513635269975-59663e0ac1ad?auto=format&fit=crop&fm=jpg&w=1100&q=82",
    "destination-worldwide.jpg": "https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&fm=jpg&w=1100&q=82",
    "gallery-long-haul.jpg": "https://images.unsplash.com/photo-1684014321327-16c2e5ffbe09?auto=format&fit=crop&fm=jpg&w=1400&q=82",
    "gallery-wing-view.jpg": "https://images.unsplash.com/photo-1771970714687-7b6c8ea5737d?auto=format&fit=crop&fm=jpg&w=1400&q=82",
    "gallery-cockpit.jpg": "https://images.unsplash.com/photo-1539109523166-85417acfcdb7?auto=format&fit=crop&fm=jpg&w=1400&q=82",
    "gallery-airport-night.jpg": "https://images.unsplash.com/photo-1689166373404-550dbcc7c1fd?auto=format&fit=crop&fm=jpg&w=1400&q=82",
    "gallery-above-clouds.jpg": "https://images.unsplash.com/photo-1774582119946-174ddf0b93b7?auto=format&fit=crop&fm=jpg&w=1400&q=82",
    "aircraft-a320.jpg": "https://upload.wikimedia.org/wikipedia/commons/3/30/Airbus_A320-200.jpg",
    "aircraft-a321neo.jpg": "https://upload.wikimedia.org/wikipedia/commons/4/43/Airbus_A321neo_%2835121126000%29.jpg",
    "aircraft-a319.jpg": "https://upload.wikimedia.org/wikipedia/commons/e/e9/Delta_Airbus_A319_at_DCA.jpg",
    "aircraft-b737-800.jpg": "https://upload.wikimedia.org/wikipedia/commons/4/4c/B737-800.jpg",
    "aircraft-b737-max8.jpg": "https://upload.wikimedia.org/wikipedia/commons/f/f9/Boeing_737_MAX_8.jpg",
    "aircraft-b787-8.jpg": "https://upload.wikimedia.org/wikipedia/commons/c/cf/Boeing_787-8_Dreamliner%28N787EX%29_%285895360549%29.jpg",
    "aircraft-b777-300er.jpg": "https://upload.wikimedia.org/wikipedia/commons/3/3d/KLM_Boeing_777-300ER_PH-BVG_%2831076091787%29.jpg",
    "aircraft-a350-900.jpg": "https://upload.wikimedia.org/wikipedia/commons/5/59/Aerof_a350_900.jpg",
    "aircraft-a380-800.jpg": "https://upload.wikimedia.org/wikipedia/commons/2/2e/AIRBUS_A380.jpg",
}

JPEG_SIGNATURE = b"\xff\xd8\xff"


def valid_jpeg(path: Path) -> bool:
    try:
        if path.stat().st_size < 12_000:
            return False
        with path.open("rb") as file:
            return file.read(3) == JPEG_SIGNATURE
    except OSError:
        return False


def download(name: str, url: str) -> None:
    target = DESTINATION / name
    if valid_jpeg(target):
        print(f"OK (cached): {name}")
        return

    request = urllib.request.Request(
        url,
        headers={
            "User-Agent": "EchoAirGroupHomepageAssets/1.0 (+https://github.com/echoairgroup/Echo-Air-Group)",
            "Accept": "image/jpeg,image/*;q=0.9,*/*;q=0.5",
        },
    )
    last_error: Exception | None = None
    for attempt in range(1, 4):
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                content_type = response.headers.get("Content-Type", "").split(";", 1)[0].lower()
                data = response.read(15_000_000 + 1)
            if content_type not in {"image/jpeg", "image/jpg"}:
                raise ValueError(f"{name}: expected JPEG, received {content_type or 'unknown content type'}")
            if len(data) > 15_000_000:
                raise ValueError(f"{name}: image exceeds 15 MB")
            if len(data) < 12_000 or not data.startswith(JPEG_SIGNATURE):
                raise ValueError(f"{name}: response is not a valid JPEG image")
            target.write_bytes(data)
            print(f"Downloaded: {name} ({len(data):,} bytes)")
            return
        except (OSError, ValueError, urllib.error.URLError) as error:
            last_error = error
            print(f"Attempt {attempt}/3 failed for {name}: {error}", file=sys.stderr)

    raise RuntimeError(f"Could not vendor required homepage image {name}: {last_error}")


def main() -> int:
    DESTINATION.mkdir(parents=True, exist_ok=True)
    for name, url in ASSETS.items():
        download(name, url)

    missing = [name for name in ASSETS if not valid_jpeg(DESTINATION / name)]
    if missing:
        print("Invalid/missing homepage images: " + ", ".join(missing), file=sys.stderr)
        return 1
    print(f"Verified all {len(ASSETS)} locally hosted homepage photos.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
