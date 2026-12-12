"""Local Japanese speech synthesis with VOICEVOX CORE.

The files come from VOICEVOX's downloader (it asks to accept the VOICEVOX model and
ONNX Runtime terms) and live on the Pi host, not in the image:
  <dir>/onnxruntime/lib/libvoicevox_onnxruntime.so.*  <dir>/dict/open_jtalk_dic_utf_8-*
  <dir>/models/vvms/*.vvm
Using a voice requires crediting it, e.g. "VOICEVOX:四国めたん".

On a Pi 5 (4 threads) synthesis runs at RTF ~0.9, so replies are synthesized one
sentence at a time and each sentence plays while the next one is synthesized.
"""

from __future__ import annotations

import asyncio
import re
from collections.abc import Callable
from pathlib import Path

import voicevox_core.asyncio as vv

_SENTENCE_END = re.compile(r"(?<=[。！？!?\n])")


def split_sentences(text: str) -> list[str]:
    """Split after 。！？!? and newlines; drop empty pieces."""
    return [s.strip() for s in _SENTENCE_END.split(text) if s.strip()]


class Synthesizer:
    """Wraps VOICEVOX's asyncio API on a private event loop.

    The blocking API holds the GIL while it synthesizes, which stalls playback of the
    previous sentence; the asyncio API synthesizes on VOICEVOX's own threads.
    """

    def __init__(self, voicevox_dir: Path, style_id: int, threads: int = 4) -> None:
        self.style_id = style_id
        self._loop = asyncio.new_event_loop()
        self._syn = self._loop.run_until_complete(self._load(voicevox_dir, threads))

    async def _load(self, voicevox_dir: Path, threads: int) -> vv.Synthesizer:
        libs = voicevox_dir / "onnxruntime" / "lib"
        lib = next(libs.glob("libvoicevox_onnxruntime*.so*"))
        dic = next((voicevox_dir / "dict").glob("open_jtalk_dic_utf_8-*"))
        ort = await vv.Onnxruntime.load_once(filename=str(lib))
        ojt = await vv.OpenJtalk.new(str(dic))
        syn = vv.Synthesizer(ort, ojt, cpu_num_threads=threads)
        for vvm in sorted((voicevox_dir / "models" / "vvms").glob("*.vvm")):
            async with await vv.VoiceModelFile.open(str(vvm)) as model:
                if any(s.id == self.style_id for c in model.metas for s in c.styles):
                    await syn.load_voice_model(model)
                    return syn
        raise ValueError(f"VOICEVOX style {self.style_id} not found in {voicevox_dir}")

    def synthesize(self, text: str) -> bytes:
        """One piece of text -> WAV bytes (24 kHz mono 16-bit)."""
        return self._loop.run_until_complete(self._syn.tts(text, self.style_id))

    def speak(
        self,
        text: str,
        play: Callable[[bytes], None],
        on_first_play: Callable[[], None] | None = None,
    ) -> None:
        """Synthesize sentence by sentence; play each while the next is synthesized.

        on_first_play is called right before the first sentence plays (for timing).
        """
        self._loop.run_until_complete(self._speak(text, play, on_first_play))

    async def _speak(
        self,
        text: str,
        play: Callable[[bytes], None],
        on_first_play: Callable[[], None] | None = None,
    ) -> None:
        wavs: asyncio.Queue[bytes | None] = asyncio.Queue(maxsize=2)

        async def produce() -> None:
            try:
                for sentence in split_sentences(text):
                    await wavs.put(await self._syn.tts(sentence, self.style_id))
            except Exception as e:  # the speaker just stops early; keep the listener up
                print(f"[voice] synthesis error: {e!r}", flush=True)
            finally:
                await wavs.put(None)

        producer = asyncio.create_task(produce())
        first = True
        while (wav := await wavs.get()) is not None:
            if first and on_first_play is not None:
                on_first_play()
            first = False
            await asyncio.to_thread(play, wav)  # aplay blocks; keep the loop free
        await producer
