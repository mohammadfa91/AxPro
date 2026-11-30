from __future__ import annotations

import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
import urllib.request

from PIL import Image

ENGINE_DIR = Path(__file__).resolve().parent.parent
PYTHON_BIN = Path(sys.executable)


class CodecAndExportTests(unittest.TestCase):
    def test_formats_and_export_round_trip(self) -> None:
        proc = subprocess.Popen(
            [str(PYTHON_BIN), str(ENGINE_DIR / "main.py"), "--port", "0"],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        try:
            assert proc.stdout is not None
            line = proc.stdout.readline().strip()
            self.assertTrue(line.startswith("AXPRO_ENGINE_READY "), f"Unexpected handshake: {line}")
            port = json.loads(line.split(" ", 1)[1])["port"]
            base = f"http://127.0.0.1:{port}"

            with urllib.request.urlopen(f"{base}/formats", timeout=5) as resp:
                fmts = json.loads(resp.read().decode())["formats"]
            fmt_ids = [f["id"] for f in fmts]
            for expected in ("png", "jpg", "webp", "avif", "heic", "jxl", "tiff", "bmp", "gif", "ico", "tga"):
                self.assertIn(expected, fmt_ids)

            with tempfile.TemporaryDirectory() as tmp:
                tmp_dir = Path(tmp)
                src = tmp_dir / "alpha_test.png"
                im = Image.new("RGBA", (128, 128), (0, 0, 0, 0))
                for y in range(24, 104):
                    for x in range(24, 104):
                        im.putpixel((x, y), (30, 160, 240, 200))
                im.save(src)

                for fmt in fmt_ids:
                    req_prev = urllib.request.Request(
                        f"{base}/image/export/preview",
                        data=json.dumps({
                            "path": str(src),
                            "format": fmt,
                            "quality": 82,
                            "lossless": fmt == "webp",
                            "matte_color": "#ff00ff",
                        }).encode(),
                        headers={"Content-Type": "application/json"},
                        method="POST",
                    )
                    with urllib.request.urlopen(req_prev, timeout=15) as resp:
                        prev = json.loads(resp.read().decode())
                    self.assertTrue(prev["preview_data_url"].startswith("data:image/png;base64,"))
                    self.assertGreater(prev["size_bytes"], 0)

                    out_file = tmp_dir / f"out.{fmt}"
                    req_save = urllib.request.Request(
                        f"{base}/image/export/save",
                        data=json.dumps({
                            "path": str(src),
                            "output_path": str(out_file),
                            "format": fmt,
                            "quality": 82,
                            "lossless": False,
                            "matte_color": "#ffffff",
                        }).encode(),
                        headers={"Content-Type": "application/json"},
                        method="POST",
                    )
                    with urllib.request.urlopen(req_save, timeout=15) as resp:
                        saved = json.loads(resp.read().decode())
                    self.assertTrue(Path(saved["saved_path"]).is_file())
                    self.assertGreater(saved["size_bytes"], 0)

                # Verify Save As resize_mode="max_dim"
                req_resized = urllib.request.Request(
                    f"{base}/image/export/preview",
                    data=json.dumps({
                        "path": str(src),
                        "format": "png",
                        "resize_mode": "max_dim",
                        "resize_value": 64,
                    }).encode(),
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with urllib.request.urlopen(req_resized, timeout=10) as resp:
                    resized = json.loads(resp.read().decode())
                self.assertEqual((resized["width"], resized["height"]), (64, 64))

            urllib.request.urlopen(urllib.request.Request(f"{base}/shutdown", method="POST"), timeout=5)
            proc.wait(timeout=5)
            self.assertEqual(proc.returncode, 0)
        finally:
            if proc.poll() is None:
                proc.kill()
                proc.wait(timeout=5)


if __name__ == "__main__":
    unittest.main()
