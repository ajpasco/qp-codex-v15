import re

REVISION_FILENAME = "release-sha"


def is_release_sha(value: str) -> bool:
    return re.fullmatch(r"[a-f0-9]{40}", value) is not None and value != "0" * 40
