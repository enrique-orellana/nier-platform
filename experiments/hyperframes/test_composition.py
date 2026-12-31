import unittest
from html.parser import HTMLParser
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from composition import composition, export_project, fixture


class Tags(HTMLParser):
    def __init__(self, html):
        super().__init__()
        self.clips = {}
        self.feed(html)

    def handle_starttag(self, tag, attrs):
        info = dict(attrs)
        if "id" in info:
            name = info["id"]
            if name in self.clips:
                raise ValueError(f"duplicate id {name}")
            self.clips[name] = info


class CompositionTests(unittest.TestCase):
    def setUp(self):
        self.props = fixture()
        self.sub = self.props["subtitles"]

    def test_audio_gap(self):
        clips = Tags(composition(self.props)).clips
        self.assertIn("muted", clips["plate"])
        self.assertEqual(clips["source-0"]["data-duration"], "2.0")
        self.assertEqual(clips["bleep-0"]["data-start"], "2.0")
        self.assertEqual(clips["source-2600"]["data-media-start"], "2.6")
        self.assertEqual(clips["source-2600"]["data-start"], "2.6")

    def test_multiple_censors_including_edges(self):
        self.sub["censors"] = [dict(startMs=a, endMs=b, soundId="bleep")
                               for a, b in [(0, 300), (3700, 4000)]]
        clips = Tags(composition(self.props)).clips
        self.assertEqual([x for x in clips if x.startswith("source-")], ["source-300"])
        self.assertEqual(clips["source-300"]["data-duration"], "3.4")

    def test_escaped_text_and_no_remote_source(self):
        self.props["videoUrl"] = "https://example.invalid/private.mp4"
        self.sub["blocks"][0]["words"][0]["text"] = "</span><script>alert(1)</script>"
        html = composition(self.props)
        self.assertNotIn("example.invalid", html)
        self.assertIn("&lt;script&gt;", html)
        self.assertNotIn("<script>alert", html)

    def test_unsupported_layout(self):
        self.props["layout"] = {"layers": []}
        with self.assertRaises(ValueError):
            composition(self.props)

    def test_overlapping_censors_rejected_before_export(self):
        self.sub["censors"].append(dict(startMs=2500, endMs=3000, soundId="bleep"))
        with TemporaryDirectory() as folder, patch("composition.subprocess.run") as run:
            project = Path(folder) / "studio"
            with self.assertRaises(ValueError):
                export_project(self.props, Path(folder) / "missing.mp4", project)
            self.assertFalse(project.exists())
            run.assert_not_called()

    def test_unsafe_style(self):
        for key in ["fontColor", "highlightColor", "positionX", "fontSize"]:
            with self.subTest(key=key), self.assertRaises(ValueError):
                self.props = fixture()
                self.props["subtitles"]["style"][key] = '";alert(1)//'
                composition(self.props)

    def test_overlapping_blocks_and_words(self):
        for field in [self.sub["blocks"], self.sub["blocks"][0]["words"]]:
            old = field[1]["startMs"]
            field[1]["startMs"] -= 1
            with self.assertRaises(ValueError):
                composition(self.props)
            field[1]["startMs"] = old

    def test_invalid_censors(self):
        for a, b in [(-100, 300), (0, 100), (33, 400), (3800, 4100), (2000, 1000)]:
            self.sub["censors"] = [dict(startMs=a, endMs=b, soundId="bleep")]
            with self.subTest(start=a, end=b), self.assertRaises(ValueError):
                composition(self.props)

    def test_caption_timing(self):
        html = composition(self.props)
        clips = Tags(html).clips
        self.assertEqual(clips["phrase-2"]["data-start"], "2.7")
        self.assertIn('tl.set("#w-0-1", {color:"#E2FF72"}, 0.43);', html)
        self.assertEqual(len([id for id in clips if id.startswith("w-")]), 9)
