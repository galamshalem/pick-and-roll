"""A new password for somebody who forgot theirs. It works while the app runs.

python -m app.set_password            # asks for the email address
"""

import argparse
import secrets
import sys
from collections.abc import Sequence
from pathlib import Path

from pydantic import TypeAdapter, ValidationError
from sqlalchemy import delete, select
from sqlalchemy.exc import SQLAlchemyError

from app.auth import hasher
from app.config import load_settings
from app.database import DatabaseInUse, make_engine, make_session_factory, use_database
from app.models import LoginSession, User
from app.schemas import Email

# Two letters are one syllable. Without l, which looks like 1, and letters that sound like others.
CONSONANTS = "bdfgkmnprstz"
VOWELS = "aeiou"


def new_password() -> str:
    """Like "kofa-mitu-rapo-dube-sagi": 59 bits, which nobody can guess."""

    def syllable() -> str:
        return secrets.choice(CONSONANTS) + secrets.choice(VOWELS)

    return "-".join(syllable() + syllable() for _ in range(5))


def set_password(database: Path, email: str, password: str) -> bool:
    """False if nobody has that address. Ends all logins of that person."""
    try:
        email = TypeAdapter(Email).validate_python(email)  # lower case, without spaces
    except ValidationError:
        return False
    password_hash = hasher.hash(password)
    engine = make_engine(database)
    try:
        with make_session_factory(engine)() as db:
            db.connection().exec_driver_sql("BEGIN IMMEDIATE")
            user = db.scalar(select(User).where(User.email == email))
            if user is None:
                return False
            user.password_hash = password_hash
            db.execute(delete(LoginSession).where(LoginSession.user_id == user.id))
            db.commit()
            return True
    finally:
        engine.dispose()


def main(arguments: Sequence[str] = ()) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m app.set_password", description="Give somebody a new password."
    )
    parser.add_argument("email", nargs="?", help="asks for it if you leave it out")
    options = parser.parse_args(arguments)
    database = load_settings().database_path
    if not database.is_file():
        print(f"There is no database at {database}.", file=sys.stderr)
        return 1
    email = options.email
    if email is None:
        print("Email address: ", end="", file=sys.stderr, flush=True)
        email = sys.stdin.readline()
    password = new_password()
    try:
        with use_database(database):
            found = set_password(database, email, password)
    except (DatabaseInUse, OSError) as error:
        print(f"Nothing was changed. {error}", file=sys.stderr)
        return 1
    except SQLAlchemyError as error:
        reason = getattr(error, "orig", None) or type(error).__name__  # without the address
        print(f"Nothing was changed. The database said: {reason}", file=sys.stderr)
        return 1
    if not found:
        print("No account has that email address. Nothing was changed.", file=sys.stderr)
        return 1
    print(f"The new password, shown only this once: {password}")
    print("All logins of this person have ended. They can choose their own on the Account page.")
    print('If the app tells them "Too many attempts", they have to wait as long as it says.')
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
