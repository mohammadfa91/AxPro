from __future__ import annotations

import base64
from functools import lru_cache
import io
import json
import math
import re
import time
from typing import Any, Callable
import urllib.error
import urllib.request

import numpy as np
from PIL import Image, ImageDraw, ImageFont

from core.ai_models import (
    AI_MODELS,
    CURATED_GEMINI_MODELS,
    _spec_files,
    ai_manager,
    get_gemini_api_key,
    get_gemini_model,
    models_dir,
)
from core.plugin_loader import ToolContext, ToolParam, ToolResult, axpro_tool

GEMINI_CAPTION_MODEL_ID = "gemini-flash-latest"
GEMINI_FALLBACK_MODELS: tuple[str, ...] = (
    "gemini-flash-latest",
    "gemini-flash-latest",
    "gemini-2.5-flash",
    "gemini-flash-lite-latest",
    "gemini-2.5-flash-lite",
)

DEFAULT_CAPTION_MODEL_ID = "florence-2-base"
CAPTION_MODEL_ID = DEFAULT_CAPTION_MODEL_ID  # Backwards-compatible alias
CAPTION_MODEL_OPTIONS: tuple[str, ...] = tuple(
    k for k, v in AI_MODELS.items() if v.category == "caption"
)

BOS_TOKEN_ID = 50256
EOS_TOKEN_ID = 50256

FILLER_WORDS = {
    "a",
    "an",
    "the",
    "of",
    "on",
    "in",
    "at",
    "to",
    "with",
    "and",
    "or",
    "for",
    "by",
    "is",
    "are",
    "was",
    "were",
    "be",
    "being",
    "used",
    "has",
    "have",
    "showing",
    "shows",
    "depicting",
    "isolated",
    "image",
    "picture",
    "photo",
    "photograph",
    "close",
    "closeup",
    "view",
    "white",
    "background",
    "sitting",
    "standing",
    "placed",
    "lying",
}

_GPT2_PRE_RE = re.compile(
    r"'s|'t|'re|'ve|'m|'ll|'d| ?[A-Za-z]+| ?[0-9]+| ?[^\sA-Za-z0-9]+|\s+(?!\S)|\s+"
)


@lru_cache(maxsize=1)
def _gpt2_byte_encoder() -> dict[int, str]:
    """Build GPT-2 bytes_to_unicode() table for ByteLevel BPE."""
    bs = (
        list(range(ord("!"), ord("~") + 1))
        + list(range(ord("¡"), ord("¬") + 1))
        + list(range(ord("®"), ord("ÿ") + 1))
    )
    cs = list(bs)
    n = 0
    for b in range(256):
        if b not in bs:
            bs.append(b)
            cs.append(256 + n)
            n += 1
    return {b: chr(c) for b, c in zip(bs, cs)}


@lru_cache(maxsize=1)
def _gpt2_byte_decoder() -> dict[str, int]:
    """Build exact inverse of GPT-2's bytes_to_unicode() table."""
    return {ch: b for b, ch in _gpt2_byte_encoder().items()}


