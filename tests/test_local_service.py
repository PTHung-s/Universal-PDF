"""Exercise the real lifespan, owner dependency and on-disk workspace."""
from secrets import token_hex

import pytest
from fastapi.testclient import TestClient

from main import app
from test_pdf_workspace import ROOT, upload


@pytest.fixture
def storage(tmp_path, monkeypatch):
    path = tmp_path / 'workspace'
    monkeypatch.setenv('PDF_STORAGE_DIR', str(path))
    return path


@pytest.mark.parametrize('token', [None, '', 'x' * 31, ' ' * 32])
def test_invalid_configuration_fails_before_creating_storage(storage, monkeypatch, token):
    if token is None:
        monkeypatch.delenv('UNIVERSAL_PDF_TOKEN', raising=False)
    else:
        monkeypatch.setenv('UNIVERSAL_PDF_TOKEN', token)
    with pytest.raises(RuntimeError, match='UNIVERSAL_PDF_TOKEN'), TestClient(app):
        pytest.fail('The server accepted invalid configuration')
    assert not storage.exists()


def test_authentication_and_token_rotation(storage, monkeypatch):
    token = token_hex(16)
    monkeypatch.setenv('UNIVERSAL_PDF_TOKEN', token)
    with TestClient(app) as client:
        for headers in ({}, {'Authorization': 'Basic ' + token}, {'Authorization': 'Bearer ' + token_hex(16)}):
            response = client.get(ROOT, headers=headers)
            assert response.status_code == 401
            assert response.headers['www-authenticate'] == 'Bearer'
            assert token not in response.text
        client.headers['Authorization'] = 'Bearer ' + token
        assert client.get(ROOT).json() == []
        path, content = upload(client)
    assert (storage / 'workspace.sqlite3').is_file()
    new_token = token_hex(32)
    monkeypatch.setenv('UNIVERSAL_PDF_TOKEN', new_token)
    with TestClient(app) as client:
        assert client.get(path + '/file', headers={'Authorization': 'Bearer ' + token}).status_code == 401
        client.headers['Authorization'] = 'Bearer ' + new_token
        assert client.get(path + '/file').content == content
