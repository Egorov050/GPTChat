import unittest
from tinyasr_worker import Transcript


class TranscriptTest(unittest.TestCase):
    def test_commits_do_not_duplicate_partials_and_replace_rewrites_once(self):
        t = Transcript()
        self.assertEqual(t.apply([{'type': 'partial', 'open': [{'text': 'Привет'}], 'tail': [{'text': 'мир'}]}]), 'Привет мир')
        self.assertEqual(t.apply([{'type': 'commit', 'words': [{'text': 'Привет,'}, {'text': 'мир!'}]}]), 'Привет, мир!')
        self.assertEqual(t.apply([{'type': 'partial', 'open': [{'text': 'FastAPI'}], 'tail': []}]), 'Привет, мир! FastAPI')
        self.assertEqual(t.apply([{'type': 'replace', 'words': [{'text': 'Fast'}, {'text': 'API', 'join': True}]}]), 'FastAPI')