class ByteLevelBPETokenizer:
    """Minimal dependency-free ByteLevel BPE encoder/decoder over HF tokenizer.json."""

    def __init__(
        self,
        vocab: dict[str, int],
        merges: list[Any],
        added_tokens: list[dict[str, Any]] | None = None,
    ) -> None:
        self.vocab = {str(k): int(v) for k, v in vocab.items()}
        self.id_to_tok: dict[int, str] = {int(v): str(k) for k, v in self.vocab.items()}
        self.added_map: dict[str, int] = {}
        self.special_ids: set[int] = set()

        for entry in added_tokens or []:
            content = str(entry.get("content", ""))
            tid = int(entry["id"])
            if content:
                self.added_map[content] = tid
                self.id_to_tok[tid] = content
            if entry.get("special"):
                self.special_ids.add(tid)

        self.bpe_ranks: dict[tuple[str, str], int] = {}
        for idx, merge in enumerate(merges):
            if isinstance(merge, str):
                parts = merge.split(" ", 1)
            else:
                parts = [str(merge[0]), str(merge[1])]
            if len(parts) == 2:
                self.bpe_ranks[(parts[0], parts[1])] = idx

        self._bpe_cache: dict[str, tuple[str, ...]] = {}
        if self.added_map:
            ordered = sorted(self.added_map.keys(), key=len, reverse=True)
            self._special_re: re.Pattern[str] | None = re.compile(
                "(" + "|".join(re.escape(tok) for tok in ordered) + ")"
            )
        else:
            self._special_re = None

    @classmethod
    def from_json_file(cls, path_str: str) -> "ByteLevelBPETokenizer":
        with open(path_str, "r", encoding="utf-8") as f:
            data = json.load(f)
        model = data.get("model", {})
        return cls(
            vocab=model.get("vocab", {}),
            merges=model.get("merges", []),
            added_tokens=data.get("added_tokens", []),
        )

    def _bpe(self, token: str) -> tuple[str, ...]:
        cached = self._bpe_cache.get(token)
        if cached is not None:
            return cached
        word: tuple[str, ...] = tuple(token)
        if len(word) <= 1:
            self._bpe_cache[token] = word
            return word

        while True:
            best_pair: tuple[str, str] | None = None
            best_rank = 10**12
            for i in range(len(word) - 1):
                pair = (word[i], word[i + 1])
                rank = self.bpe_ranks.get(pair)
                if rank is not None and rank < best_rank:
                    best_rank = rank
                    best_pair = pair
            if best_pair is None:
                break

            first, second = best_pair
            new_word: list[str] = []
            i = 0
            while i < len(word):
                if i < len(word) - 1 and word[i] == first and word[i + 1] == second:
                    new_word.append(first + second)
                    i += 2
                else:
                    new_word.append(word[i])
                    i += 1
            word = tuple(new_word)
            if len(word) == 1:
                break

        self._bpe_cache[token] = word
        return word

    def encode(self, text: str) -> list[int]:
        byte_enc = _gpt2_byte_encoder()
        segments = self._special_re.split(text) if self._special_re else [text]
        ids: list[int] = []
        for seg in segments:
            if not seg:
                continue
            if seg in self.added_map:
                ids.append(self.added_map[seg])
                continue
            for word in _GPT2_PRE_RE.findall(seg):
                encoded = "".join(byte_enc[b] for b in word.encode("utf-8"))
                for sub in self._bpe(encoded):
                    tid = self.vocab.get(sub)
                    if tid is not None:
                        ids.append(tid)
        return ids

    def decode(self, token_ids: list[int], skip_special: bool = True) -> str:
        byte_dec = _gpt2_byte_decoder()
        pieces: list[str] = []
        for tid in token_ids:
            if skip_special and tid in self.special_ids:
                continue
            tok = self.id_to_tok.get(tid, "")
            if skip_special and tok in self.added_map:
                continue
            pieces.append(tok)
        joined = "".join(pieces)
        raw_bytes = bytearray(byte_dec[ch] for ch in joined if ch in byte_dec)
        return raw_bytes.decode("utf-8", errors="replace").strip()


@lru_cache(maxsize=4)
def _load_tokenizer(tokenizer_path_str: str) -> ByteLevelBPETokenizer:
    return ByteLevelBPETokenizer.from_json_file(tokenizer_path_str)


@lru_cache(maxsize=2)
def _load_id_to_token(vocab_path_str: str) -> dict[int, str]:
    with open(vocab_path_str, "r", encoding="utf-8") as f:
        vocab: dict[str, int] = json.load(f)
    return {int(tid): tok for tok, tid in vocab.items()}


def decode_gpt2_tokens(token_ids: list[int], id_to_tok: dict[int, str]) -> str:
    byte_dec = _gpt2_byte_decoder()
    pieces = [id_to_tok.get(tid, "") for tid in token_ids if tid not in (BOS_TOKEN_ID, EOS_TOKEN_ID)]
    joined = "".join(pieces)
    raw_bytes = bytearray(byte_dec[ch] for ch in joined if ch in byte_dec)
    return raw_bytes.decode("utf-8", errors="replace").strip()


def caption_to_filename(caption: str, max_words: int = 4) -> str:
    """Turn a natural-language caption into a clean, concise snake_case filename stem."""
    words = re.findall(r"[a-z0-9]+", caption.lower())
    filtered = [w for w in words if w not in FILLER_WORDS]
    chosen = (filtered if filtered else words)[:max(1, max_words)]
    stem = "_".join(chosen)
    return stem[:48].strip("_") or "item"


