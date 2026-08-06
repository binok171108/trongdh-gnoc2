# EPUB chapter → spoken audio (VoxCPM voice cloning)

`epub_tts.py` reads one chapter out of an EPUB and speaks it in a voice cloned
from a reference recording. Only the audio track of the reference is used —
video frames are never decoded.

## Requirements

```bash
pip install voxcpm            # pulls torch, torchaudio, transformers, ...
apt-get install -y ffmpeg     # reference-audio extraction
```

## Usage

All three stages at once:

```bash
python3 tts/epub_tts.py run \
    --epub book.epub \
    --chapter 516 \
    --reference recording.mov \
    --model openbmb/VoxCPM-0.5B \
    --prompt-text "exact transcript of the reference clip" \
    --out chapter516.wav
```

Or one stage at a time — useful when you want to inspect the text or trim the
reference clip before spending time on synthesis:

```bash
python3 tts/epub_tts.py extract-text  --epub book.epub --chapter 516 --out ch516.txt
python3 tts/epub_tts.py extract-audio --reference recording.mov --out ref.wav --start 2 --duration 12
python3 tts/epub_tts.py synthesize    --text ch516.txt --reference-wav ref.wav \
                                      --model openbmb/VoxCPM-0.5B \
                                      --prompt-text "..." --out chapter516.wav
```

### Options that matter

| Flag | Default | Notes |
| --- | --- | --- |
| `--model` | `openbmb/VoxCPM-0.5B` | HF repo id **or a local directory** of weights |
| `--prompt-text` | none | VoxCPM-0.5B clones from prompt audio **paired with its transcript**. Omit it only on VoxCPM2, which clones from reference audio alone. |
| `--max-chars` | `220` | Chunk size handed to the model |
| `--cfg-value` | `2.0` | Higher tracks the reference voice more closely |
| `--inference-timesteps` | `10` | Raise for quality, lower for speed |
| `--device` | auto | `cpu`, `cuda`, `mps` |
| `--no-resume` | off | By default finished chunks in `<out>.parts/` are reused |

Long chapters are synthesized chunk by chunk into `<out>.parts/`, so an
interrupted run picks up where it stopped instead of starting over.

## Notes

- **Truncated EPUBs still work.** The reader rebuilds the file list by scanning
  zip local file headers rather than relying on the central directory, which is
  the first thing lost when a download is cut short.
- **Chapter lookup** matches `chapNNNN.xhtml` by number, falling back to the
  OPF spine position when filenames aren't numbered.
- **CPU is slow.** A ~12k-character chapter is roughly 14 minutes of speech and
  around 100 chunks; expect a multi-hour run on a few CPU cores. Use a GPU where
  possible.

## Getting the weights

`--model` accepts a local directory, so the weights can be staged out of band:

```bash
huggingface-cli download openbmb/VoxCPM-0.5B --local-dir ./VoxCPM-0.5B
python3 tts/epub_tts.py synthesize --model ./VoxCPM-0.5B ...
```

This matters in sandboxes with restricted egress: if `huggingface.co` and
`modelscope.cn` are not reachable, the download step is the only part of the
pipeline that fails, and a pre-staged directory works around it.
