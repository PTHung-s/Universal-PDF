"""One operator credential maps to the same workspace across token rotations."""
import os
from secrets import compare_digest

from fastapi import Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from db.models import OWNER_ID, User


def operator_token() -> str:
    token = os.environ.get('UNIVERSAL_PDF_TOKEN', '')
    if len(token) < 32 or not all('!' <= char <= '~' for char in token):
        raise RuntimeError('Set UNIVERSAL_PDF_TOKEN to at least 32 visible ASCII characters without spaces')
    return token


async def get_current_active_user(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(HTTPBearer(auto_error=False)),
) -> User:
    if (credentials is None or not credentials.credentials.isascii()
            or not compare_digest(credentials.credentials, request.app.state.token)):
        raise HTTPException(401, 'unauthorized', headers={'WWW-Authenticate': 'Bearer'})
    return User(id=OWNER_ID)
