"""Work in a thread that never holds up the end of the program."""

import threading
from collections.abc import Callable
from concurrent.futures import Future, InvalidStateError
from contextlib import suppress


def start_thread[**Args, Result](
    name: str, work: Callable[Args, Result], *args: Args.args, **kwargs: Args.kwargs
) -> Future[Result]:
    """Unlike a ThreadPoolExecutor, whose threads Python waits for before it can exit: with ESPN
    not answering, that takes longer than the 10 seconds we get to stop.

    Cancelling the future wakes whoever waits for it. The thread goes on, and its result is lost.
    """
    future: Future[Result] = Future()

    def run() -> None:
        try:
            result = work(*args, **kwargs)
        except BaseException as error:
            with suppress(InvalidStateError):  # cancelled
                future.set_exception(error)
        else:
            with suppress(InvalidStateError):
                future.set_result(result)

    threading.Thread(target=run, name=name, daemon=True).start()
    return future
