import base64
import queue
import unittest
from voice_input import coalesce_audio


def pcm(value):
    return {'type': 'audio', 'pcm': base64.b64encode(value).decode()}


class VoiceInputTest(unittest.TestCase):
    def test_batch_keeps_all_audio_and_never_crosses_finish_or_session_boundaries(self):
        for boundary in [{'type': 'finish'}, {'type': 'cancel'}, {'type': 'start', 'id': 'new'}, None]:
            inbox = queue.Queue()
            inbox.put(pcm(b'tail')); inbox.put(boundary); inbox.put(pcm(b'next'))
            merged, pending, has_pending = coalesce_audio(pcm(b'head'), inbox)
            self.assertEqual(base64.b64decode(merged['pcm']), b'headtail')
            self.assertEqual(pending, boundary)
            self.assertTrue(has_pending)
            self.assertEqual(merged['final_batch'], boundary == {'type': 'finish'})
            self.assertEqual(inbox.get(), pcm(b'next'))
