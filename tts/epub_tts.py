#!/usr/bin/env python3
"""Read a chapter of an EPUB aloud with VoxCPM, cloning a voice from a reference clip.

The pipeline is three independent stages, each runnable on its own:

  1. ``extract-text``  EPUB -> plain text for one chapter
  2. ``extract-audio`` video/audio file -> 16 kHz mono WAV voice reference
  3. ``synthesize``    text + reference -> spoken WAV

``run`` chains all three.

The EPUB reader tolerates archives whose central directory is missing or
truncated: it rebuilds the file list by scanning for local file headers, so a
partially downloaded book still yields every chapter that made it to disk.

Only the audio track of the reference file is ever touched; video frames are
never decoded.

Example
-------
    python3 tts/epub_tts.py run \
        --epub book.epub \
        --chapter 516 \
        --reference recording.mov \
        --model /path/to/VoxCPM-0.5B \
        --prompt-text "transcript of the reference clip" \
        --out chapter516.wav
"""

from __future__ import annotations

import argparse
import html
import os
import re
import struct
import subprocess
import sys
import wave
import zlib

TARGET_SR = 16000

# ---------------------------------------------------------------------------
# EPUB reading (tolerant of truncated archives)
# ---------------------------------------------------------------------------


def scan_zip_entries(data: bytes) -> dict[str, bytes]:
    """Return ``{name: decompressed_bytes}`` by scanning zip local file headers.

    ``zipfile`` needs the central directory, which lives at the end of the
    archive and is the first thing lost when a download is cut short. Every
    local file header, though, carries its own name and sizes, so walking them
    from the front recovers whatever bytes are actually present.
    """
    out: dict[str, bytes] = {}
    pos = 0
    while True:
        i = data.find(b"PK\x03\x04", pos)
        if i < 0:
            break
        pos = i + 4
        if i + 30 > len(data):
            break
        try:
            (_sig, _ver, flags, method, _mt, _md,
             _crc, csize, usize, nlen, elen) = struct.unpack("<IHHHHHIIIHH", data[i:i + 30])
        except struct.error:
            continue
        name = data[i + 30:i + 30 + nlen].decode("utf-8", "replace")
        if not name or name.endswith("/"):
            continue
        # Bit 3 means the real sizes live in a trailing data descriptor; without
        # the central directory those entries are not safely recoverable.
        if flags & 0x8 and not csize:
            continue
        start = i + 30 + nlen + elen
        raw = data[start:start + csize]
        if len(raw) < csize:
            continue  # entry runs past end of file
        if method == 0:
            out[name] = raw
        elif method == 8:
            try:
                out[name] = zlib.decompress(raw, -15)
            except zlib.error:
                continue
    return out


def strip_markup(fragment: str) -> str:
    text = re.sub(r"<br\s*/?>", "\n", fragment)
    text = re.sub(r"<[^>]+>", "", text)
    text = html.unescape(text)
    text = re.sub(r"[ \t\xa0]+", " ", text)
    return text.strip()


def chapter_text(entries: dict[str, bytes], chapter: int) -> tuple[str, str]:
    """Return ``(title, body_text)`` for the requested chapter number."""
    candidates = [n for n in entries
                  if re.search(rf"chap0*{chapter}\.x?html?$", n, re.I)]
    if not candidates:
        # Fall back to spine order when filenames are not numbered.
        opf = next((n for n in entries if n.endswith(".opf")), None)
        if opf is None:
            raise SystemExit(f"cannot locate chapter {chapter} in this EPUB")
        opf_text = entries[opf].decode("utf-8", "replace")
        base = os.path.dirname(opf)
        manifest = dict(re.findall(r'<item[^>]*id="([^"]+)"[^>]*href="([^"]+)"', opf_text))
        spine = re.findall(r'<itemref[^>]*idref="([^"]+)"', opf_text)
        order = [os.path.join(base, manifest[s]) for s in spine if s in manifest]
        if not 1 <= chapter <= len(order):
            raise SystemExit(f"chapter {chapter} out of range (spine has {len(order)})")
        candidates = [order[chapter - 1]]

    name = sorted(candidates)[0]
    raw = entries[name].decode("utf-8", "replace")
    body_match = re.search(r"<body[^>]*>(.*)</body>", raw, re.S)
    body = body_match.group(1) if body_match else raw

    paragraphs = []
    for frag in re.findall(r"<(?:p|h1|h2|h3|h4)[^>]*>(.*?)</(?:p|h1|h2|h3|h4)>", body, re.S):
        cleaned = strip_markup(frag)
        if cleaned:
            paragraphs.append(cleaned)
    if not paragraphs:
        paragraphs = [p for p in strip_markup(body).split("\n") if p.strip()]
    if not paragraphs:
        raise SystemExit(f"{name} contained no readable text")

    return paragraphs[0], "\n".join(paragraphs)


