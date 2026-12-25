"""Resolve history commands against owner-scoped immutable receipts, outside the parser."""
from fastapi import HTTPException
from pydantic import Field

from .engine_models import Params
from .store import MAX_VERSIONS


class Undo(Params):
    """Preview the previous saved state. Approval appends a new revision."""


class Redo(Params):
    """Preview the most recently undone state before a new edit branches history."""


class Restore(Params):
    """Preview a specific older revision. Approval starts a new history branch."""
    version: int = Field(ge=1, le=MAX_VERSIONS)


MODELS = {'pdf.undo': Undo, 'pdf.redo': Redo, 'pdf.restore_version': Restore}


def targets(rows):
    past, future = [], []
    for row in rows:
        if row['operation'] == 'pdf.undo':
            future.append(past.pop())
        elif row['operation'] == 'pdf.redo':
            past.append(future.pop())
        else:
            past.append(row['version'])
            future.clear()
    return {'pdf.undo': past[-2] if len(past) > 1 else None, 'pdf.redo': future[-1] if future else None}


def catalog(rows):
    if len(rows) < 2:
        return []
    available = targets(rows)
    return [dict(name=name, description=model.__doc__, mutating=True, input_schema=model.model_json_schema(),
                 output_schema={'type': 'string', 'format': 'binary', 'contentMediaType': 'application/pdf'})
            for name, model in MODELS.items() if name == 'pdf.restore_version' or available[name]]


def resolve(rows, expected, name, params):
    if expected > len(rows):
        raise HTTPException(409, 'version_conflict')
    try:
        args = MODELS[name].model_validate(params)
    except (KeyError, ValueError) as exc:
        raise HTTPException(422, 'invalid_history_command') from exc
    target = args.version if isinstance(args, Restore) else targets(rows[:expected])[name]
    if not target or target >= expected:
        raise HTTPException(422, 'history_unavailable')
    return target
