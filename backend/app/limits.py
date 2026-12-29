"""Limits on guessing passwords and league codes, and on how much is worked on at once.

The rules are in docs/spiral.md, step 4.8. The counts are only in memory.
"""

import asyncio
import hashlib
import ipaddress
import math
import secrets
import threading
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field, replace
from datetime import datetime, timedelta
from typing import Annotated

from fastapi import Depends, Request
from fastapi.concurrency import run_in_threadpool

from app.clock import Clock
from app.errors import ApiError


@dataclass(frozen=True)
class Limit:
    what: str
    most: int
    window: timedelta


LOGIN = Limit("wrong password, by email and address", 10, timedelta(minutes=15))
LOGIN_ADDRESS = Limit("wrong password, by address", 50, timedelta(minutes=15))
LOGIN_EMAIL = Limit("wrong password, by email", 50, timedelta(hours=1))
CURRENT_PASSWORD = Limit("wrong current password, by user", 10, timedelta(minutes=15))
REGISTRATION = Limit("registration, by address", 30, timedelta(hours=1))
LEAGUE_CODE = Limit("unknown league code, by user", 20, timedelta(hours=1))


@dataclass(eq=False, slots=True)
class Attempt:
    """It takes its place before we know how it ends, so tries at the same moment count too."""

    at: datetime
    counts: bool = False  # set it for a wrong try. Otherwise its place is given back
    clears: set[Limit] = field(default_factory=set)  # forget the earlier tries for these


type Tries = dict[bytes, list[Attempt]]  # the oldest first


def _too_many(wait: timedelta) -> ApiError:
    seconds = max(1, math.ceil(wait.total_seconds()))
    minutes = math.ceil(seconds / 60)
    message = f"Too many attempts. Try again in {minutes} minute{'' if minutes == 1 else 's'}."
    return ApiError(429, "too_many_attempts", message, headers={"Retry-After": str(seconds)})


class Attempts:
    def __init__(
        self, clock: Clock, registrations: int = REGISTRATION.most, most_keys: int = 10_000
    ) -> None:
        self.registration = replace(REGISTRATION, most=registrations)
        self._clock = clock
        self._most_keys = most_keys  # for each limit
        self._tries: dict[Limit, Tries] = {}
        self._cleaned_at = clock.now()
        self._lock = threading.Lock()
        self._secret = secrets.token_bytes(32)

    @contextmanager
    def attempt(self, *who: tuple[Limit, str]) -> Iterator[Attempt]:
        """Refuses with a 429 when one of these limits is reached. A refused try isn't counted."""
        # Only a short code of an email or an address is kept.
        keys = [
            (limit, hashlib.blake2b(name.encode(), key=self._secret, digest_size=16).digest())
            for limit, name in who
        ]
        attempt = self._reserve(keys)
        try:
            yield attempt
        finally:
            self._finish(attempt, keys)

    def _reserve(self, keys: list[tuple[Limit, bytes]]) -> Attempt:
        with self._lock:
            now = self._clock.now()
            if abs(now - self._cleaned_at) >= timedelta(minutes=1):
                self._cleaned_at = now
                for limit in self._tries:
                    self._forget_old(limit, now)
            waits = []
            for limit, key in keys:
                tries = self._tries.setdefault(limit, {}).get(key, [])
                tries[:] = [tried for tried in tries if tried.at > now - limit.window]
                if len(tries) >= limit.most:
                    waits.append(tries[0].at + limit.window - now)
            if waits:
                raise _too_many(max(waits))
            attempt = Attempt(now)
            for limit, key in keys:
                if key not in self._tries[limit]:
                    self._make_room(limit, now)
                self._tries[limit].setdefault(key, []).append(attempt)
            return attempt

    def _finish(self, attempt: Attempt, keys: list[tuple[Limit, bytes]]) -> None:
        with self._lock:
            for limit, key in keys:
                tries = self._tries[limit].get(key, [])
                if limit in attempt.clears:
                    tries.clear()
                elif not attempt.counts and attempt in tries:
                    tries.remove(attempt)
                if not tries:
                    self._tries[limit].pop(key, None)

    def _forget_old(self, limit: Limit, now: datetime) -> None:
        self._tries[limit] = {
            key: tries
            for key, tries in self._tries[limit].items()
            if tries and tries[-1].at > now - limit.window
        }

    def _make_room(self, limit: Limit, now: datetime) -> None:
        """Made-up names must not fill the memory, nor push out whoever is being limited."""
        if len(self._tries[limit]) < self._most_keys:
            return
        self._forget_old(limit, now)
        tries = self._tries[limit]
        if len(tries) < self._most_keys:
            return
        # The fewest tries go first, and then the oldest. Many at once, because sorting is slow.
        fewest = sorted(tries, key=lambda key: (len(tries[key]), tries[key][-1].at))
        for key in fewest[: self._most_keys // 10 + 1]:
            del tries[key]


def get_attempts(request: Request) -> Attempts:
    return request.app.state.attempts


AttemptsDep = Annotated[Attempts, Depends(get_attempts)]


def _parse(address: str) -> str | None:
    """One name for everybody behind the same connection."""
    try:
        ip = ipaddress.ip_address(address.strip())
    except ValueError:
        return None
    if isinstance(ip, ipaddress.IPv6Address):
        if ip.ipv4_mapped:
            return str(ip.ipv4_mapped)
        # A home gets at least a /64, and can use any address in it.
        return str(ipaddress.IPv6Address(int(ip) >> 64 << 64))
    return str(ip)


def visitor_address(request: Request) -> str:
    """Never log it."""
    if request.app.state.settings.trust_forwarded_for:
        # Caddy writes this header itself and drops what a visitor sent. The last one is the one
        # that was added closest to us.
        forwarded = ",".join(request.headers.getlist("x-forwarded-for")).split(",")[-1]
        if address := _parse(forwarded):
            return address
    host = request.client.host if request.client else ""
    return _parse(host) or host


VisitorAddress = Annotated[str, Depends(visitor_address)]


class WaitingLine:
    """First come, first served. Who waits uses no thread, and hears soon when it is too busy."""

    def __init__(self, at_once: int, waiting: int, seconds: float) -> None:
        self.at_once = at_once
        self.waiting = waiting
        self.seconds = seconds
        self._line: list[object] = []  # the first ones are being worked on

    async def run[Result](self, work: Callable[[], Result]) -> Result:
        """Do the work in a thread. Hold no database connection while you wait for it."""
        busy = ApiError(503, "backend_unavailable", "We're very busy. Try again in a moment.")
        if len(self._line) >= self.at_once + self.waiting:
            raise busy
        ticket = object()
        self._line.append(ticket)
        try:
            give_up_at = time.monotonic() + self.seconds
            while self._line.index(ticket) >= self.at_once:
                if time.monotonic() > give_up_at:
                    raise busy
                await asyncio.sleep(0.01)
            return await run_in_threadpool(work)
        finally:
            self._line.remove(ticket)
