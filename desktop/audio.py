"""Whisper worker. The desktop supervisor owns its idle lifetime."""

import os
from threading import Lock

from fastapi import FastAPI, HTTPException, UploadFile, Form
from faster_whisper import WhisperModel

app = FastAPI()


@app.get("/health")
def health():
    return {"ok": True}


class Speech:
    def __init__(self):
        self.lock = Lock()
        self.model = self.name = None

    def transcribe(self, name, audio, language):
        with self.lock:
            if self.name != name:
                self.model = self.name = None
                self.model = WhisperModel(
                    name, device="cpu", compute_type="int8",
                    cpu_threads=int(os.getenv("SPEACHES_CPU_THREADS", "2")),
                )
                self.name = name
            segments, info = self.model.transcribe(
                audio, language=language or None, word_timestamps=True,
            )
            rows = [
                dict(id=s.id, start=s.start, end=s.end, text=s.text,
                     words=[dict(word=w.word, start=w.start, end=w.end,
                                 probability=w.probability) for w in s.words or []])
                for s in segments
            ]
            return dict(language=info.language, duration=info.duration, segments=rows,
                        text="".join(s["text"] for s in rows).strip(),
                        words=[w for s in rows for w in s["words"]])


speech = Speech()


@app.post("/v1/audio/transcriptions")
def transcribe(file: UploadFile, model: str = Form(...), language: str = Form("")):
    allowed = {os.getenv(k) for k in ("AI_TRANSCRIPTION_MODEL", "DISCOVERY_WHISPER_MODEL")}
    if not model or model not in allowed:
        raise HTTPException(400, "Select a configured Whisper model")
    if file.size and file.size > int(os.environ["AUDIO_EVENT_MAX_UPLOAD_BYTES"]):
        raise HTTPException(413, "Audio exceeds the upload limit")
    return speech.transcribe(model, file.file, language)
