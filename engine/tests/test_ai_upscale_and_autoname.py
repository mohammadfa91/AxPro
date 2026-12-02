from __future__ import annotations

from dataclasses import dataclass
import io
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
import urllib.error
import urllib.request

import numpy as np
from PIL import Image

ENGINE_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ENGINE_DIR))

from tools import ai_autoname  # noqa: E402
from tools.ai_autoname import (  # noqa: E402
    ByteLevelBPETokenizer,
    caption_pil_image,
    caption_to_filename,
    decode_gpt2_tokens,
)
from tools.ai_upscale import upscale_rgb_tiled  # noqa: E402

PYTHON_BIN = Path(sys.executable)


@dataclass
class _TensorMeta:
    name: str
    shape: list[Any]
    type: str = "tensor(float)"


class _StubSession:
    def __init__(self, inputs: list[_TensorMeta], outputs: list[_TensorMeta], fn) -> None:
        self._inputs = inputs
        self._outputs = outputs
        self._fn = fn

    def get_inputs(self) -> list[_TensorMeta]:
        return self._inputs

    def get_outputs(self) -> list[_TensorMeta]:
        return self._outputs

    def run(self, _out_names, feed: dict[str, np.ndarray]):
        return self._fn(feed)


class AIUpscaleAndAutoNameTests(unittest.TestCase):
    def test_tiled_upscale_blending_seamless(self) -> None:
        rgb = np.full((150, 190, 3), 120, dtype=np.uint8)

        def mock_2x_model(nchw: np.ndarray) -> np.ndarray:
            # Repeat 2x in H and W without altering pixel intensity
            return np.repeat(np.repeat(nchw, 2, axis=2), 2, axis=3)

        out = upscale_rgb_tiled(rgb, mock_2x_model, scale=2, tile_size=96, overlap=16)
        self.assertEqual(out.shape, (300, 380, 3))
        self.assertTrue(np.all(out == 120))

    def test_gpt2_bpe_decode_and_filename_sanitizer(self) -> None:
        id_to_tok = {
            50256: "<|endoftext|>",
            64: "a",
            220: "\u0120",
            1001: "\u0120wooden",
            1002: "\u0120cutting",
            1003: "\u0120board",
            1004: "\u0120with",
            1005: "\u0120knife",
        }
        caption = decode_gpt2_tokens([50256, 64, 1001, 1002, 1003, 1004, 1005, 50256], id_to_tok)
        self.assertEqual(caption, "a wooden cutting board with knife")
        self.assertEqual(caption_to_filename(caption, max_words=4), "wooden_cutting_board_knife")

    def test_byte_level_bpe_tokenizer_encode_decode(self) -> None:
        tok = ByteLevelBPETokenizer(
            vocab={
                "r": 10,
                "e": 11,
                "d": 12,
                "re": 13,
                "red": 14,
                "\u0120": 15,
                "c": 16,
                "a": 17,
                "p": 18,
                "\u0120c": 19,
                "\u0120ca": 20,
                "\u0120cap": 21,
            },
            merges=["r e", ["re", "d"], ["\u0120", "c"], "\u0120c a", ["\u0120ca", "p"]],
            added_tokens=[
                {"id": 0, "content": "<s>", "special": True},
                {"id": 2, "content": "</s>", "special": True},
                {"id": 49190, "content": "<image>", "special": False},
            ],
        )
        ids = tok.encode("<s>red cap<image></s>")
        self.assertEqual(ids, [0, 14, 21, 49190, 2])
        self.assertEqual(tok.decode(ids, skip_special=True), "red cap")

    def test_florence2_caption_pipeline_mock(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            tok_path = tmp_dir / "florence2-tokenizer.json"
            tok_path.write_text(
                json.dumps(
                    {
                        "added_tokens": [
                            {"id": 0, "content": "<s>", "special": True},
                            {"id": 2, "content": "</s>", "special": True},
                        ],
                        "model": {
                            "vocab": {
                                "<s>": 0,
                                "</s>": 2,
                                "What": 10,
                                "\u0120does": 11,
                                "\u0120the": 12,
                                "\u0120image": 13,
                                "\u0120describe": 14,
                                "?": 15,
                                "blue": 20,
                                "\u0120potion": 21,
                            },
                            "merges": [],
                        },
                    }
                ),
                encoding="utf-8",
            )

            vision_sess = _StubSession(
                [_TensorMeta("pixel_values", [1, 3, 768, 768])],
                [_TensorMeta("image_features", [1, 4, 8])],
                lambda _f: [np.ones((1, 4, 8), dtype=np.float32)],
            )
            embed_sess = _StubSession(
                [_TensorMeta("input_ids", [1, "seq"], "tensor(int64)")],
                [_TensorMeta("inputs_embeds", [1, "seq", 8])],
                lambda f: [np.ones((1, f["input_ids"].shape[1], 8), dtype=np.float32)],
            )
            enc_sess = _StubSession(
                [
                    _TensorMeta("inputs_embeds", [1, "seq", 8]),
                    _TensorMeta("attention_mask", [1, "seq"], "tensor(int64)"),
                ],
                [_TensorMeta("last_hidden_state", [1, "seq", 8])],
                lambda f: [np.ones_like(f["inputs_embeds"])],
            )
            emit_seq = iter([0, 20, 21, 2])  # step 0 forced_bos=0, then blue, potion, </s>

            def dec_fn(feed):
                use_cache = bool(feed["use_cache_branch"][0])
                if use_cache:
                    assert feed["past_key_values.0.encoder.key"].shape == (1, 2, 12, 4)
                tid = next(emit_seq)
                logits = np.full((1, 1, 32), -10.0, dtype=np.float32)
                logits[0, 0, tid] = 10.0
                past_len = feed["past_key_values.0.decoder.key"].shape[2]
                dec_k = np.zeros((1, 2, past_len + 1, 4), dtype=np.float32)
                enc_k = (
                    np.zeros((0, 2, 1, 4), dtype=np.float32)
                    if use_cache
                    else np.ones((1, 2, 12, 4), dtype=np.float32)
                )
                return [logits, dec_k, enc_k]

            dec_sess = _StubSession(
                [
                    _TensorMeta("inputs_embeds", [1, 1, 8]),
                    _TensorMeta("encoder_hidden_states", [1, "seq", 8]),
                    _TensorMeta("encoder_attention_mask", [1, "seq"], "tensor(int64)"),
                    _TensorMeta("past_key_values.0.decoder.key", [1, 2, "past_len", 4]),
                    _TensorMeta("past_key_values.0.encoder.key", [1, 2, "enc_len", 4]),
                    _TensorMeta("use_cache_branch", [1], "tensor(bool)"),
                ],
                [
                    _TensorMeta("logits", [1, 1, 32]),
                    _TensorMeta("present.0.decoder.key", [1, 2, "past_len", 4]),
                    _TensorMeta("present.0.encoder.key", [1, 2, "enc_len", 4]),
                ],
                dec_fn,
            )

            sessions = {
                None: vision_sess,
                "florence2-embed-int8.onnx": embed_sess,
                "florence2-encoder-int8.onnx": enc_sess,
                "florence2-decoder-int8.onnx": dec_sess,
            }

            with (
                patch.object(ai_autoname, "models_dir", return_value=tmp_dir),
                patch.object(
                    ai_autoname.ai_manager,
                    "get_session",
                    side_effect=lambda _mid, filename_override=None: (sessions[filename_override], "CPUExecutionProvider"),
                ),
            ):
                caption, stem = caption_pil_image(
                    Image.new("RGBA", (32, 64), (30, 80, 220, 255)),
                    model_id="florence-2-base",
                )

            self.assertEqual(caption, "blue potion")
            self.assertEqual(stem, "blue_potion")

    def test_smolvlm_caption_pipeline_mock(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            tok_path = tmp_dir / "smolvlm-256m-tokenizer.json"
            tok_path.write_text(
                json.dumps(
                    {
                        "added_tokens": [
                            {"id": 1, "content": "<|im_start|>", "special": True},
                            {"id": 49152, "content": "<global-img>", "special": False},
                            {"id": 49189, "content": "<fake_token_around_image>", "special": False},
                            {"id": 49190, "content": "<image>", "special": False},
                            {"id": 49279, "content": "<end_of_utterance>", "special": True},
                        ],
                        "model": {
                            "vocab": {
                                "golden": 50,
                                "\u0120shield": 51,
                            },
                            "merges": [],
                        },
                    }
                ),
                encoding="utf-8",
            )

            seen_embeds_shape: list[tuple[int, ...]] = []

            vision_sess = _StubSession(
                [
                    _TensorMeta("pixel_values", [1, 1, 3, 512, 512]),
                    _TensorMeta("pixel_attention_mask", [1, 1, 512, 512], "tensor(bool)"),
                ],
                [_TensorMeta("image_features", [1, 1, 4, 8])],
                lambda _f: [np.full((1, 1, 4, 8), 7.0, dtype=np.float32)],
            )
            embed_sess = _StubSession(
                [_TensorMeta("input_ids", [1, "seq"], "tensor(int64)")],
                [_TensorMeta("inputs_embeds", [1, "seq", 8])],
                lambda f: [np.zeros((1, f["input_ids"].shape[1], 8), dtype=np.float32)],
            )

            emit_seq = iter([50, 51, 49279])

            def dec_fn(feed):
                if len(seen_embeds_shape) == 0:
                    seen_embeds_shape.append(tuple(feed["inputs_embeds"].shape))
                    # Image features (7.0) must have been spliced into inputs_embeds
                    assert np.isclose(float(np.max(feed["inputs_embeds"])), 7.0)
                tid = next(emit_seq)
                logits = np.full((1, 1, 49280), -10.0, dtype=np.float32)
                logits[0, 0, tid] = 10.0
                past_len = feed["past_key_values.0.key"].shape[2]
                cur_len = feed["inputs_embeds"].shape[1]
                k_out = np.zeros((1, 3, past_len + cur_len, 4), dtype=np.float32)
                return [logits, k_out]

            dec_sess = _StubSession(
                [
                    _TensorMeta("inputs_embeds", [1, "seq", 8]),
                    _TensorMeta("attention_mask", [1, "total"], "tensor(int64)"),
                    _TensorMeta("position_ids", [1, "seq"], "tensor(int64)"),
                    _TensorMeta("past_key_values.0.key", [1, 3, "past_len", 4]),
                    _TensorMeta("use_cache_branch", [1], "tensor(bool)"),
                ],
                [
                    _TensorMeta("logits", [1, 1, 49280]),
                    _TensorMeta("present.0.key", [1, 3, "total", 4]),
                ],
                dec_fn,
            )

            sessions = {
                None: vision_sess,
                "smolvlm-256m-embed-int8.onnx": embed_sess,
                "smolvlm-256m-decoder-int8.onnx": dec_sess,
            }

            with (
                patch.object(ai_autoname, "models_dir", return_value=tmp_dir),
                patch.object(
                    ai_autoname.ai_manager,
                    "get_session",
                    side_effect=lambda _mid, filename_override=None: (sessions[filename_override], "CPUExecutionProvider"),
                ),
            ):
                caption, stem = caption_pil_image(
                    Image.new("RGB", (64, 64), (210, 170, 40)),
                    model_id="smolvlm-256m",
                )

            self.assertEqual(caption, "golden shield")
            self.assertEqual(stem, "golden_shield")
            self.assertEqual(seen_embeds_shape[0][2], 8)

    def test_upscale_and_autoname_registered_in_server(self) -> None:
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

            with urllib.request.urlopen(f"{base}/tools", timeout=10) as resp:
                tools = json.loads(resp.read().decode())["tools"]
            tool_map = {t["id"]: t for t in tools}
            self.assertIn("ai_upscale", tool_map)
            self.assertIn("ai_autoname", tool_map)

            autoname_params = {p["name"]: p for p in tool_map["ai_autoname"]["params"]}
            self.assertEqual(autoname_params["model_id"]["default"], "florence-2-base")
            self.assertEqual(
                autoname_params["model_id"]["options"],
                ["gemini-flash-latest", "florence-2-base", "smolvlm-256m", "vit-gpt2-captioner"],
            )

            with urllib.request.urlopen(f"{base}/ai/status", timeout=10) as resp:
                ai_status = json.loads(resp.read().decode())
            model_ids = [m["id"] for m in ai_status["models"]]
            self.assertIn("upscale-span-2x", model_ids)
            self.assertIn("upscale-realesrgan-4x", model_ids)
            self.assertIn("gemini-flash-latest", model_ids)
            self.assertIn("florence-2-base", model_ids)
            self.assertIn("smolvlm-256m", model_ids)
            self.assertIn("vit-gpt2-captioner", model_ids)

            req = urllib.request.Request(
                f"{base}/ai/autoname",
                data=json.dumps({"path": str(ENGINE_DIR / "tests" / "no_such.png"), "model_id": "invalid-model"}).encode(),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with self.assertRaises(urllib.error.HTTPError) as ctx:
                urllib.request.urlopen(req, timeout=5)
            self.assertEqual(ctx.exception.code, 404)

            urllib.request.urlopen(urllib.request.Request(f"{base}/shutdown", method="POST"), timeout=5)
            proc.wait(timeout=5)
        finally:
            if proc.poll() is None:
                proc.kill()
                proc.wait(timeout=5)

    def test_gemini_key_persistence_and_single_grid_region_naming(self) -> None:
        import core.ai_models as ai_mod

        with tempfile.TemporaryDirectory() as tmp:
            models_tmp = Path(tmp) / "models"
            models_tmp.mkdir(parents=True, exist_ok=True)
            orig_dir_fn = ai_mod.models_dir
            ai_mod.models_dir = lambda: models_tmp
            try:
                ai_mod.set_gemini_api_key("  AIzaSyTestKey123456  ")
                self.assertEqual(ai_mod.get_gemini_api_key(), "AIzaSyTestKey123456")
                self.assertEqual(ai_mod.mask_api_key("AIzaSyTestKey123456"), "AIza...3456")
                self.assertTrue((Path(tmp) / "settings.json").is_file())

                sheet = Image.new("RGBA", (128, 128), (0, 0, 0, 0))
                regions = [
                    {"id": "item_1", "x0": 0, "y0": 0, "x1": 60, "y1": 60},
                    {"id": "item_2", "x0": 64, "y0": 0, "x1": 124, "y1": 60},
                    {"id": "item_3", "x0": 0, "y0": 64, "x1": 60, "y1": 124},
                    {"id": "item_4", "x0": 64, "y0": 64, "x1": 124, "y1": 124},
                ]
                seen_grids: list[tuple[int, int]] = []

                def fake_gemini(grid_img: Image.Image, prompt: str, api_key: str, gemini_model: str | None = None):
                    seen_grids.append(grid_img.size)
                    self.assertEqual(api_key, "AIzaSyTestKey123456")
                    self.assertIn("#1 through #4", prompt)
                    return {
                        "items": [
                            {"idx": 1, "caption": "red potion", "name": "red_potion"},
                            {"idx": 2, "caption": "iron sword", "name": "iron_sword"},
                            {"idx": 3, "caption": "blue potion", "name": "blue_potion"},
                            {"idx": 4, "caption": "another red potion", "name": "red_potion"},
                        ]
                    }

                with (
                    patch.object(ai_autoname, "get_gemini_api_key", side_effect=ai_mod.get_gemini_api_key),
                    patch.object(ai_autoname, "_call_gemini_vision_json", side_effect=fake_gemini),
                ):
                    named = ai_autoname.autoname_regions(
                        sheet, regions, model_id="gemini-flash-latest", max_words=4
                    )

                self.assertEqual(len(seen_grids), 1)
                self.assertEqual(seen_grids[0], (320, 368))
                self.assertEqual(named["item_1"]["name"], "red_potion")
                self.assertEqual(named["item_2"]["name"], "iron_sword")
                self.assertEqual(named["item_3"]["name"], "blue_potion")
                self.assertEqual(named["item_4"]["name"], "red_potion_2")

                ai_mod.set_gemini_api_key("")
                self.assertEqual(ai_mod.get_gemini_api_key(), "")
            finally:
                ai_mod.models_dir = orig_dir_fn

    def test_gemini_503_retries_and_falls_back_to_flash_model(self) -> None:
        calls: list[str] = []

        class _FakeResp:
            def __init__(self, payload: dict) -> None:
                self._data = json.dumps(payload).encode("utf-8")

            def read(self) -> bytes:
                return self._data

            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return False

        def fake_urlopen(req, timeout=45):
            calls.append(req.full_url)
            if len(calls) <= 2:
                raise urllib.error.HTTPError(
                    req.full_url,
                    503,
                    "Service Unavailable",
                    None,
                    io.BytesIO(b'{"error": {"message": "high demand"}}'),
                )
            return _FakeResp(
                {
                    "candidates": [
                        {"content": {"parts": [{"text": '{"caption": "emerald gem", "name": "emerald_gem"}'}]}}
                    ]
                }
            )

        with (
            patch.object(ai_autoname, "get_gemini_model", return_value="gemini-flash-latest"),
            patch.object(ai_autoname.time, "sleep", return_value=None),
            patch.object(ai_autoname.urllib.request, "urlopen", side_effect=fake_urlopen),
        ):
            out = ai_autoname._call_gemini_vision_json(
                Image.new("RGB", (32, 32), (0, 200, 90)),
                "name this",
                "AIzaFakeKey123",
            )

        self.assertEqual(out["name"], "emerald_gem")
        self.assertEqual(len(calls), 3)
        self.assertIn("gemini-flash-latest:generateContent", calls[0])
        self.assertIn("gemini-2.5-flash:generateContent", calls[2])

    def test_gemini_model_selection_persistence_and_live_filtering(self) -> None:
        import core.ai_models as ai_mod

        with tempfile.TemporaryDirectory() as tmp:
            models_tmp = Path(tmp) / "models"
            models_tmp.mkdir(parents=True, exist_ok=True)
            orig_dir_fn = ai_mod.models_dir
            ai_mod.models_dir = lambda: models_tmp
            try:
                saved = ai_mod.set_gemini_model("models/gemini-2.5-pro")
                self.assertEqual(saved, "gemini-2.5-pro")
                self.assertEqual(ai_mod.get_gemini_model(), "gemini-2.5-pro")

                attempts = ai_autoname._build_gemini_attempt_list("gemini-2.5-pro")
                self.assertEqual(attempts[0], "gemini-2.5-pro")
                self.assertIn("gemini-flash-latest", attempts)

                class _ModelsResp:
                    def read(self) -> bytes:
                        return json.dumps(
                            {
                                "models": [
                                    {
                                        "name": "models/gemini-3-flash-preview",
                                        "displayName": "Gemini 3 Flash Preview",
                                        "supportedGenerationMethods": ["generateContent"],
                                    },
                                    {
                                        "name": "models/text-embedding-004",
                                        "displayName": "Embedding",
                                        "supportedGenerationMethods": ["embedContent"],
                                    },
                                    {
                                        "name": "models/gemini-2.5-flash-preview-tts",
                                        "displayName": "TTS",
                                        "supportedGenerationMethods": ["generateContent"],
                                    },
                                ]
                            }
                        ).encode("utf-8")

                    def __enter__(self):
                        return self

                    def __exit__(self, *_a):
                        return False

                with patch.object(
                    ai_autoname.urllib.request, "urlopen", return_value=_ModelsResp()
                ):
                    listed = ai_autoname.fetch_live_gemini_models("AIzaFakeKey123")
                ids = [m["id"] for m in listed]
                self.assertIn("gemini-3-flash-preview", ids)
                self.assertNotIn("text-embedding-004", ids)
                self.assertNotIn("gemini-2.5-flash-preview-tts", ids)
            finally:
                ai_mod.models_dir = orig_dir_fn

    def test_pip_report_parsing_handles_prefixed_console_lines(self) -> None:
        import core.ai_models as ai_mod

        mgr = ai_mod.AIModelManager()
        prefixed = (
            "Collecting onnxruntime-directml\n"
            "  Downloading onnxruntime_directml.whl.metadata\n"
            '{"version": "1", "install": [{"download_info": {"url": "https://example.org/ort.whl", "archive_info": {"size": 12345}}}]}\n'
        )
        parsed = mgr._parse_pip_report_json(prefixed)
        self.assertEqual(parsed["version"], "1")
        self.assertEqual(parsed["install"][0]["download_info"]["size"] if "size" in parsed["install"][0]["download_info"] else parsed["install"][0]["download_info"]["archive_info"]["size"], 12345)

        with self.assertRaises(ValueError):
            mgr._parse_pip_report_json("Collecting nothing here without json")


if __name__ == "__main__":
    unittest.main()