# ---------------------------------------------------------------------------
# Reference audio
# ---------------------------------------------------------------------------


def extract_audio(src: str, dest: str, start: float | None = None,
                  duration: float | None = None) -> str:
    """Decode only the audio track of ``src`` into a 16 kHz mono WAV."""
    cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error"]
    if start is not None:
        cmd += ["-ss", str(start)]
    cmd += ["-i", src, "-vn"]  # -vn: ignore video entirely
    if duration is not None:
        cmd += ["-t", str(duration)]
    cmd += ["-ac", "1", "-ar", str(TARGET_SR), "-c:a", "pcm_s16le", dest]
    subprocess.run(cmd, check=True)
    return dest


# ---------------------------------------------------------------------------
# Text chunking
# ---------------------------------------------------------------------------


def split_chunks(text: str, max_chars: int = 220) -> list[str]:
    """Split text into synthesis-sized pieces, preferring sentence boundaries."""
    chunks: list[str] = []
    for paragraph in (p.strip() for p in text.split("\n")):
        if not paragraph:
            continue
        sentences = re.split(r"(?<=[.!?…:;])\s+", paragraph)
        buf = ""
        for sentence in sentences:
            while len(sentence) > max_chars:
                # A single over-long sentence: break it on the last comma or space
                # that fits, so no chunk exceeds the model's comfortable span.
                cut = max(sentence.rfind(",", 0, max_chars),
                          sentence.rfind(" ", 0, max_chars))
                if cut <= 0:
                    cut = max_chars
                head, sentence = sentence[:cut].strip(), sentence[cut:].strip()
                if buf:
                    chunks.append(buf)
                    buf = ""
                if head:
                    chunks.append(head)
            if not sentence:
                continue
            if len(buf) + len(sentence) + 1 <= max_chars:
                buf = f"{buf} {sentence}".strip()
            else:
                if buf:
                    chunks.append(buf)
                buf = sentence
        if buf:
            chunks.append(buf)
    return chunks


# ---------------------------------------------------------------------------
# Synthesis
# ---------------------------------------------------------------------------


def write_wav(path: str, audio, sample_rate: int) -> None:
    import numpy as np

    data = np.asarray(audio, dtype=np.float32).reshape(-1)
    peak = float(np.max(np.abs(data))) if data.size else 0.0
    if peak > 1.0:
        data = data / peak
    pcm = (np.clip(data, -1.0, 1.0) * 32767.0).astype("<i2")
    with wave.open(path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sample_rate)
        w.writeframes(pcm.tobytes())


def synthesize(text: str, reference_wav: str, out_path: str, model_id: str,
               prompt_text: str | None = None, max_chars: int = 220,
               cfg_value: float = 2.0, inference_timesteps: int = 10,
               gap_ms: int = 320, denoise: bool = False,
               device: str | None = None, resume: bool = True) -> str:
    import numpy as np
    from voxcpm import VoxCPM

    chunks = split_chunks(text, max_chars=max_chars)
    print(f"[synth] {len(chunks)} chunks | model={model_id}", flush=True)

    model = VoxCPM.from_pretrained(model_id, device=device, load_denoiser=denoise)
    sample_rate = getattr(model, "sample_rate", TARGET_SR)

    # Per-chunk files let a long chapter resume after an interruption instead of
    # restarting a multi-hour CPU run from zero.
    part_dir = out_path + ".parts"
    os.makedirs(part_dir, exist_ok=True)

    # VoxCPM2 clones from reference audio alone; VoxCPM-0.5B needs the prompt
    # audio paired with its transcript.
    clone_kwargs = ({"prompt_wav_path": reference_wav, "prompt_text": prompt_text}
                    if prompt_text else {"reference_wav_path": reference_wav})

    pieces = []
    for idx, chunk in enumerate(chunks):
        part = os.path.join(part_dir, f"{idx:05d}.wav")
        if resume and os.path.exists(part):
            with wave.open(part, "rb") as w:
                sample_rate = w.getframerate()
                frames = w.readframes(w.getnframes())
            pieces.append(np.frombuffer(frames, dtype="<i2").astype(np.float32) / 32767.0)
            continue
        audio = model.generate(
            text=chunk,
            cfg_value=cfg_value,
            inference_timesteps=inference_timesteps,
            normalize=False,
            denoise=denoise,
            **clone_kwargs,
        )
        audio = np.asarray(audio, dtype=np.float32).reshape(-1)
        write_wav(part, audio, sample_rate)
        pieces.append(audio)
        print(f"[synth] {idx + 1}/{len(chunks)} ({len(chunk)} chars)", flush=True)

    silence = np.zeros(int(sample_rate * gap_ms / 1000.0), dtype=np.float32)
    joined = np.concatenate(
        [p for piece in pieces for p in (piece, silence)][:-1] or [np.zeros(1, np.float32)]
    )
    write_wav(out_path, joined, sample_rate)
    print(f"[synth] wrote {out_path} ({len(joined) / sample_rate / 60:.1f} min)")
    return out_path


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------


