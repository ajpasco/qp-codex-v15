import argparse
import os
from pathlib import Path
from shutil import copy2, copytree, ignore_patterns, rmtree

from app.revision import REVISION_FILENAME, is_release_sha

BACKEND = Path(__file__).resolve().parent


def main() -> None:
    parser = argparse.ArgumentParser(description="Stage a stamped Quick Poll backend release.")
    parser.add_argument("destination", type=Path, help="new directory for the release artifact")
    destination = parser.parse_args().destination.resolve()
    revision = os.environ.get("RELEASE_SHA", "")
    if not is_release_sha(revision):
        raise SystemExit("Invalid or missing setting: RELEASE_SHA")

    source_directories = (BACKEND / "app", BACKEND / "migrations")
    if any(destination.is_relative_to(source) for source in source_directories):
        parser.error("the destination must be outside the app and migrations directories")

    destination.mkdir()
    try:
        exclude = ignore_patterns("__pycache__", ".env", ".env.*", REVISION_FILENAME)
        for source in source_directories:
            copytree(source, destination / source.name, ignore=exclude)
        for filename in (".python-version", "alembic.ini", "pyproject.toml", "uv.lock"):
            copy2(BACKEND / filename, destination / filename)
        (destination / "app" / REVISION_FILENAME).write_text(revision + "\n", encoding="ascii")
    except OSError:
        rmtree(destination, ignore_errors=True)
        raise


if __name__ == "__main__":
    main()
