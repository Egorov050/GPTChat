"""Coalesce queued PCM frames so slow inference never replays stale updates."""
import base64
import json
import queue
import threading


def coalesce_audio(message, inbox):
    frames = [base64.b64decode(message['pcm'])]
    pending = None
    while True:
        try:
            next_message = inbox.get_nowait()
        except queue.Empty:
            break
        if next_message is None or next_message.get('type') != 'audio':
            pending = next_message
            return {**message, 'pcm': base64.b64encode(b''.join(frames)).decode(), 'final_batch': next_message is not None and next_message.get('type') == 'finish'}, pending, True
        frames.append(base64.b64decode(next_message['pcm']))
    return {**message, 'pcm': base64.b64encode(b''.join(frames)).decode()}, pending, False


def messages(stream):
    inbox = queue.Queue()

    def read():
        try:
            for line in stream:
                try:
                    inbox.put(json.loads(line))
                except ValueError:
                    inbox.put({'type': 'invalid'})
        finally:
            inbox.put(None)

    threading.Thread(target=read, daemon=True).start()
    pending, has_pending = None, False
    while True:
        message = pending if has_pending else inbox.get()
        has_pending = False
        if message is None:
            return
        if message.get('type') == 'audio':
            message, pending, has_pending = coalesce_audio(message, inbox)
        yield message