def load_entries(epub_path: str) -> dict[str, bytes]:
    with open(epub_path, "rb") as fh:
        return scan_zip_entries(fh.read())


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)

    p_text = sub.add_parser("extract-text", help="write one chapter to a text file")
    p_text.add_argument("--epub", required=True)
    p_text.add_argument("--chapter", type=int, required=True)
    p_text.add_argument("--out", required=True)

    p_audio = sub.add_parser("extract-audio", help="pull the voice reference from a clip")
    p_audio.add_argument("--reference", required=True)
    p_audio.add_argument("--out", required=True)
    p_audio.add_argument("--start", type=float)
    p_audio.add_argument("--duration", type=float)

    p_synth = sub.add_parser("synthesize", help="speak a text file")
    p_synth.add_argument("--text", required=True)
    p_synth.add_argument("--reference-wav", required=True)
    p_synth.add_argument("--out", required=True)

    p_run = sub.add_parser("run", help="all three stages")
    p_run.add_argument("--epub", required=True)
    p_run.add_argument("--chapter", type=int, required=True)
    p_run.add_argument("--reference", required=True)
    p_run.add_argument("--out", required=True)
    p_run.add_argument("--start", type=float)
    p_run.add_argument("--duration", type=float)

    for p in (p_synth, p_run):
        p.add_argument("--model", default="openbmb/VoxCPM-0.5B",
                       help="HF repo id or local directory of the model")
        p.add_argument("--prompt-text", default=None,
                       help="transcript of the reference clip (required by VoxCPM-0.5B)")
        p.add_argument("--max-chars", type=int, default=220)
        p.add_argument("--cfg-value", type=float, default=2.0)
        p.add_argument("--inference-timesteps", type=int, default=10)
        p.add_argument("--gap-ms", type=int, default=320)
        p.add_argument("--denoise", action="store_true")
        p.add_argument("--device", default=None)
        p.add_argument("--no-resume", action="store_true")

    args = parser.parse_args(argv)

    if args.command == "extract-text":
        title, text = chapter_text(load_entries(args.epub), args.chapter)
        with open(args.out, "w", encoding="utf-8") as fh:
            fh.write(text)
        print(f"{title}\n{len(text)} chars -> {args.out}")
        return 0

    if args.command == "extract-audio":
        extract_audio(args.reference, args.out, args.start, args.duration)
        print(f"wrote {args.out}")
        return 0

    if args.command == "synthesize":
        with open(args.text, encoding="utf-8") as fh:
            text = fh.read()
        synthesize(text, args.reference_wav, args.out, args.model,
                   prompt_text=args.prompt_text, max_chars=args.max_chars,
                   cfg_value=args.cfg_value, inference_timesteps=args.inference_timesteps,
                   gap_ms=args.gap_ms, denoise=args.denoise, device=args.device,
                   resume=not args.no_resume)
        return 0

    # run
    title, text = chapter_text(load_entries(args.epub), args.chapter)
    print(f"[text] {title} ({len(text)} chars)")
    ref_wav = os.path.splitext(args.out)[0] + ".reference.wav"
    extract_audio(args.reference, ref_wav, args.start, args.duration)
    print(f"[audio] reference -> {ref_wav}")
    synthesize(text, ref_wav, args.out, args.model,
               prompt_text=args.prompt_text, max_chars=args.max_chars,
               cfg_value=args.cfg_value, inference_timesteps=args.inference_timesteps,
               gap_ms=args.gap_ms, denoise=args.denoise, device=args.device,
               resume=not args.no_resume)
    return 0


if __name__ == "__main__":
    sys.exit(main())
