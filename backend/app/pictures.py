"""Makes a small, clean picture from an uploaded file. The file itself is never kept."""

import asyncio
import logging
import threading
import warnings
from io import BytesIO

from fastapi import Request
from fastapi.concurrency import run_in_threadpool
from PIL import ExifTags, Image
from starlette.requests import ClientDisconnect

from app.errors import ApiError

logger = logging.getLogger(__name__)

MOST_BYTES = 2 * 1024 * 1024
MOST_PIXELS = 12_000_000
SIZE = 256  # pixels, both ways
FORMATS = ("JPEG", "PNG", "WEBP")
MOST_SCANS = 100  # in a JPEG. A normal one has at most about 12
STRIP = 16

# Pillow refuses twice this number by itself, before it makes room for the pixels. Between the two
# it only warns.
Image.MAX_IMAGE_PIXELS = MOST_PIXELS // 2
warnings.filterwarnings("ignore", category=Image.DecompressionBombWarning)

# A large picture can take hundreds of MB while it is opened, so one at a time.
_decoding = threading.Lock()


def _too_large(what: str) -> ApiError:
    return ApiError(413, "picture_too_large", f"That picture is too large: the most is {what}.")


def _bad_picture() -> ApiError:
    message = "We can't read that picture. Use a JPEG, PNG or WebP file."
    return ApiError(400, "bad_picture", message)


async def read_picture(request: Request) -> bytes:
    """Make a picture from the body. Hold no database connection meanwhile."""
    data = bytearray()
    try:
        async for chunk in request.stream():
            data += chunk
            if len(data) > MOST_BYTES:  # counted, because Content-Length can be missing or wrong
                raise _too_large("2 MB")
    except ClientDisconnect:
        raise _bad_picture() from None  # nobody reads this
    # Waiting here, and not in a thread, leaves the threads to the other requests.
    while not _decoding.acquire(blocking=False):
        await asyncio.sleep(0.05)
    try:
        return await run_in_threadpool(make_picture, bytes(data))
    finally:
        _decoding.release()


def make_picture(data: bytes) -> bytes:
    """The middle square as a small WebP, with nothing else from the file."""
    try:
        return _make(data)
    except (ApiError, MemoryError):
        raise
    except Image.DecompressionBombError:
        raise _too_large("12 million pixels") from None
    except Exception as error:  # broken files fail in many ways
        logger.info("Refused a picture: %s", type(error).__name__)
        raise _bad_picture() from None


def _make(data: bytes) -> bytes:
    # Each scan goes over the whole picture again, so thousands of tiny ones would take minutes.
    if data.startswith(b"\xff\xd8") and data.count(b"\xff\xda") > MOST_SCANS:
        raise _bad_picture()
    # Goes by the content. This reads only the start; load() reads the pixels.
    with Image.open(BytesIO(data), formats=FORMATS) as image:
        if image.width * image.height > MOST_PIXELS:
            raise _too_large("12 million pixels")
        image.draft(None, (2 * SIZE, 2 * SIZE))  # a large JPEG is opened smaller, to save memory
        image.load()  # the first frame
        small = _middle_square(image)
        turned = _orientation(image)
    small = small.resize((SIZE, SIZE), Image.Resampling.LANCZOS)
    if turned is not None:
        small = small.transpose(turned)
    result = BytesIO()
    small.save(result, "WEBP", quality=85, method=4)
    return result.getvalue()


def _middle_square(image: Image.Image) -> Image.Image:
    """The middle square on white, made smaller in strips, so there is no second large copy."""
    factor = max(1, min(image.size) // (2 * SIZE))
    count = min(image.size) // factor
    side = count * factor
    left, top = (image.width - side) // 2, (image.height - side) // 2
    small = Image.new("RGB", (count, count))
    for row in range(0, count, STRIP):
        end = min(row + STRIP, count)
        strip = image.crop((left, top + row * factor, left + side, top + end * factor))
        if strip.mode.startswith("I"):  # 16 bits of grey
            strip = strip.convert("I").point(lambda value: value / 256).convert("L")
        strip = strip.convert("RGBA")
        white = Image.new("RGBA", strip.size, "white")
        white.alpha_composite(strip)
        small.paste(white.convert("RGB").reduce(factor), (0, row))
    return small


def _orientation(image: Image.Image) -> Image.Transpose | None:
    """How to turn a photo from a phone that was held sideways."""
    try:
        value = image.getexif().get(ExifTags.Base.Orientation)
    except Exception:  # the picture itself is fine
        return None
    return {
        2: Image.Transpose.FLIP_LEFT_RIGHT,
        3: Image.Transpose.ROTATE_180,
        4: Image.Transpose.FLIP_TOP_BOTTOM,
        5: Image.Transpose.TRANSPOSE,
        6: Image.Transpose.ROTATE_270,
        7: Image.Transpose.TRANSVERSE,
        8: Image.Transpose.ROTATE_90,
    }.get(value)
