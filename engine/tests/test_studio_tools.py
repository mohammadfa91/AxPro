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
PLUGINS_DIR = ENGINE_DIR / "plugins"
PYTHON_BIN = Path(sys.executable)
LAB_SAMPLE = Path(r"E:\Project\Sims(Kashaneh)\Ashpazkhaneh repo\kitchen stuff - modified\1A\lab\s.jpg")


class StudioToolsAndPluginTests(unittest.TestCase):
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

    def _post_json(self, endpoint: str, payload: dict) -> dict:
        req = urllib.request.Request(
            f"{self.base}{endpoint}",
            data=json.dumps(payload).encode(),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=30) as resp:
            return json.loads(resp.read().decode())

    def _get_json(self, endpoint: str) -> dict:
        with urllib.request.urlopen(f"{self.base}{endpoint}", timeout=10) as resp:
            return json.loads(resp.read().decode())

    def test_tools_listing_and_hot_reload_plugin(self) -> None:
        listing = self._get_json("/tools")
        tool_ids = [t["id"] for t in listing["tools"]]
        self.assertIn("separate_items", tool_ids)
        self.assertIn("trim_pad", tool_ids)
        self.assertIn("sheet_packer", tool_ids)
        self.assertIn("border_halo_cleaner", tool_ids)
        self.assertEqual(listing["plugin_errors"], {})

        # Drop a temporary plugin and verify hot-reload discovers it
        temp_plugin = PLUGINS_DIR / "_temp_test_invert.py"
        # Watchdog ignores files starting with _; use non-underscore name and clean up in finally
        temp_plugin = PLUGINS_DIR / "temp_test_invert_999.py"
        try:
            temp_plugin.write_text(
                "from PIL import ImageOps\n"
                "from core.plugin_loader import ToolContext, ToolResult, axpro_tool\n"
                "@axpro_tool(id='temp_invert_999', name='Temp Invert', category='Plugins')\n"
                "def run(ctx: ToolContext) -> ToolResult:\n"
                "    rgb = ctx.image.convert('RGB')\n"
                "    return ToolResult(summary='Inverted', image=ImageOps.invert(rgb).convert('RGBA'))\n",
                encoding="utf-8",
            )
            # Wait briefly for watchdog auto-reload, or verify via /tools
            found = False
            for _ in range(15):
                cur = self._get_json("/tools")
                if any(t["id"] == "temp_invert_999" for t in cur["tools"]):
                    found = True
                    break
                time.sleep(0.15)
            self.assertTrue(found, "Watchdog did not hot-reload new plugin in time")
        finally:
            if temp_plugin.exists():
                temp_plugin.unlink()
            self._post_json("/tools/reload", {})

    def test_separate_items_preview_and_extract_and_pack(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            out_dir = tmp_dir / "extracted"

            if LAB_SAMPLE.is_file():
                sample_path = LAB_SAMPLE
            else:
                sample_path = tmp_dir / "sheet.jpg"
                im = Image.new("RGB", (300, 160), (255, 255, 255))
                draw = ImageDraw.Draw(im)
                draw.rectangle([20, 20, 120, 120], fill=(200, 40, 40))
                draw.ellipse([170, 20, 270, 120], fill=(40, 120, 220))
                im.save(sample_path)

            preview = self._post_json(
                "/tools/run",
                {
                    "tool_id": "separate_items",
                    "path": str(sample_path),
                    "params": {"fg_seed_thresh": 18.0, "bg_flood_thresh": 0.0, "min_item_area": 120},
                    "preview": True,
                },
            )
            self.assertGreaterEqual(len(preview["overlays"]), 2)
            self.assertTrue((preview.get("result_data_url") or "").startswith("data:image/png;base64,"))
            self.assertGreaterEqual(len(preview["metadata"].get("items", [])), 2)

            extracted = self._post_json(
                "/tools/run",
                {
                    "tool_id": "separate_items",
                    "path": str(sample_path),
                    "params": {
                        "fg_seed_thresh": 18.0,
                        "bg_flood_thresh": 0.0,
                        "min_item_area": 120,
                        "recheck_split": True,
                        "output_format": "webp",
                        "output_quality": 90,
                        "custom_names": {"item_1": "first_custom_item"},
                        "output_dir": str(out_dir),
                    },
                    "preview": False,
                },
            )
            self.assertGreaterEqual(len(extracted["output_paths"]), 2)
            first_out = Path(extracted["output_paths"][0])
            self.assertTrue(first_out.is_file())
            self.assertEqual(first_out.suffix.lower(), ".webp")
            self.assertTrue(first_out.stem.startswith("first_custom_item"))
            with Image.open(first_out) as item_im:
                self.assertIn(item_im.mode, ("RGBA", "RGB"))

            # Pack extracted sprites back into a sprite sheet
            packed = self._post_json(
                "/tools/run",
                {
                    "tool_id": "sheet_packer",
                    "path": str(first_out),
                    "params": {"source_dir": str(out_dir), "padding": 4, "power_of_two": True},
                    "preview": False,
                },
            )
            self.assertTrue(packed["result_data_url"].startswith("data:image/png;base64,"))
            self.assertTrue(Path(packed["output_paths"][0]).is_file())
            self.assertTrue(Path(packed["output_paths"][1]).is_file())

    def test_transforms_and_trim_pad(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "rect.png"
            im = Image.new("RGBA", (100, 60), (0, 0, 0, 0))
            for y in range(10, 50):
                for x in range(20, 80):
                    im.putpixel((x, y), (40, 180, 90, 255))
            im.save(p)

            rot = self._post_json("/image/transform", {"path": str(p), "rotate_deg": 90})
            self.assertEqual((rot["width"], rot["height"]), (60, 100))

            trimmed = self._post_json(
                "/tools/run",
                {"tool_id": "trim_pad", "path": str(p), "params": {"mode": "trim_alpha"}, "preview": False},
            )
            self.assertEqual((trimmed["width"], trimmed["height"]), (60, 40))

            pow2 = self._post_json(
                "/tools/run",
                {
                    "tool_id": "trim_pad",
                    "path": str(p),
                    "params": {"mode": "pad_pow2", "trim_before_pad": True},
                    "preview": False,
                },
            )
            self.assertEqual((pow2["width"], pow2["height"]), (64, 64))


if __name__ == "__main__":
    unittest.main()
