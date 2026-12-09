import unittest
from types import SimpleNamespace
import numpy as np
from speech_text import clean_transcript, recognition_context, can_reuse_transcript

VOCAB = 'Python NumPy pandas PostgreSQL Redis Docker Kubernetes FastAPI React TypeScript JavaScript WebSocket API GitHub SQL OpenAI ChatGPT Codex'


class SpeechTextTest(unittest.TestCase):
    def test_prompt_echo_never_becomes_a_message(self):
        self.assertEqual(clean_transcript('Russian English ' + VOCAB, VOCAB), '')
        self.assertEqual(clean_transcript(recognition_context(VOCAB), VOCAB), '')
        self.assertEqual(clean_transcript('Добавь кэш в Redis. ' + VOCAB, VOCAB), 'Добавь кэш в Redis.')

    def test_real_technical_speech_survives(self):
        for text in ['Python NumPy pandas', 'Add a WebSocket endpoint to FastAPI.', 'Используй Redis и PostgreSQL.', 'Russian English Python']:
            self.assertEqual(clean_transcript(text, VOCAB), text)
        self.assertEqual(clean_transcript('Python SQL', 'Python SQL'), 'Python SQL')

    def test_only_an_already_decoded_silent_endpoint_can_skip_work(self):
        state = SimpleNamespace(text='Hello', audio_accum=np.zeros(4000), buffer=np.zeros(1000))
        self.assertTrue(can_reuse_transcript(state))
        state.buffer[100] = .003  # A quiet consonant in the final PCM must be decoded.
        self.assertFalse(can_reuse_transcript(state))
        state.buffer[:] = 0
        state.audio_accum[-500] = .003
        self.assertFalse(can_reuse_transcript(state))
        state.audio_accum[:] = 0
        state.text = ''
        self.assertFalse(can_reuse_transcript(state))


if __name__ == '__main__':
    unittest.main()
