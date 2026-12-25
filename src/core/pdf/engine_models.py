"""JSON inputs shared by the registry and the in-memory PDF worker."""
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, SecretStr, model_validator

from . import MAX_PAGES


PageNumber = Annotated[int, Field(ge=1, le=MAX_PAGES)]
Dimension = Annotated[float, Field(ge=3, le=14400)]
Coordinate = Annotated[float, Field(ge=-100000, le=100000)]
Color = Annotated[str, Field(pattern=r'^#[0-9a-fA-F]{6}$')]


def ordered(box: list[float]) -> list[float]:
    if box[0] >= box[2] or box[1] >= box[3]:
        raise ValueError('bbox needs positive width and height')
    return box


Box = Annotated[list[Coordinate], Field(min_length=4, max_length=4), AfterValidator(ordered)]


class Params(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True, allow_inf_nan=False, hide_input_in_errors=True)


class Size(Params):
    width: Dimension = 612
    height: Dimension = 792


class Create(Size):
    """Create blank pages from empty input only. Sizes are in points."""

    count: PageNumber = 1


class AddPage(Size):
    position: PageNumber | None = None


class Pages(Params):
    pages: list[PageNumber] = Field(min_length=1, max_length=MAX_PAGES)

    @model_validator(mode='after')
    def unique(self):
        if len(set(self.pages)) != len(self.pages):
            raise ValueError('duplicate page number')
        return self


class Rotate(Pages):
    """Rotate selected 1-based pages clockwise relative to their current orientation."""

    degrees: int = Field(ge=-270, le=270, multiple_of=90)


class Crop(Pages):
    """Restrict visible area. Hidden content remains recoverable."""

    bbox: Box


class Resize(Pages, Size):
    width: Dimension
    height: Dimension


class Region(Params):
    page: PageNumber
    bbox: Box


class Redact(Params):
    """Permanently black out regions and rasterize all pages. Removes searchable text and interactive data."""

    regions: list[Region] = Field(min_length=1, max_length=500)


class Sanitize(Params):
    """Rebuild all pages as images. Removes interactive data and text layers. Visible information remains."""


class Highlight(Region):
    color: Color = '#FFFF00'
    opacity: float = Field(default=0.5, gt=0, le=1)
    contents: str = Field(default='', max_length=4096)


class Annotation(Highlight):
    kind: Literal['highlight', 'underline', 'strikethrough', 'rectangle', 'circle', 'line', 'arrow', 'note', 'ink']
    thickness: float = Field(default=1.5, ge=0.1, le=50)
    points: list[Annotated[list[Coordinate], Field(min_length=2, max_length=2)]] | None = Field(
        default=None, min_length=2, max_length=4096
    )

    @model_validator(mode='after')
    def check_points(self):
        if (self.kind == 'ink') != (self.points is not None):
            raise ValueError('points required only for ink')
        x, y, r, t = self.bbox
        if any(not (x <= a <= r and y <= b <= t) for a, b in self.points or []):
            raise ValueError('ink outside bbox')
        return self


class DeleteAnnotation(Params):
    page: PageNumber
    index: int = Field(ge=0, le=1999, description='Zero-based index in the current page annotation array')


class UpdateAnnotation(Annotation, DeleteAnnotation):
    pass


FieldName = Annotated[str, Field(min_length=1, max_length=512)]
FieldValue = Annotated[str, Field(max_length=8192)] | bool


class Fill(Params):
    fields: dict[FieldName, FieldValue] = Field(min_length=1, max_length=500)


class Password(Params):
    password: SecretStr = Field(min_length=1, max_length=127)

    @model_validator(mode='after')
    def valid_password(self):
        raw = self.password.get_secret_value()
        if '\x00' in raw or len(raw.encode()) > 127:
            raise ValueError('invalid password length or character')
        return self


class Merge(Params):
    """Append authorized PDFs supplied as standard base64 strings in order."""

    documents: list[Annotated[str, Field(min_length=8, max_length=4_000_000)]] = Field(min_length=1, max_length=16)

    @model_validator(mode='after')
    def bounded(self):
        if sum(map(len, self.documents)) > 4_000_000:
            raise ValueError('merge input too large')
        return self
