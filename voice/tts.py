from __future__ import annotations

import asyncio
import re
from collections.abc import Callable
from pathlib import Path

import voicevox_core.asyncio as vv

_SENTENCE_END = re.compile(r"(?<=[。！？!?\n])")


def split_sentences(text: str) -> list[str]:
    return [s.strip() for s in _SENTENCE_END.split(text) if s.strip()]


class Synthesizer:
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
        return self._loop.run_until_complete(self._syn.tts(text, self.style_id))

    def speak(
        self,
        text: str,
        play: Callable[[bytes], None],
        on_first_play: Callable[[], None] | None = None,
    ) -> None:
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
            except Exception as e:
                print(f"[voice] synthesis error: {e!r}", flush=True)
            finally:
                await wavs.put(None)

        producer = asyncio.create_task(produce())
        first = True
        while (wav := await wavs.get()) is not None:
            if first and on_first_play is not None:
                on_first_play()
            first = False
            await asyncio.to_thread(play, wav)
        await producer
