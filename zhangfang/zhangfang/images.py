from __future__ import annotations

import base64
import io
from pathlib import Path
from typing import Any

from PIL import Image, ImageOps, UnidentifiedImageError

HEIF_EXTS = {".heic", ".heif"}


class ImagePrepError(Exception):
    """图片无法读取或压缩失败。"""


def _register_heif() -> bool:
    try:
        import pillow_heif  # type: ignore[import-not-found]
    except ImportError:
        return False
    pillow_heif.register_heif_opener()
    return True


def _to_rgb(im: Image.Image) -> Image.Image:
    if im.mode == "RGB":
        return im
    if im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info):
        rgba = im.convert("RGBA")
        background = Image.new("RGB", rgba.size, (255, 255, 255))
        background.paste(rgba, mask=rgba.split()[-1])
        return background
    return im.convert("RGB")


def prepare_image(
    path: str | Path,
    max_side: int = 2048,
    quality: int = 85,
    max_bytes: int = 1_500_000,
) -> dict[str, Any]:
    """读图 → 摆正 → 缩到长边 max_side → JPEG 压缩到 max_bytes 以内 → data URL。"""
    p = Path(path)
    if p.suffix.lower() in HEIF_EXTS and not _register_heif():
        raise ImagePrepError("HEIC/HEIF 需要安装 pillow-heif：pip install pillow-heif")

    try:
        with Image.open(p) as raw:
            im = _to_rgb(ImageOps.exif_transpose(raw))
            im.load()
            im = im.copy()
    except (UnidentifiedImageError, OSError) as exc:
        raise ImagePrepError(f"无法读取图片：{exc}") from exc

    longest = max(im.size)
    if longest > max_side:
        ratio = max_side / longest
        im = im.resize(
            (max(1, round(im.width * ratio)), max(1, round(im.height * ratio))),
            Image.Resampling.LANCZOS,
        )

    while True:
        buffer = io.BytesIO()
        im.save(buffer, format="JPEG", quality=quality, optimize=True)
        data = buffer.getvalue()
        if len(data) <= max_bytes or max(im.size) <= 640:
            break
        ratio = 0.85
        im = im.resize(
            (max(1, round(im.width * ratio)), max(1, round(im.height * ratio))),
            Image.Resampling.LANCZOS,
        )

    if len(data) > max_bytes:
        raise ImagePrepError(f"压缩后仍超过 {max_bytes} 字节（{len(data)}）")

    encoded = base64.b64encode(data).decode("ascii")
    return {
        "data_url": f"data:image/jpeg;base64,{encoded}",
        "mime": "image/jpeg",
        "width": im.width,
        "height": im.height,
        "bytes": len(data),
    }
