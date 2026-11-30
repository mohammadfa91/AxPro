from __future__ import annotations

import http.server
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.request

import numpy as np
from PIL import Image, ImageDraw

ENGINE_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ENGINE_DIR))

from core.ai_models import AIModelSpec, AI_MODELS, AIModelManager, prepare_onnx_input  # noqa: E402
from tools.bg_remove_ai import _postprocess_alpha_and_decontaminate  # noqa: E402

PYTHON_BIN = Path(sys.executable)


class BackgroundRemovalTests(unittest.TestCase):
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

    def test_parametric_bg_remove_and_ai_status(self) -> None:
        with urllib.request.urlopen(f"{self.base}/tools", timeout=10) as resp:
            tools = json.loads(resp.read().decode())["tools"]
        tool_ids = [t["id"] for t in tools]
        self.assertIn("bg_remove_parametric", tool_ids)
        self.assertIn("bg_remove_ai", tool_ids)

        with urllib.request.urlopen(f"{self.base}/ai/status", timeout=10) as resp:
            ai_status = json.loads(resp.read().decode())
        self.assertIn("runtime_installed", ai_status)
        self.assertGreaterEqual(len(ai_status["models"]), 4)

        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "object_on_white.png"
            im = Image.new("RGB", (128, 128), (255, 255, 255))
            draw = ImageDraw.Draw(im)
            draw.ellipse([28, 28, 100, 100], fill=(20, 110, 210))
            im.save(p)

            req = urllib.request.Request(
                f"{self.base}/tools/run",
                data=json.dumps({
                    "tool_id": "bg_remove_parametric",
                    "path": str(p),
                    "params": {"bg_mode": "auto_border", "trim": False},
                    "preview": False,
                }).encode(),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=15) as resp:
                res = json.loads(resp.read().decode())

            self.assertTrue((res.get("result_data_url") or "").startswith("data:image/png;base64,"))
            self.assertEqual((res["width"], res["height"]), (128, 128))

    def test_ai_tensor_prep_and_decontamination(self) -> None:
        rgb = np.full((64, 64, 3), 255, dtype=np.uint8)
        rgb[16:48, 16:48] = (20, 90, 200)
        tensor = prepare_onnx_input(rgb, AI_MODELS["isnet-general-use"])
        self.assertEqual(tensor.shape, (1, 3, 1024, 1024))
        self.assertEqual(tensor.dtype, np.float32)

        alpha = np.zeros((64, 64), dtype=np.float32)
        alpha[16:48, 16:48] = 1.0
        alpha[15:49, 15] = 0.5
        rgba = _postprocess_alpha_and_decontaminate(rgb, alpha, decontaminate=True, alpha_cutoff=0.04)
        self.assertEqual(rgba.shape, (64, 64, 4))
        self.assertEqual(int(rgba[0, 0, 3]), 0)
        self.assertEqual(int(rgba[32, 32, 3]), 255)

    def test_pause_resume_cancel_download_with_range_server(self) -> None:
        payload = b"AXPRO_ONNX_TEST_CHUNK_" * 20000  # ~440 KB

        class RangeHandler(http.server.BaseHTTPRequestHandler):
            def do_GET(self) -> None:
                rng = self.headers.get("Range")
                if rng and rng.startswith("bytes="):
                    start = int(rng.split("=", 1)[1].split("-", 1)[0])
                    part = payload[start:]
                    self.send_response(206)
                    self.send_header("Content-Range", f"bytes {start}-{len(payload) - 1}/{len(payload)}")
                    self.send_header("Content-Length", str(len(part)))
                    self.end_headers()
                    for i in range(0, len(part), 16384):
                        self.wfile.write(part[i : i + 16384])
                        time.sleep(0.01)
                else:
                    self.send_response(200)
                    self.send_header("Content-Length", str(len(payload)))
                    self.end_headers()
                    for i in range(0, len(payload), 16384):
                        self.wfile.write(payload[i : i + 16384])
                        time.sleep(0.015)

            def log_message(self, format: str, *args) -> None:  # noqa: A002
                return

        srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), RangeHandler)
        srv_thread = threading.Thread(target=srv.serve_forever, daemon=True)
        srv_thread.start()
        test_id = "_test_range_model"
        try:
            with tempfile.TemporaryDirectory() as tmp:
                import core.ai_models as ai_mod

                orig_dir_fn = ai_mod.models_dir
                ai_mod.models_dir = lambda: Path(tmp)
                AI_MODELS[test_id] = AIModelSpec(
                    id=test_id,
                    name="Test Range",
                    filename="test_range.onnx",
                    url=f"http://127.0.0.1:{srv.server_port}/model.onnx",
                    approx_mb=0.4,
                    input_size=64,
                    norm_type="u2net",
                    description="test",
                )
                try:
                    mgr = AIModelManager()
                    mgr.start_download_async(test_id)
                    time.sleep(0.08)
                    paused = mgr.pause_download(test_id)
                    time.sleep(0.15)
                    part_file = Path(tmp) / ".test_range.onnx.part"
                    self.assertTrue(part_file.is_file())
                    paused_size = part_file.stat().st_size
                    self.assertGreater(paused_size, 0)
                    self.assertLess(paused_size, len(payload))

                    # Resume from paused .part and finish
                    mgr.start_download_async(test_id)
                    final_file = Path(tmp) / "test_range.onnx"
                    for _ in range(40):
                        if final_file.is_file():
                            break
                        time.sleep(0.05)
                    self.assertTrue(final_file.is_file())
                    self.assertEqual(final_file.read_bytes(), payload)

                    # Verify cancel deletes .part cleanly
                    part_file.write_bytes(b"partial")
                    mgr.cancel_download(test_id)
                    self.assertFalse(part_file.exists())
                finally:
                    ai_mod.models_dir = orig_dir_fn
                    AI_MODELS.pop(test_id, None)
        finally:
            srv.shutdown()
            srv.server_close()

    def test_truncated_http_response_is_never_promoted_to_final_onnx(self) -> None:
        class TruncatedHandler(http.server.BaseHTTPRequestHandler):
            def do_GET(self) -> None:
                self.send_response(200)
                self.send_header("Content-Length", "50000")
                self.end_headers()
                self.wfile.write(b"x" * 4096)

            def log_message(self, format: str, *args) -> None:  # noqa: A002
                return

        srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), TruncatedHandler)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        test_id = "_test_trunc_model"
        try:
            with tempfile.TemporaryDirectory() as tmp:
                import core.ai_models as ai_mod

                orig_dir_fn = ai_mod.models_dir
                ai_mod.models_dir = lambda: Path(tmp)
                AI_MODELS[test_id] = AIModelSpec(
                    id=test_id,
                    name="Trunc Test",
                    filename="trunc.onnx",
                    url=f"http://127.0.0.1:{srv.server_port}/trunc.onnx",
                    approx_mb=0.05,
                    input_size=64,
                    norm_type="u2net",
                    description="test",
                )
                try:
                    mgr = AIModelManager()
                    with self.assertRaises(IOError):
                        mgr.download_model(test_id)
                    self.assertFalse((Path(tmp) / "trunc.onnx").exists())
                    self.assertTrue((Path(tmp) / ".trunc.onnx.part").is_file())
                finally:
                    ai_mod.models_dir = orig_dir_fn
                    AI_MODELS.pop(test_id, None)
        finally:
            srv.shutdown()
            srv.server_close()

    def test_delete_model_removes_primary_and_extra_files(self) -> None:
        import core.ai_models as ai_mod

        test_id = "_test_delete_model"
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            orig_dir_fn = ai_mod.models_dir
            ai_mod.models_dir = lambda: tmp_dir
            AI_MODELS[test_id] = AIModelSpec(
                id=test_id,
                name="Delete Test",
                filename="primary.onnx",
                url="https://example.com/primary.onnx",
                approx_mb=2.0,
                input_size=64,
                norm_type="u2net",
                description="test",
                extra_files=(("extra_tok.json", "https://example.com/extra_tok.json", 0.5),),
            )
            try:
                (tmp_dir / "primary.onnx").write_bytes(b"a" * 512)
                (tmp_dir / "extra_tok.json").write_bytes(b"b" * 256)
                (tmp_dir / ".extra_tok.json.part").write_bytes(b"c" * 64)

                mgr = AIModelManager()
                mgr._sessions[test_id] = object()
                mgr._sessions[f"{test_id}:extra_tok.json"] = object()

                status = mgr.delete_model(test_id)
                entry = next(m for m in status["models"] if m["id"] == test_id)
                self.assertFalse(entry["downloaded"])
                self.assertEqual(entry["disk_bytes"], 0)
                self.assertFalse(entry["loaded"])
                self.assertFalse((tmp_dir / "primary.onnx").exists())
                self.assertFalse((tmp_dir / "extra_tok.json").exists())
                self.assertFalse((tmp_dir / ".extra_tok.json.part").exists())
                with self.assertRaises(ValueError):
                    mgr.delete_model("nonexistent-model-id")
            finally:
                ai_mod.models_dir = orig_dir_fn
                AI_MODELS.pop(test_id, None)


if __name__ == "__main__":
    unittest.main()
