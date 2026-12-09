"""Keep vocabulary hints out of dictated messages without deleting spoken terms."""
import re


def recognition_context(vocabulary):
    if not vocabulary.strip():
        return ""
    return "Vocabulary: " + vocabulary.strip()


def clean_transcript(text, vocabulary):
    # A long verbatim copy of the supplied prompt is a hallucinated hint list.
    # Individual technical words and short spoken lists must remain untouched.
    words = re.findall(r"\w+", vocabulary, re.UNICODE)
    if len(words) < 8:
        return text.strip()
    sequence = r"[\W_]+".join(re.escape(word) for word in words)
    echo = r"(?<!\w)(?:(?:Technical vocabulary \(spelling hints only, transcribe only the audio\):|Vocabulary:|Russian English)\s*)?" + sequence + r"(?!\w)"
    return re.sub(echo, "", text, flags=re.IGNORECASE).strip(" \n,;:")


def can_reuse_transcript(state):
    """Avoid decoding a silent tail only after an already decoded quiet endpoint."""
    import numpy as np
    if not state.text or len(state.audio_accum) < 3200:
        return False
    # Conservative peak threshold: any potentially audible last word forces decode.
    return (not len(state.buffer) or np.max(np.abs(state.buffer)) < 0.001) and np.max(np.abs(state.audio_accum[-3200:])) < 0.001
