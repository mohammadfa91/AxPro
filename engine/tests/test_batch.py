from __future__ import annotations

import json
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.request

from PIL import Image, ImageDraw

ENGINE_DIR = Path(__file__).resolve().parent.parent
PYTHON_BIN = Path(sys.executable)


class BatchProcessingTests(unittest.TestCase):
    def setUp(self) -> None:
        self.proc = subprocess.Popen(
            [str(PYTHON_BIN), str(ENGINE_DIR / "main.py"), "--port", "0"],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        assert self.proc.stdout is not None
        line = self.proc.stdout.readline().strip()
        self.assertTrue(line.startswith("AXPRO_ENGINE_READY "), f"Unexpected handshake: {line}")
        port = json.loads(line.split(" ", 1)[1])["port"]
        self.base = f"http://127.0.0.1:{port}"

    def tearDown(self) -> None:
        try:
            urllib.request.urlopen(urllib.request.Request(f"{self.base}/shutdown", method="POST"), timeout=5)
            self.proc.wait(timeout=5)
        except Exception:
            if self.proc.poll() is None:
                self.proc.kill()
                self.proc.wait(timeout=5)

    def test_batch_convert_resize_trim_and_rename(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            in_dir = tmp_dir / "in"
            out_dir = tmp_dir / "out"
            in_dir.mkdir()

            for i, name in enumerate(["alpha.png", "beta.png"]):
                im = Image.new("RGBA", (200, 200), (0, 0, 0, 0))
                draw = ImageDraw.Draw(im)
                draw.rectangle([40, 40, 159, 159], fill=(50 + i * 60, 140, 220, 255))
                im.save(in_dir / name)

            req = urllib.request.Request(
                f"{self.base}/batch/start",
                data=json.dumps({
                    "input_dir": str(in_dir),
                    "output_dir": str(out_dir),
                    "format": "webp",
                    "quality": 85,
                    "resize_mode": "max_dim",
                    "resize_value": 60,
                    "preset": "trim_alpha",
                    "rename_template": "{stem}_{index:03d}_{width}x{height}",
                }).encode(),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=10) as resp:
                started = json.loads(resp.read().decode())
            job_id = started["job_id"]

            final_job = started
            for _ in range(50):
                with urllib.request.urlopen(f"{self.base}/batch/status/{job_id}", timeout=5) as resp:
                    final_job = json.loads(resp.read().decode())
                if final_job["status"] in ("completed", "cancelled", "error"):
                    break
                time.sleep(0.1)

            self.assertEqual(final_job["status"], "completed")
            self.assertEqual(final_job["succeeded"], 2)
            self.assertEqual(final_job["failed"], 0)
            outputs = [Path(p) for p in final_job["outputs"]]
            self.assertEqual(len(outputs), 2)
            for out_p in outputs:
                self.assertTrue(out_p.is_file())
                self.assertEqual(out_p.suffix.lower(), ".webp")
                self.assertIn("_60x60", out_p.stem)
                with Image.open(out_p) as res_im:
                    self.assertEqual(res_im.size, (60, 60))


if __name__ == "__main__":
    unittest.main()
