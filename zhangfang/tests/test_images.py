import base64
import tempfile
import unittest
from pathlib import Path

from PIL import Image

from zhangfang.images import ImagePrepError, prepare_image


class ImagesTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self._tmp.name)

    def tearDown(self):
        self._tmp.cleanup()

    def test_resize_and_data_url(self):
        path = self.dir / "big.png"
        Image.new("RGB", (3000, 1500), (200, 30, 30)).save(path)
        result = prepare_image(path, max_side=2048, quality=85, max_bytes=1_500_000)
        self.assertTrue(result["data_url"].startswith("data:image/jpeg;base64,"))
        self.assertEqual((result["width"], result["height"]), (2048, 1024))
        self.assertLessEqual(result["bytes"], 1_500_000)
        raw = base64.b64decode(result["data_url"].split(",", 1)[1])
        self.assertEqual(raw[:2], b"\xff\xd8")

    def test_rgba_to_jpeg(self):
        path = self.dir / "alpha.png"
        Image.new("RGBA", (100, 80), (0, 0, 255, 128)).save(path)
        result = prepare_image(path)
        self.assertEqual((result["width"], result["height"]), (100, 80))
        self.assertTrue(result["data_url"].startswith("data:image/jpeg;base64,"))

    def test_max_bytes_shrinks(self):
        path = self.dir / "noise.png"
        Image.effect_noise((1200, 1200), 100).convert("RGB").save(path)
        result = prepare_image(path, max_side=2048, quality=90, max_bytes=500_000)
        self.assertLessEqual(result["bytes"], 500_000)
        self.assertLess(result["width"], 1200)

    def test_bad_file(self):
        path = self.dir / "bad.jpg"
        path.write_text("not an image", encoding="utf-8")
        with self.assertRaises(ImagePrepError):
            prepare_image(path)


if __name__ == "__main__":
    unittest.main()
