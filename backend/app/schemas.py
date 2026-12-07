from functools import partial
from typing import Annotated, Literal
from uuid import UUID

from pydantic import (
    UUID4,
    AfterValidator,
    BaseModel,
    ConfigDict,
    Field,
    StrictStr,
    ValidationError,
    field_validator,
)
from pydantic_core import InitErrorDetails, PydanticCustomError


class HealthResponse(BaseModel):
    status: Literal["ok", "unavailable"]


class VersionResponse(BaseModel):
    sha: str


def poll_text(value: str, maximum: int) -> str:
    if any(character in "\n\r\v\f\u001c\u001d\u001e\u0085\u2028\u2029" for character in value):
        raise PydanticCustomError("single_line", "Use one line")
    value = value.strip()
    if not value:
        raise PydanticCustomError("required", "Enter text")
    if len(value) > maximum:
        raise PydanticCustomError("too_long", "Use fewer characters")
    if "\0" in value or any("\ud800" <= character <= "\udfff" for character in value):
        raise PydanticCustomError("invalid_text", "Enter plain text")
    return value


QuestionText = Annotated[StrictStr, AfterValidator(partial(poll_text, maximum=200))]
OptionText = Annotated[StrictStr, AfterValidator(partial(poll_text, maximum=80))]


class PollBallot(BaseModel):
    model_config = ConfigDict(extra="forbid")

    question: QuestionText
    options: Annotated[list[OptionText], Field(min_length=2, max_length=5)]

    @field_validator("options")
    @classmethod
    def distinct_options(cls, options: list[str]) -> list[str]:
        seen: set[str] = set()
        duplicates: list[InitErrorDetails] = []
        for index, option in enumerate(options):
            key = option.casefold()
            if key in seen:
                duplicates.append({
                    "type": PydanticCustomError("duplicate", "Enter a different option"),
                    "loc": (index,),
                    "input": option,
                })
            seen.add(key)
        if duplicates:
            raise ValidationError.from_exception_data(cls.__name__, duplicates)
        return options


class PublishRequest(PollBallot):
    share_id: UUID4


class EditRequest(PollBallot):
    base_revision: Annotated[int, Field(strict=True, ge=1)] | None = None


class PublishResponse(BaseModel):
    share_url: str


class OptionSnapshot(BaseModel):
    id: UUID
    label: str
    count: int


class PollSnapshot(BaseModel):
    question: str
    revision: int
    options: list[OptionSnapshot]


class VoteRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    option_id: UUID


class VoteResponse(BaseModel):
    option_id: UUID


class PersonalPoll(BaseModel):
    option_id: UUID | None
    can_manage: bool
