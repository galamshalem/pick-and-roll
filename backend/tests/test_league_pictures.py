"""A league's picture: who may see and change it, and what is made of an upload."""
# ruff: noqa: F811 (fixtures from another file)

import random
import sqlite3
import struct
import threading
import time
import zlib
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import timedelta
from io import BytesIO

import pytest
from PIL import Image
from sqlalchemy import event, func, select

from app import leagues, pictures
from app.main import create_app
from app.models import LeaguePicture
from tests.conftest import ContractClient
from tests.test_league_changes import (
    delete,
    just_before_the_lock,  # noqa: F401
    league,  # noqa: F401
    leave,
    noa,  # noqa: F401
    omer,  # noqa: F401
    rename,
)
from tests.test_leagues import create, join, table

RED, GREEN, BLUE, WHITE = (255, 0, 0), (0, 255, 0), (0, 0, 255), (255, 255, 255)


def encode(image, kind="PNG", **options):
    file = BytesIO()
    image.save(file, kind, **options)
    return file.getvalue()


def plain(color=RED, size=(40, 30), kind="PNG", **options):
    return encode(Image.new("RGB", size, color), kind, **options)


def corners(size=(400, 400)):
    """Red and green above, blue and white below."""
    width, height = size
    image = Image.new("RGB", size, RED)
    image.paste(GREEN, (width // 2, 0, width, height // 2))
    image.paste(BLUE, (0, height // 2, width // 2, height))
    image.paste(WHITE, (width // 2, height // 2, width, height))
    return image


def address(league):
    return f"/api/leagues/{league['id']}/picture"


def put(client, league, content=None, **options):
    return client.put(address(league), content=plain() if content is None else content, **options)


def remove(client, league):
    return client.delete(address(league))


def made(data):
    """The picture that the server makes, opened."""
    side = min(640, *Image.open(BytesIO(data)).size)
    image = Image.open(BytesIO(pictures.make_picture(data)))
    image.load()
    assert (image.format, image.size) == ("WEBP", (side, side))
    return image


def looks(image, *points):
    """The nearest pure colour at each point, in quarters of the picture."""
    colors = []
    for x, y in points:
        pixel = image.convert("RGB").getpixel((x * image.width // 4, y * image.height // 4))
        colors.append(tuple(round(part / 255) * 255 for part in pixel))
    return colors


FOUR = ((1, 1), (3, 1), (1, 3), (3, 3))


def refused(data):
    with pytest.raises(pictures.ApiError) as caught:
        pictures.make_picture(data)
    return caught.value.status, caught.value.code


def rows(db):
    db.rollback()
    return db.scalar(select(func.count()).select_from(LeaguePicture))


# Add, see, replace and remove


def test_add_see_and_remove(client, omer, league):
    assert league["picture_url"] is None
    response = put(client, league)
    changed = response.json()
    url = changed["picture_url"]
    assert (response.status_code, changed) == (200, {**league, "picture_url": url})
    assert url.startswith(f"/api/leagues/{league['id']}/picture?v=")
    for person in (client, omer):
        picture = person.get(url)
        assert picture.status_code == 200
        assert looks(Image.open(BytesIO(picture.content)), (2, 2)) == [RED]
    removed = remove(client, league)
    assert (removed.status_code, removed.json()) == (200, league)
    assert client.get(url).status_code == 404
    assert remove(client, league).json() == league  # nothing to remove


def test_every_answer_has_the_address(client, omer, league):
    url = put(client, league).json()["picture_url"]
    answers = [
        client.get("/api/leagues").json()[0],
        omer.get("/api/leagues").json()[0],
        join(omer, league["invite_code"]).json(),
        omer.get(f"/api/leagues/{league['id']}/standings").json()["league"],
        rename(client, league).json(),
    ]
    assert [answer["picture_url"] for answer in answers] == [url] * 5


def test_replace(client, league, db):
    first = put(client, league).json()["picture_url"]
    second = put(client, league, plain(BLUE)).json()["picture_url"]
    assert first != second
    assert rows(db) == 1
    assert looks(Image.open(BytesIO(client.get(second).content)), (2, 2)) == [BLUE]
    again = put(client, league, plain(BLUE)).json()["picture_url"]
    assert again != second


def test_a_refused_picture_changes_nothing(client, league):
    url = put(client, league).json()["picture_url"]
    before = client.get(url).content
    assert put(client, league, b"nope").status_code == 400
    assert client.get("/api/leagues").json()[0]["picture_url"] == url
    assert client.get(url).content == before


def test_headers(client, league):
    url = put(client, league).json()["picture_url"]
    old = put(client, league).json()["picture_url"], url
    current, former = (client.get(address) for address in old)
    assert current.headers["cache-control"] == "private, max-age=31536000, immutable"
    for other in (former, client.get(address(league)), client.get(address(league) + "?v=")):
        assert other.headers["cache-control"] == "private, no-cache"
        assert other.content == current.content
    assert current.headers["content-type"] == "image/webp"
    assert current.headers["x-content-type-options"] == "nosniff"


# Who may


def test_strangers_and_former_members_find_nothing(client, omer, make_client, league):
    url = put(client, league).json()["picture_url"]
    leave(omer, league)
    stranger = make_client("stranger")
    missing = {"id": 999}
    for person, which, seen in (
        (omer, league, url),
        (stranger, league, url),
        (stranger, missing, address(missing)),
        (client, {"id": "abc"}, address({"id": "abc"})),
    ):
        answers = [person.get(seen), put(person, which), put(person, which, b"nope")]
        answers.append(remove(person, which))
        expected = {"code": "not_found", "message": "We can't find that league."}
        assert [(a.status_code, a.json()) for a in answers] == [(404, expected)] * 4


@pytest.mark.parametrize("content", [None, b"nope", b"x" * (pictures.MOST_BYTES + 1)])
def test_only_the_manager(client, omer, league, content):
    url = put(client, league).json()["picture_url"]
    for response in (put(omer, league, content), remove(omer, league)):
        assert (response.status_code, response.json()["code"]) == (403, "not_manager")
    assert client.get(url).status_code == 200


def test_the_next_manager(client, omer, league):
    url = put(client, league).json()["picture_url"]
    leave(client, league)
    assert omer.get(url).status_code == 200
    assert remove(omer, league).json()["picture_url"] is None


# It goes with the league


@pytest.mark.parametrize("action", [delete, leave])
def test_deleted_with_the_league(client, db, action):
    league, other = create(client), create(client, "Stays")
    put(client, league)
    kept = put(client, other).json()["picture_url"]
    assert action(client, league).status_code == 204
    assert rows(db) == 1
    assert client.get(kept).status_code == 200


def test_the_list_and_the_table_do_not_read_pictures(app, client, league):
    put(client, league)
    statements = []

    def record(_connection, _cursor, statement, *_):
        statements.append(statement)

    event.listen(app.state.engine, "before_cursor_execute", record)
    try:
        client.get("/api/leagues")
        table(client, league)
    finally:
        event.remove(app.state.engine, "before_cursor_execute", record)
    assert any("league_pictures.version" in statement for statement in statements)
    assert not any("league_pictures.picture" in statement for statement in statements)


def test_an_older_database_gets_the_table(settings, clock):
    with ContractClient(create_app(settings, clock)) as client:
        body = {"email": "dana@example.com", "username": "dana", "password": "a-test-password"}
        client.post("/api/auth/register", json=body)
        league, cookie = create(client), client.cookies["pr_session"]
    with closing(sqlite3.connect(settings.database_path)) as connection:
        before = connection.execute(
            "SELECT sql FROM sqlite_schema WHERE name = 'leagues'"
        ).fetchall()
        connection.execute("DROP TABLE league_pictures")
        connection.commit()
    with ContractClient(create_app(settings, clock)) as client:
        client.cookies.set("pr_session", cookie)
        assert client.get("/api/leagues").json() == [league]
        assert put(client, league).status_code == 200
    with closing(sqlite3.connect(settings.database_path)) as connection:
        after = connection.execute(
            "SELECT sql FROM sqlite_schema WHERE name = 'leagues'"
        ).fetchall()
    assert before == after


# At the same moment


@pytest.mark.parametrize("action", [put, remove])
@pytest.mark.parametrize("first", [leave, delete])
def test_no_longer_in_the_league(client, league, db, just_before_the_lock, first, action):
    if action is remove:
        put(client, league)
    just_before_the_lock(lambda: first(client, league))
    assert action(client, league).status_code == 404
    assert rows(db) == (action is remove and first is leave)


def test_no_longer_the_manager(client, omer, league, db, clock, just_before_the_lock):
    def leave_and_return():
        response = leave(client, league)
        clock.time += timedelta(minutes=1)
        join(client, league["invite_code"])
        return response

    just_before_the_lock(leave_and_return)
    assert put(client, league).status_code == 403
    assert rows(db) == 0


def test_others_can_save_while_a_picture_is_made(client, omer, league, monkeypatch):
    """No write lock, and no other request waits, while it is decoded."""
    started, go_on = threading.Event(), threading.Event()
    make = pictures.make_picture

    def slow(data):
        started.set()
        assert go_on.wait(10)
        return make(data)

    monkeypatch.setattr(pictures, "make_picture", slow)
    with ThreadPoolExecutor() as pool:
        upload = pool.submit(put, client, league)
        try:
            assert started.wait(10)
            create(omer, "Meanwhile")
            assert client.get("/api/leagues").status_code == 200
            assert not upload.done()
        finally:
            go_on.set()
        assert upload.result().status_code == 200


def test_one_at_a_time(client, monkeypatch):
    busy, most = [], []

    def count(data):
        busy.append(1)
        most.append(len(busy))
        time.sleep(0.05)
        busy.pop()
        return b"picture"

    monkeypatch.setattr(pictures, "make_picture", count)
    mine = [create(client, f"League {number}") for number in range(5)]
    with ThreadPoolExecutor() as pool:
        answers = list(pool.map(lambda league: put(client, league), mine))
    assert [answer.status_code for answer in answers] == [200] * 5
    assert most == [1] * 5
    assert put(client, mine[0]).status_code == 200


def test_the_next_one_works_after_a_failure(client, league):
    for _ in range(2):
        assert put(client, league, b"nope").status_code == 400
    assert put(client, league).status_code == 200


# Too large


def test_too_many_bytes(client, league):
    response = put(client, league, b"x" * (pictures.MOST_BYTES + 1))
    assert (response.status_code, response.json()["code"]) == (413, "picture_too_large")
    assert put(client, league, b"x" * pictures.MOST_BYTES).json()["code"] == "bad_picture"


def test_stops_reading_when_it_is_too_large(app, client, league):
    """Whatever Content-Length says."""
    sent = []
    messages = [{"type": "http.request", "body": b"x" * 2**16, "more_body": True}] * 1000

    async def ask(scope, receive, send):
        async def count():
            sent.append(1)
            return messages[len(sent) - 1]

        await app(scope, count if scope["type"] == "http" else receive, send)

    cookies = dict(client.cookies)
    direct = ContractClient(ask, cookies=cookies)
    response = put(direct, league, b"", headers={"Content-Length": "10"})
    assert response.status_code == 413
    assert len(sent) == pictures.MOST_BYTES // 2**16 + 1


def png_header(width, height):
    """A PNG that says how large it is, and has no pixels."""

    def chunk(name, data):
        return (
            struct.pack(">I", len(data)) + name + data + struct.pack(">I", zlib.crc32(name + data))
        )

    header = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", b"") + chunk(b"IEND", b"")


def webp_header(width, height):
    sizes = (width - 1).to_bytes(3, "little") + (height - 1).to_bytes(3, "little")
    body = b"WEBPVP8X" + struct.pack("<I", 10) + bytes(4) + sizes
    return b"RIFF" + struct.pack("<I", len(body)) + body


def jpeg_header(width, height):
    """A real one, with another size written into it."""
    data = plain(kind="JPEG")
    start = data.index(b"\xff\xc0") + 5
    return data[:start] + struct.pack(">HH", height, width) + data[start + 4 :]


@pytest.mark.parametrize("size", [(4000, 3001), (16000, 16000)])
@pytest.mark.parametrize("header", [png_header, webp_header, jpeg_header])
def test_too_many_pixels(monkeypatch, header, size):
    def load(_image):
        raise AssertionError("It was decoded")

    for kind in ("Png", "WebP", "Jpeg"):
        plugin = getattr(__import__(f"PIL.{kind}ImagePlugin"), f"{kind}ImagePlugin")
        monkeypatch.setattr(getattr(plugin, f"{kind}ImageFile"), "load", load, raising=False)
    assert refused(header(*size)) == (413, "picture_too_large")


@pytest.mark.filterwarnings("ignore::PIL.Image.DecompressionBombWarning")  # as in the app
def test_a_large_picture():
    assert looks(made(encode(corners((4000, 3000)), "JPEG")), *FOUR) == [RED, GREEN, BLUE, WHITE]
    assert looks(made(encode(corners((3000, 2000)))), *FOUR) == [RED, GREEN, BLUE, WHITE]


# Not a picture


def test_other_files_are_refused(client, league):
    for content in (
        b"",
        b"hello",
        b"<svg xmlns='http://www.w3.org/2000/svg'/>",
        b"\xff\xd8\xff\xe0\x00\x10JFIF\x00 not really a photo",
        plain(kind="GIF"),
        plain(kind="BMP"),
        plain(kind="TIFF"),
        plain(kind="PPM"),
        plain(kind="JPEG2000"),
    ):
        response = put(client, league, content, headers={"Content-Type": "image/jpeg"})
        assert (response.status_code, response.json()["code"]) == (400, "bad_picture")


def test_the_type_that_was_sent_does_not_matter(client, league):
    for kind in ("text/html", "image/gif", ""):
        assert put(client, league, headers={"Content-Type": kind}).status_code == 200


@pytest.mark.parametrize("kind", ["JPEG", "PNG", "WEBP"])
def test_cut_off_or_damaged(kind):
    noise = random.Random(1)
    whole = encode(Image.frombytes("RGB", (100, 100), noise.randbytes(30_000)), kind)
    made(whole)
    for part in (0.01, 0.1, 0.5, 0.9):
        assert refused(whole[: int(len(whole) * part)]) == (400, "bad_picture")
    for _ in range(200):  # either is fine, but nothing else
        damaged = bytearray(whole)
        for _ in range(5):
            damaged[noise.randrange(len(damaged))] = noise.randrange(256)
        try:
            pictures.make_picture(bytes(damaged))
        except pictures.ApiError as error:
            assert error.status in (400, 413)


def test_a_jpeg_with_thousands_of_scans():
    data = plain(kind="JPEG", progressive=True)
    made(data)
    last = data.rindex(b"\xff\xda")
    assert refused(data[:-2] + data[last:-2] * 1000 + data[-2:]) == (400, "bad_picture")


def test_our_own_mistakes_are_not_hidden(monkeypatch):
    def full(*_):
        raise MemoryError

    monkeypatch.setattr(pictures, "_make", full)
    with pytest.raises(MemoryError):
        pictures.make_picture(plain())


# What is made of it


@pytest.mark.parametrize("kind", ["JPEG", "PNG", "WEBP"])
def test_nothing_hidden_is_kept(client, league, kind):
    photo = corners()
    exif = Image.Exif()
    exif[0x010F] = "SecretCamera"
    exif[0x8825] = {1: "N", 2: (32.0, 5.0, 7.0), 3: "E", 4: (34.0, 46.0, 9.0)}  # the place
    options = {"exif": exif, "icc_profile": b"SecretProfile" * 20, "xmp": b"<x>SecretPlace</x>"}
    if kind == "PNG":
        del options["xmp"]
    if kind == "JPEG":
        options["comment"] = b"SecretComment"
    data = encode(photo, kind, **options)
    assert dict(Image.open(BytesIO(data)).getexif().get_ifd(0x8825))[1] == "N"
    assert b"Secret" in data

    saved = client.get(put(client, league, data).json()["picture_url"]).content
    assert b"Secret" not in saved
    assert not any(name in saved for name in (b"EXIF", b"Exif", b"XMP", b"ICCP", b"VP8X"))
    image = Image.open(BytesIO(saved))
    assert dict(image.getexif()) == {}
    assert not {"exif", "xmp", "icc_profile"} & set(image.info)
    assert looks(image, *FOUR) == [RED, GREEN, BLUE, WHITE]


@pytest.mark.parametrize("kind", ["JPEG", "PNG", "WEBP"])
@pytest.mark.parametrize("value", range(10))
def test_turned_photos(kind, value):
    """Stored turned or mirrored, with a note how to show it. It must look as it was."""
    turns = {
        2: Image.Transpose.FLIP_LEFT_RIGHT,
        3: Image.Transpose.ROTATE_180,
        4: Image.Transpose.FLIP_TOP_BOTTOM,
        5: Image.Transpose.TRANSPOSE,
        6: Image.Transpose.ROTATE_90,
        7: Image.Transpose.TRANSVERSE,
        8: Image.Transpose.ROTATE_270,
    }
    photo = corners((600, 400))
    if value in turns:
        photo = photo.transpose(turns[value])
    exif = Image.Exif()
    exif[0x0112] = value
    assert looks(made(encode(photo, kind, exif=exif)), *FOUR) == [RED, GREEN, BLUE, WHITE]


@pytest.mark.filterwarnings("ignore::PIL.Image.DecompressionBombWarning")  # as in the app
@pytest.mark.parametrize("kind", ["JPEG", "PNG", "WEBP"])
@pytest.mark.parametrize(
    ("size", "side"),
    [
        ((4000, 3000), 640),
        ((1300, 700), 640),
        ((640, 640), 640),
        ((641, 639), 639),  # a smaller one is not blown up
        ((300, 2000), 300),
        ((2, 3), 2),
        ((1, 1), 1),
    ],
)
def test_the_size(kind, size, side):
    saved = Image.open(BytesIO(pictures.make_picture(plain(size=size, kind=kind))))
    assert saved.size == (side, side)


def test_the_middle_square():
    for size, box in (((600, 200), (200, 0, 400, 200)), ((200, 600), (0, 200, 200, 400))):
        image = Image.new("RGB", size, RED)
        image.paste(BLUE, box)
        for kind in ("PNG", "JPEG"):
            edges = ((0.1, 0.1), (3.9, 0.1), (0.1, 3.9), (3.9, 3.9), (2, 2))
            picture = made(encode(image, kind))
            quarter = picture.width / 4
            pixels = [picture.getpixel((int(x * quarter), int(y * quarter))) for x, y in edges]
            assert all(blue > 200 and red < 60 for red, _, blue in pixels)


@pytest.mark.parametrize("size", [(1, 1), (1, 3000), (3000, 1), (257, 255), (1023, 1025)])
def test_unusual_sizes(size):
    assert looks(made(plain(size=size)), (2, 2)) == [RED]


@pytest.mark.parametrize("kind", ["PNG", "WEBP"])
def test_see_through_becomes_white(kind):
    image = Image.new("RGBA", (300, 300), (0, 0, 0, 0))
    image.paste((*BLUE, 255), (150, 0, 300, 300))
    result = made(encode(image, kind))
    assert result.mode == "RGB"
    assert looks(result, *FOUR) == [WHITE, BLUE, WHITE, BLUE]


def test_other_kinds_of_colours():
    see_through = Image.new("P", (40, 40), 0)
    see_through.putpalette([*BLUE, *RED])
    assert looks(made(encode(see_through, transparency=0)), (2, 2)) == [WHITE]
    assert looks(made(encode(see_through)), (2, 2)) == [BLUE]
    assert looks(made(encode(Image.new("RGB", (40, 40), RED), transparency=RED)), (2, 2)) == [WHITE]
    assert looks(made(encode(Image.new("1", (40, 40), 1))), (2, 2)) == [WHITE]
    assert looks(made(encode(Image.new("LA", (40, 40), (0, 0)))), (2, 2)) == [WHITE]
    ink = Image.new("RGB", (40, 40), RED).convert("CMYK")
    assert looks(made(encode(ink, "JPEG")), (2, 2)) == [RED]
    assert looks(made(encode(Image.new("L", (40, 40), 255), "JPEG")), (2, 2)) == [WHITE]
    for value in (0, 100, 200):  # 16 bits
        red, *_ = made(encode(Image.new("I;16", (40, 40), value * 256))).getpixel((20, 20))
        assert abs(red - value) <= 3


@pytest.mark.parametrize("kind", ["PNG", "WEBP"])
def test_the_first_frame(kind):
    frames = [Image.new("RGB", (40, 40), color) for color in (GREEN, RED, BLUE)]
    data = encode(frames[0], kind, save_all=True, append_images=frames[1:], duration=100)
    assert Image.open(BytesIO(data)).n_frames == 3
    result = made(data)
    assert getattr(result, "n_frames", 1) == 1
    assert looks(result, (2, 2)) == [GREEN]


def test_a_photo_with_a_second_picture_inside():
    """As many phones save them."""
    data = encode(corners(), "MPO", save_all=True, append_images=[Image.new("RGB", (400, 400))])
    assert looks(made(data), *FOUR) == [RED, GREEN, BLUE, WHITE]


def test_versions_are_random(client, league, monkeypatch):
    monkeypatch.setattr(leagues.secrets, "token_hex", lambda size: "ab" * size)
    assert put(client, league).json()["picture_url"].endswith("?v=" + "ab" * 8)