def _prepare_image_tensor(
    img: Image.Image,
    size: int,
    mean: tuple[float, float, float],
    std: tuple[float, float, float],
    resample: Image.Resampling = Image.Resampling.BICUBIC,
    pad_to_square: bool = True,
) -> np.ndarray:
    """Composite alpha onto clean white, optionally letterbox-pad to square, resize and normalize."""
    rgba = img.convert("RGBA")
    bg = Image.new("RGB", rgba.size, (255, 255, 255))
    bg.paste(rgba, mask=rgba.getchannel("A"))

    if pad_to_square and bg.width != bg.height:
        side = max(bg.width, bg.height)
        square = Image.new("RGB", (side, side), (255, 255, 255))
        square.paste(bg, ((side - bg.width) // 2, (side - bg.height) // 2))
        bg = square

    resized = bg.resize((size, size), resample)
    arr = np.array(resized, dtype=np.float32) / 255.0
    mean_arr = np.array(mean, dtype=np.float32)[None, None, :]
    std_arr = np.array(std, dtype=np.float32)[None, None, :]
    norm = (arr - mean_arr) / std_arr
    return np.transpose(norm, (2, 0, 1))[None, :, :, :].astype(np.float32)


def _prepare_vit_input(img: Image.Image, size: int = 224) -> np.ndarray:
    return _prepare_image_tensor(
        img,
        size=size,
        mean=(0.5, 0.5, 0.5),
        std=(0.5, 0.5, 0.5),
        resample=Image.Resampling.BILINEAR,
        pad_to_square=False,
    )


def _numpy_dtype_for_onnx(onnx_type: str) -> Any:
    t = onnx_type.lower()
    if "float16" in t:
        return np.float16
    if "int64" in t:
        return np.int64
    if "int32" in t:
        return np.int32
    if "bool" in t:
        return np.bool_
    return np.float32


def _zero_past_kv_feeds(dec_sess: Any, batch_size: int = 1) -> dict[str, np.ndarray]:
    """Create empty seq_len=0 KV cache tensors for merged ONNX decoders."""
    feeds: dict[str, np.ndarray] = {}
    for inp in dec_sess.get_inputs():
        if not inp.name.startswith("past_key_values."):
            continue
        dims: list[int] = []
        for idx, dim in enumerate(inp.shape):
            if isinstance(dim, int) and dim > 0:
                dims.append(dim)
            elif idx == 0:
                dims.append(batch_size)
            else:
                dims.append(0)
        feeds[inp.name] = np.zeros(tuple(dims), dtype=_numpy_dtype_for_onnx(inp.type))
    return feeds


def _update_past_kv_feeds(
    past_feeds: dict[str, np.ndarray],
    out_names: list[str],
    out_vals: list[np.ndarray],
) -> None:
    """Copy non-empty present.* KV tensors back into past_key_values.* slots."""
    for name, val in zip(out_names, out_vals):
        if not name.startswith("present."):
            continue
        past_name = "past_key_values." + name[len("present.") :]
        # Optimum merged decoders emit 0-sized dummy encoder KV tensors when use_cache_branch=True
        # (e.g. shape (0, heads, 1, dim)), so guard on val.size > 0 rather than only seq_len > 0.
        if past_name in past_feeds and val.size > 0:
            past_feeds[past_name] = val


def _apply_no_repeat_ngram(logits: np.ndarray, generated: list[int], n: int = 3) -> np.ndarray:
    """Suppress tokens that would repeat an n-gram already emitted."""
    if n < 2 or len(generated) < n - 1:
        return logits
    prefix = tuple(generated[-(n - 1) :])
    banned: list[int] = []
    for i in range(len(generated) - n + 1):
        if tuple(generated[i : i + n - 1]) == prefix:
            banned.append(generated[i + n - 1])
    if banned:
        masked = logits.copy()
        masked[banned] = -1e9
        return masked
    return logits


def _cast_to_input(arr: np.ndarray, inp_meta: Any) -> np.ndarray:
    target = _numpy_dtype_for_onnx(inp_meta.type)
    return arr if arr.dtype == target else arr.astype(target)


def _require_model_file(model_id: str, filename: str) -> str:
    path = models_dir() / filename
    if not path.is_file():
        raise FileNotFoundError(
            f"Model file '{filename}' for '{model_id}' is not downloaded yet."
        )
    return str(path)


def is_caption_model_downloaded(model_id: str) -> bool:
    spec = AI_MODELS.get(model_id)
    if not spec or spec.category != "caption":
        return False
    if spec.online:
        return bool(get_gemini_api_key())
    m_dir = models_dir()
    files = _spec_files(spec)
    return bool(files) and all((m_dir / fn).is_file() for fn, _, _ in files)


def resolve_caption_model_id(requested_id: str | None = None) -> str:
    """Pick the requested caption model, or auto-select the best downloaded model."""
    if requested_id and requested_id != "auto":
        if requested_id not in CAPTION_MODEL_OPTIONS:
            raise ValueError(f"Unknown caption model: {requested_id}")
        return requested_id
    for mid in ("florence-2-base", "smolvlm-256m", "vit-gpt2-captioner"):
        if is_caption_model_downloaded(mid):
            return mid
    if get_gemini_api_key():
        return GEMINI_CAPTION_MODEL_ID
    return DEFAULT_CAPTION_MODEL_ID


def _caption_vit_gpt2(img: Image.Image, max_tokens: int, model_id: str) -> str:
    spec = AI_MODELS[model_id]
    enc_sess, _ = ai_manager.get_session(model_id)
    dec_sess, _ = ai_manager.get_session(model_id, filename_override=spec.extra_files[0][0])
    vocab_path = _require_model_file(model_id, spec.extra_files[1][0])

    id_to_tok = _load_id_to_token(vocab_path)
    pixel_values = _prepare_vit_input(img, size=spec.input_size)

    enc_in_name = enc_sess.get_inputs()[0].name
    enc_hidden = enc_sess.run(None, {enc_in_name: pixel_values})[0]

    dec_inputs = {inp.name: inp for inp in dec_sess.get_inputs()}
    ids_name = "input_ids" if "input_ids" in dec_inputs else list(dec_inputs.keys())[0]
    enc_name = (
        "encoder_hidden_states"
        if "encoder_hidden_states" in dec_inputs
        else list(dec_inputs.keys())[1]
    )

    generated: list[int] = [BOS_TOKEN_ID]
    for _ in range(max(4, min(28, max_tokens))):
        feed: dict[str, Any] = {
            ids_name: np.array([generated], dtype=np.int64),
            enc_name: enc_hidden,
        }
        if "attention_mask" in dec_inputs:
            feed["attention_mask"] = np.ones((1, len(generated)), dtype=np.int64)
        logits = dec_sess.run(None, feed)[0]
        next_id = int(np.argmax(logits[0, -1, :]))
        if next_id == EOS_TOKEN_ID:
            break
        generated.append(next_id)

    return decode_gpt2_tokens(generated, id_to_tok)


def _caption_florence2(img: Image.Image, max_tokens: int, model_id: str) -> str:
    """Run Microsoft Florence-2-base-ft ONNX pipeline (`<CAPTION>` task)."""
    spec = AI_MODELS[model_id]
    vision_sess, _ = ai_manager.get_session(model_id)
    embed_sess, _ = ai_manager.get_session(model_id, filename_override=spec.extra_files[0][0])
    enc_sess, _ = ai_manager.get_session(model_id, filename_override=spec.extra_files[1][0])
    dec_sess, _ = ai_manager.get_session(model_id, filename_override=spec.extra_files[2][0])
    tok_path = _require_model_file(model_id, spec.extra_files[3][0])
    tok = _load_tokenizer(tok_path)

    pixel_values = _prepare_image_tensor(
        img,
        size=spec.input_size,
        mean=(0.485, 0.456, 0.406),
        std=(0.229, 0.224, 0.225),
        resample=Image.Resampling.BICUBIC,
        pad_to_square=True,
    )
    v_in = vision_sess.get_inputs()[0]
    image_features = vision_sess.run(None, {v_in.name: _cast_to_input(pixel_values, v_in)})[0]

    # Pre-tokenized "<CAPTION>" expanded prompt: <s>What does the image describe?</s>
    prompt_ids = [0] + tok.encode("What does the image describe?") + [2]
    prompt_arr = np.array([prompt_ids], dtype=np.int64)
    emb_in = embed_sess.get_inputs()[0]
    text_embeds = embed_sess.run(None, {emb_in.name: prompt_arr})[0]

    merged_embeds = np.concatenate([image_features, text_embeds], axis=1)
    enc_mask = np.ones((1, merged_embeds.shape[1]), dtype=np.int64)
    enc_in_map = {inp.name: inp for inp in enc_sess.get_inputs()}
    enc_feed: dict[str, Any] = {
        "inputs_embeds": _cast_to_input(merged_embeds, enc_in_map["inputs_embeds"]),
    }
    if "attention_mask" in enc_in_map:
        enc_feed["attention_mask"] = _cast_to_input(enc_mask, enc_in_map["attention_mask"])
    encoder_hidden = enc_sess.run(None, enc_feed)[0]

    dec_in_map = {inp.name: inp for inp in dec_sess.get_inputs()}
    dec_out_names = [o.name for o in dec_sess.get_outputs()]
    past_kv = _zero_past_kv_feeds(dec_sess, batch_size=1)

    decoder_start_id = 2
    forced_bos_id = 0
    eos_id = 2

    generated: list[int] = [decoder_start_id]
    current_token = decoder_start_id
    steps = max(8, min(48, max_tokens))

    for step in range(steps):
        step_ids = np.array([[current_token]], dtype=np.int64)
        dec_feed: dict[str, Any] = {}
        if "inputs_embeds" in dec_in_map:
            step_emb = embed_sess.run(None, {emb_in.name: step_ids})[0]
            dec_feed["inputs_embeds"] = _cast_to_input(step_emb, dec_in_map["inputs_embeds"])
        elif "decoder_input_ids" in dec_in_map:
            dec_feed["decoder_input_ids"] = step_ids
        elif "input_ids" in dec_in_map:
            dec_feed["input_ids"] = step_ids

        if "encoder_hidden_states" in dec_in_map:
            dec_feed["encoder_hidden_states"] = _cast_to_input(
                encoder_hidden, dec_in_map["encoder_hidden_states"]
            )
        if "encoder_attention_mask" in dec_in_map:
            dec_feed["encoder_attention_mask"] = _cast_to_input(
                enc_mask, dec_in_map["encoder_attention_mask"]
            )
        if "attention_mask" in dec_in_map:
            dec_feed["attention_mask"] = _cast_to_input(
                np.ones((1, step + 1), dtype=np.int64), dec_in_map["attention_mask"]
            )
        if "use_cache_branch" in dec_in_map:
            dec_feed["use_cache_branch"] = np.array([step > 0], dtype=np.bool_)

        dec_feed.update(past_kv)
        outputs = dec_sess.run(None, dec_feed)
        logits = outputs[0][0, -1, :]

        if step == 0:
            next_id = forced_bos_id
        else:
            filtered_logits = _apply_no_repeat_ngram(logits, generated, n=3)
            next_id = int(np.argmax(filtered_logits))

        if step > 0 and next_id == eos_id:
            break

        generated.append(next_id)
        current_token = next_id
        _update_past_kv_feeds(past_kv, dec_out_names, outputs)

    return tok.decode(generated, skip_special=True)


def _caption_smolvlm(img: Image.Image, max_tokens: int, model_id: str) -> str:
    """Run HuggingFaceTB/SmolVLM-256M-Instruct ONNX pipeline (single-frame global mode)."""
    spec = AI_MODELS[model_id]
    vision_sess, _ = ai_manager.get_session(model_id)
    embed_sess, _ = ai_manager.get_session(model_id, filename_override=spec.extra_files[0][0])
    dec_sess, _ = ai_manager.get_session(model_id, filename_override=spec.extra_files[1][0])
    tok_path = _require_model_file(model_id, spec.extra_files[2][0])
    tok = _load_tokenizer(tok_path)

    pixel_4d = _prepare_image_tensor(
        img,
        size=spec.input_size,
        mean=(0.5, 0.5, 0.5),
        std=(0.5, 0.5, 0.5),
        resample=Image.Resampling.BILINEAR,
        pad_to_square=True,
    )
    pixel_5d = pixel_4d[:, None, :, :, :]  # [1, 1, 3, 512, 512]
    pixel_mask = np.ones((1, 1, spec.input_size, spec.input_size), dtype=np.bool_)

    v_in_map = {inp.name: inp for inp in vision_sess.get_inputs()}
    v_feed: dict[str, Any] = {
        "pixel_values": _cast_to_input(pixel_5d, v_in_map["pixel_values"]),
    }
    if "pixel_attention_mask" in v_in_map:
        v_feed["pixel_attention_mask"] = _cast_to_input(
            pixel_mask, v_in_map["pixel_attention_mask"]
        )
    image_features = vision_sess.run(None, v_feed)[0]  # [1, 1, 64, 576] or [1, 64, 576]
    num_img_tokens = int(image_features.shape[-2])
    flat_img_features = image_features.reshape(num_img_tokens, -1)

    image_block = "<fake_token_around_image><global-img>" + ("<image>" * num_img_tokens) + "<fake_token_around_image>"
    prompt_text = (
        f"<|im_start|>User:{image_block}Give a short 2 to 5 word title for this image."
        "<end_of_utterance>\nAssistant:"
    )
    prompt_ids = tok.encode(prompt_text)
    prompt_arr = np.array([prompt_ids], dtype=np.int64)

    emb_in = embed_sess.get_inputs()[0]
    inputs_embeds = embed_sess.run(None, {emb_in.name: prompt_arr})[0].copy()

    image_token_id = tok.added_map.get("<image>", 49190)
    img_mask = prompt_arr[0] == image_token_id
    if int(np.sum(img_mask)) == num_img_tokens:
        inputs_embeds[0, img_mask, :] = flat_img_features.astype(inputs_embeds.dtype)

    dec_in_map = {inp.name: inp for inp in dec_sess.get_inputs()}
    dec_out_names = [o.name for o in dec_sess.get_outputs()]
    past_kv = _zero_past_kv_feeds(dec_sess, batch_size=1)

    stop_ids = {
        tok.added_map.get("<end_of_utterance>", 49279),
        tok.added_map.get("<|im_end|>", 2),
        tok.added_map.get("<|endoftext|>", 0),
        2,
    }

    seq_len = len(prompt_ids)
    generated: list[int] = []
    cur_embeds = inputs_embeds
    cur_pos = np.arange(seq_len, dtype=np.int64)[None, :]
    steps = max(8, min(32, max_tokens))

    for step in range(steps):
        total_len = seq_len + step
        dec_feed: dict[str, Any] = {
            "inputs_embeds": _cast_to_input(cur_embeds, dec_in_map["inputs_embeds"]),
        }
        if "attention_mask" in dec_in_map:
            dec_feed["attention_mask"] = _cast_to_input(
                np.ones((1, total_len), dtype=np.int64), dec_in_map["attention_mask"]
            )
        if "position_ids" in dec_in_map:
            dec_feed["position_ids"] = _cast_to_input(cur_pos, dec_in_map["position_ids"])
        if "use_cache_branch" in dec_in_map:
            dec_feed["use_cache_branch"] = np.array([step > 0], dtype=np.bool_)

        dec_feed.update(past_kv)
        outputs = dec_sess.run(None, dec_feed)
        logits = outputs[0][0, -1, :]
        filtered_logits = _apply_no_repeat_ngram(logits, generated, n=3)
        next_id = int(np.argmax(filtered_logits))

        if next_id in stop_ids:
            break

        generated.append(next_id)
        _update_past_kv_feeds(past_kv, dec_out_names, outputs)

        cur_embeds = embed_sess.run(
            None, {emb_in.name: np.array([[next_id]], dtype=np.int64)}
        )[0]
        cur_pos = np.array([[total_len]], dtype=np.int64)

    return tok.decode(generated, skip_special=True)


_CAPTION_RUNNERS: dict[str, Callable[[Image.Image, int, str], str]] = {
    "florence-2-base": _caption_florence2,
    "smolvlm-256m": _caption_smolvlm,
    "vit-gpt2-captioner": _caption_vit_gpt2,
}


def _strip_json_fences(raw: str) -> str:
    txt = raw.strip()
    if txt.startswith("```"):
        txt = re.sub(r"^```[a-zA-Z]*\s*", "", txt)
        txt = re.sub(r"\s*```$", "", txt)
    return txt.strip()


def _encode_jpeg_b64(img: Image.Image, max_edge: int = 1536) -> str:
    rgba = img.convert("RGBA")
    rgb = Image.new("RGB", rgba.size, (244, 246, 248))
    rgb.paste(rgba, mask=rgba.getchannel("A"))
    if max(rgb.size) > max_edge:
        rgb.thumbnail((max_edge, max_edge), Image.Resampling.LANCZOS)
    buf = io.BytesIO()
    rgb.save(buf, format="JPEG", quality=88)
    return base64.b64encode(buf.getvalue()).decode("ascii")


_GEMINI_EXCLUDE_SUBSTRS = (
    "embedding",
    "aqa",
    "imagen",
    "veo",
    "tts",
    "native-audio",
    "audio",
    "live",
    "robotics",
    "bisect",
)


def fetch_live_gemini_models(api_key: str | None = None) -> list[dict[str, str]]:
    """Query Google Generative Language API for available generateContent Gemini models."""
    key = (api_key if api_key is not None else get_gemini_api_key()).strip()
    merged: dict[str, dict[str, str]] = {m["id"]: dict(m) for m in CURATED_GEMINI_MODELS}
    if not key:
        return list(merged.values())

    req = urllib.request.Request(
        "https://generativelanguage.googleapis.com/v1beta/models?pageSize=100",
        headers={"x-goog-api-key": key, "User-Agent": "AxPro/1.0"},
        method="GET",
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        data = json.loads(resp.read().decode("utf-8"))

    for entry in data.get("models") or []:
        if not isinstance(entry, dict):
            continue
        methods = entry.get("supportedGenerationMethods") or []
        if "generateContent" not in methods:
            continue
        raw_name = str(entry.get("name") or "")
        slug = raw_name[len("models/") :] if raw_name.startswith("models/") else raw_name
        lower_slug = slug.lower()
        if not lower_slug.startswith("gemini-"):
            continue
        if any(bad in lower_slug for bad in _GEMINI_EXCLUDE_SUBSTRS):
            continue
        display = str(entry.get("displayName") or slug).strip()
        merged.setdefault(slug, {"id": slug, "name": f"{display} ({slug})"})

    return list(merged.values())


def _build_gemini_attempt_list(primary_model: str | None) -> list[str]:
    primary = (primary_model or get_gemini_model() or GEMINI_CAPTION_MODEL_ID).strip()
    if primary.startswith("models/"):
        primary = primary[len("models/") :]
    attempts = [primary, primary]
    for fb in GEMINI_FALLBACK_MODELS:
        if fb != primary:
            attempts.append(fb)
    return attempts


def _call_gemini_vision_json(
    img: Image.Image,
    prompt: str,
    api_key: str,
    gemini_model: str | None = None,
) -> dict[str, Any]:
    """Send an image + prompt to the selected Gemini model (with 503/429 retry & fallback)."""
    if not api_key:
        raise ValueError(
            "Gemini API key is not configured. Enter and save your Gemini API key first."
        )
    payload_bytes = json.dumps(
        {
            "contents": [
                {
                    "role": "user",
                    "parts": [
                        {"text": prompt},
                        {"inlineData": {"mimeType": "image/jpeg", "data": _encode_jpeg_b64(img)}},
                    ],
                }
            ],
            "generationConfig": {
                "responseMimeType": "application/json",
                "temperature": 0.2,
            },
        }
    ).encode("utf-8")

    last_err: Exception | None = None
    body: dict[str, Any] | None = None
    attempts = _build_gemini_attempt_list(gemini_model)

    for attempt, model_slug in enumerate(attempts):
        url = (
            f"https://generativelanguage.googleapis.com/v1beta/models/"
            f"{model_slug}:generateContent"
        )
        req = urllib.request.Request(
            url,
            data=payload_bytes,
            headers={
                "Content-Type": "application/json",
                "x-goog-api-key": api_key,
                "User-Agent": "AxPro/1.0",
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=45) as resp:
                body = json.loads(resp.read().decode("utf-8"))
            break
        except urllib.error.HTTPError as exc:
            err_msg = f"HTTP {exc.code}"
            try:
                err_body = json.loads(exc.read().decode("utf-8", errors="ignore"))
                msg = err_body.get("error", {}).get("message")
                if msg:
                    err_msg = str(msg)
            except Exception:
                pass
            last_err = RuntimeError(f"Gemini API ({model_slug}) failed ({exc.code}): {err_msg}")
            if exc.code in (429, 500, 502, 503, 504) and attempt < len(attempts) - 1:
                time.sleep(0.8 if attempt == 0 else 0.4)
                continue
            if exc.code == 404 and attempt < len(attempts) - 1:
                continue
            raise last_err from exc
        except urllib.error.URLError as exc:
            last_err = RuntimeError(f"Gemini API network error: {exc.reason}")
            if attempt < len(attempts) - 1:
                time.sleep(0.6)
                continue
            raise last_err from exc

    if body is None:
        raise last_err or RuntimeError("Gemini API request failed.")

    candidates = body.get("candidates") or []
    if not candidates:
        raise RuntimeError("Gemini API returned no candidates.")
    parts = candidates[0].get("content", {}).get("parts", [])
    text_parts = [
        str(p["text"])
        for p in parts
        if isinstance(p, dict) and p.get("text") and not p.get("thought")
    ]
    if not text_parts:
        raise RuntimeError("Gemini API returned empty response text.")
    cleaned = _strip_json_fences("".join(text_parts))
    parsed = json.loads(cleaned)
    return parsed if isinstance(parsed, dict) else {}


def _caption_gemini(
    img: Image.Image,
    max_words: int = 4,
    gemini_model: str | None = None,
) -> tuple[str, str]:
    api_key = get_gemini_api_key()
    prompt = (
        f"Identify the main object/subject in this image cleanly. "
        f"Return ONLY valid JSON: "
        f'{{"caption": "<brief clear description>", "name": "<1 to {max_words} lowercase snake_case words>"}}.'
    )
    data = _call_gemini_vision_json(img, prompt, api_key, gemini_model=gemini_model)
    caption = str(data.get("caption") or data.get("name") or "").strip()
    raw_name = str(data.get("name") or caption).strip()
    stem = caption_to_filename(raw_name.replace("_", " "), max_words=max_words)
    return caption or stem.replace("_", " "), stem


def _crop_region(img: Image.Image, reg: dict[str, Any]) -> Image.Image:
    w, h = img.size
    x0 = max(0, min(w - 1, int(reg["x0"])))
    y0 = max(0, min(h - 1, int(reg["y0"])))
    x1 = max(x0 + 1, min(w, int(reg["x1"])))
    y1 = max(y0 + 1, min(h, int(reg["y1"])))
    return img.crop((x0, y0, x1, y1))


def _dedupe_stem(stem: str, used: dict[str, int]) -> str:
    count = used.get(stem, 0) + 1
    used[stem] = count
    return stem if count == 1 else f"{stem}_{count}"


def build_labeled_grid_image(
    crops: list[Image.Image],
    start_index: int = 1,
    cell_size: int = 160,
    header_h: int = 24,
) -> Image.Image:
    """Pack multiple sprite/object crops into one numbered grid image for single-prompt VLM naming."""
    count = max(1, len(crops))
    cols = min(5, max(1, math.ceil(math.sqrt(count))))
    rows = math.ceil(count / cols)
    total_h = cell_size + header_h

    grid = Image.new("RGB", (cols * cell_size, rows * total_h), (241, 245, 249))
    draw = ImageDraw.Draw(grid)
    try:
        font: Any = ImageFont.load_default(size=15)
    except TypeError:
        font = ImageFont.load_default()

    for idx, crop in enumerate(crops):
        r, c = divmod(idx, cols)
        x0 = c * cell_size
        y0 = r * total_h
        # Light matte tile + crisp border + dark header bar so both dark & white sprites are legible.
        draw.rectangle((x0, y0, x0 + cell_size - 1, y0 + total_h - 1), outline=(148, 163, 184), width=1)
        draw.rectangle((x0, y0, x0 + cell_size - 1, y0 + header_h - 1), fill=(15, 23, 42))
        draw.text((x0 + 6, y0 + 3), f"#{start_index + idx}", fill=(248, 250, 252), font=font)

        rgba = crop.convert("RGBA")
        thumb_bg = Image.new("RGB", rgba.size, (241, 245, 249))
        thumb_bg.paste(rgba, mask=rgba.getchannel("A"))
        thumb_bg.thumbnail((cell_size - 10, cell_size - 10), Image.Resampling.LANCZOS)
        px = x0 + (cell_size - thumb_bg.width) // 2
        py = y0 + header_h + (cell_size - thumb_bg.height) // 2
        grid.paste(thumb_bg, (px, py))

    return grid


def _autoname_regions_gemini_grid(
    img: Image.Image,
    regions: list[dict[str, Any]],
    max_words: int = 4,
    gemini_model: str | None = None,
) -> dict[str, dict[str, str]]:
    """Name all cropped regions in minimal API calls by packing them into labeled grids."""
    api_key = get_gemini_api_key()
    if not api_key:
        raise ValueError(
            "Gemini API key is not configured. Enter and save your Gemini API key first."
        )

    crops = [_crop_region(img, reg) for reg in regions]
    if len(crops) == 1:
        cap, stem = _caption_gemini(crops[0], max_words=max_words, gemini_model=gemini_model)
        return {str(regions[0]["id"]): {"caption": cap, "name": stem}}

    results: dict[str, dict[str, str]] = {}
    used: dict[str, int] = {}
    chunk_size = 25

    for start in range(0, len(crops), chunk_size):
        chunk_regs = regions[start : start + chunk_size]
        chunk_crops = crops[start : start + chunk_size]
        grid_img = build_labeled_grid_image(chunk_crops, start_index=1)
        prompt = (
            f"This grid contains {len(chunk_crops)} cropped objects numbered #1 through #{len(chunk_crops)} "
            f"in their dark top header bars. For EVERY item from 1 to {len(chunk_crops)}, identify the object "
            f"and return ONLY valid JSON: "
            f'{{"items": [{{"idx": 1, "caption": "<short description>", '
            f'"name": "<1 to {max_words} lowercase snake_case words>"}}]}}. '
            f"Include every idx from 1 to {len(chunk_crops)} exactly once."
        )
        data = _call_gemini_vision_json(grid_img, prompt, api_key, gemini_model=gemini_model)
        raw_items = data.get("items") or []
        by_idx: dict[int, dict[str, Any]] = {}
        for item in raw_items:
            if not isinstance(item, dict) or "idx" not in item:
                continue
            try:
                idx_val = int(str(item["idx"]).lstrip("#"))
                by_idx[idx_val] = item
            except ValueError:
                continue

        for local_i, reg in enumerate(chunk_regs, start=1):
            rid = str(reg["id"])
            entry = by_idx.get(local_i, {})
            caption = str(entry.get("caption") or entry.get("name") or f"item {start + local_i}").strip()
            raw_name = str(entry.get("name") or caption).strip()
            stem = caption_to_filename(raw_name.replace("_", " "), max_words=max_words)
            results[rid] = {"caption": caption, "name": _dedupe_stem(stem, used)}

    return results


def caption_pil_image(
    img: Image.Image,
    max_tokens: int = 24,
    max_words: int = 4,
    model_id: str | None = None,
    gemini_model: str | None = None,
) -> tuple[str, str]:
    """Run the selected ONNX or Gemini captioner to describe an image and suggest a filename."""
    chosen_id = resolve_caption_model_id(model_id)
    if chosen_id == GEMINI_CAPTION_MODEL_ID:
        return _caption_gemini(img, max_words=max_words, gemini_model=gemini_model)
    runner = _CAPTION_RUNNERS.get(chosen_id, _caption_vit_gpt2)
    caption = runner(img, max_tokens, chosen_id)
    stem = caption_to_filename(caption, max_words=max_words)
    return caption, stem


def autoname_regions(
    img: Image.Image,
    regions: list[dict[str, Any]],
    model_id: str | None = None,
    max_words: int = 4,
    gemini_model: str | None = None,
) -> dict[str, dict[str, str]]:
    """Caption multiple bounding-box regions inside an image, guaranteeing unique stems."""
    if not regions:
        return {}
    chosen_id = resolve_caption_model_id(model_id)
    if chosen_id == GEMINI_CAPTION_MODEL_ID:
        return _autoname_regions_gemini_grid(
            img, regions, max_words=max_words, gemini_model=gemini_model
        )

    results: dict[str, dict[str, str]] = {}
    used: dict[str, int] = {}

    for reg in regions:
        rid = str(reg["id"])
        crop = _crop_region(img, reg)
        caption, stem = caption_pil_image(crop, max_words=max_words, model_id=chosen_id)
        results[rid] = {"caption": caption, "name": _dedupe_stem(stem, used)}

    return results


@axpro_tool(
    id="ai_autoname",
    name="AI Auto-Name & Caption",
    category="AI",
    description="Generate a descriptive caption and clean filename stem locally via ONNX VLMs.",
    supports_preview=False,
    modifies_canvas=False,
    params=[
        ToolParam(
            "model_id",
            "Caption Model",
            "select",
            DEFAULT_CAPTION_MODEL_ID,
            options=CAPTION_MODEL_OPTIONS,
        ),
        ToolParam("max_words", "Max Filename Words", "int", 4, min=2, max=7, step=1),
    ],
)
def ai_autoname_tool(ctx: ToolContext) -> ToolResult:
    requested_model = str(ctx.params.get("model_id", DEFAULT_CAPTION_MODEL_ID))
    gemini_model = ctx.params.get("gemini_model")
    max_words = int(ctx.params.get("max_words", 4))
    caption, stem = caption_pil_image(
        ctx.image,
        max_words=max_words,
        model_id=requested_model,
        gemini_model=str(gemini_model) if gemini_model else None,
    )
    return ToolResult(
        summary=f"Suggested: '{stem}' (Caption: \"{caption}\")",
        metadata={
            "caption": caption,
            "suggested_name": stem,
            "model_id": resolve_caption_model_id(requested_model),
        },
    )
