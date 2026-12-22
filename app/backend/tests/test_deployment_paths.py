"""Exercise deployment configuration in fresh processes to catch startup leaks."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import textwrap
import unittest

BACKEND_DIR = Path(__file__).resolve().parents[1]
PATH_VARIABLES = ("KNITTING_DATA_DIR", "KNITTING_LOG_DIR", "KNITTING_STATIC_DIR")


class DeploymentPathTests(unittest.TestCase):
    def run_backend(self, script, overrides=None):
        env = {key: value for key, value in os.environ.items() if key not in (*PATH_VARIABLES, "KNITTING_BASE_PATH")}
        env.update(overrides or {})
        return subprocess.run(
            [sys.executable, "-c", textwrap.dedent(script)],
            cwd=BACKEND_DIR, env=env, capture_output=True, text=True, timeout=60,
        )

    def assert_success(self, result):
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_public_base_path_preserves_internal_routes_and_prefixes_browser_urls(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            static_dir = root / "static"
            static_dir.mkdir()
            (static_dir / "index.html").write_text(
                '<meta name="knitting-base-path" content="" />'
                '<script src="./assets/index.js"></script>'
                '<link rel="manifest" href="./api/branding/manifest.webmanifest" />',
                encoding="utf-8",
            )
            for configured, expected in (("", ""), ("/knitting", "/knitting"), ("/apps/knitting/", "/apps/knitting")):
                with self.subTest(configured=configured):
                    result = self.run_backend("""
                        import os
                        from fastapi import Request
                        from fastapi.testclient import TestClient

                        from app.core import foundation
                        from app.core.base_path import normalize_base_path
                        from app.main import app

                        for value in ('knitting', '//other', '/knitting//', '/x/../y', '/x?y', '/%2f'):
                            try:
                                normalize_base_path(value)
                            except ValueError:
                                pass
                            else:
                                raise AssertionError(f'Accepted {value!r}')
                        assert normalize_base_path('/') == ''
                        prefix = os.environ['EXPECTED_BASE_PATH']
                        client = TestClient(app, base_url='http://library.example', client=('127.0.0.1', 50000))
                        foundation.init_db()
                        for path in ('/', '/index.html', '/fallback/nested/'):
                            reply = client.get(path, headers={'X-Forwarded-Prefix': '/ignored'})
                            assert f'<meta name="knitting-base-path" content="{prefix}" />' in reply.text, reply.text
                            assert f'src="{prefix}/assets/index.js"' in reply.text
                            assert f'href="{prefix}/api/branding/manifest.webmanifest"' in reply.text
                            assert "script-src 'self'" in reply.headers['content-security-policy']
                        assert client.get('/api/health').status_code == 200
                        assert client.get('/api/no-such-api').status_code == 404
                        branding = client.get('/api/branding').json()
                        assert branding['icon_url'] == prefix + '/brand-logo.png', branding
                        manifest = client.get('/api/branding/manifest.webmanifest').json()
                        assert manifest['scope'] == manifest['start_url'] == prefix + '/', manifest
                        assert all(icon['src'].startswith(prefix + '/api/branding/icon/') for icon in manifest['icons'])
                        request = Request({
                            'type': 'http', 'scheme': 'http', 'path': '/', 'root_path': '',
                            'headers': [(b'host', b'library.example'), (b'x-forwarded-proto', b'https')],
                            'client': ('127.0.0.1', 50000),
                        })
                        expected_mail_url = 'https://library.example' + prefix + '/' if prefix else 'http://library.example'
                        assert foundation._public_app_url(request) == expected_mail_url
                    """, {
                        "KNITTING_BASE_PATH": configured,
                        "EXPECTED_BASE_PATH": expected,
                        "KNITTING_DATA_DIR": str(root / "data"),
                        "KNITTING_LOG_DIR": str(root / "logs"),
                        "KNITTING_STATIC_DIR": str(static_dir),
                        "TRUSTED_PROXIES": "127.0.0.1",
                    })
                    self.assert_success(result)

    def test_asset_paths_require_a_child_of_the_expected_directory(self):
        from app.core.paths import resolve_direct_child, resolve_within

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            recipe = root / 'mønster-2'
            recipe.mkdir()
            self.assertEqual(resolve_direct_child(root, recipe.name), recipe)
            self.assertIsNone(resolve_direct_child(root, '.'))
            self.assertIsNone(resolve_direct_child(root, 'nested/pattern.png'))
            self.assertIsNone(resolve_direct_child(root, str(recipe)))
            self.assertIsNone(resolve_within(recipe, Path()))
            self.assertIsNone(resolve_within(recipe, root / 'other' / 'photo.jpg'))
            self.assertEqual(resolve_within(recipe, 'nested/photo.jpg'), recipe / 'nested' / 'photo.jpg')
            for name in ('', '..', 'pattern.', 'pattern ', 'a\\b', 'c:d', 'nul\0byte'):
                self.assertIsNone(resolve_direct_child(root, name), name)
            self.assertIsNone(resolve_within(recipe, '../mønster-2/photo.jpg'))
            try:
                (root / 'alias').symlink_to(recipe, target_is_directory=True)
                (recipe / 'escape').symlink_to(root, target_is_directory=True)
            except (OSError, NotImplementedError):
                self.skipTest('symlinks are unavailable')
            self.assertIsNone(resolve_direct_child(root, 'alias'))
            self.assertIsNone(resolve_direct_child(recipe, 'escape'))
            self.assertIsNone(resolve_within(recipe, 'escape/alias'))
            self.assertEqual(resolve_within(root, 'alias/photo.jpg'), recipe / 'photo.jpg')

    def test_defaults_and_blank_values_have_no_import_side_effects(self):
        script = """
            import json
            import sys
            from unittest.mock import patch
            with patch('pathlib.Path.mkdir', side_effect=AssertionError('unexpected mkdir')):
                from app.core import paths
            assert 'app.core.foundation' not in sys.modules
            print(json.dumps([str(paths.DATA_ROOT), str(paths.LOG_DIR), str(paths.STATIC_DIR)]))
        """
        expected = [str(Path('/data')), str(Path('/logs')), str(Path('/app/frontend/build'))]
        for overrides in ({}, {name: ' \t ' for name in PATH_VARIABLES}):
            with self.subTest(overrides=overrides):
                result = self.run_backend(script, overrides)
                self.assert_success(result)
                self.assertEqual(json.loads(result.stdout), expected)

    def test_relative_override_is_rejected_for_each_variable(self):
        for name in PATH_VARIABLES:
            with self.subTest(variable=name):
                result = self.run_backend('from app.core import paths', {name: 'relative/path'})
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(f'{name} must be an absolute path', result.stderr)

    def test_cli_uses_custom_database_without_initializing_server(self):
        with tempfile.TemporaryDirectory() as directory:
            result = self.run_backend("""
                import sys
                from pathlib import Path
                from unittest.mock import patch
                with patch('pathlib.Path.mkdir', side_effect=AssertionError('unexpected mkdir')):
                    from app import cli
                from app.core.paths import DATA_ROOT
                assert cli.DEFAULT_DB_PATH == DATA_ROOT / 'recipes.db'
                assert not DATA_ROOT.exists()
                assert 'app.core.foundation' not in sys.modules
                with patch.object(cli.getpass, 'getpass', return_value='recovery-password'), \
                     patch.object(cli, 'reset_password') as reset:
                    assert cli.main(['reset-password', 'admin']) == 0
                    reset.assert_called_once_with(cli.DEFAULT_DB_PATH, 'admin', 'recovery-password')
            """, {'KNITTING_DATA_DIR': str(Path(directory) / 'not-created')})
            self.assert_success(result)

    def test_startup_failure_reports_directory_and_preserves_cause(self):
        with tempfile.TemporaryDirectory() as directory:
            result = self.run_backend("""
                from pathlib import Path
                from unittest.mock import patch
                from app.core import paths
                with patch.object(Path, 'mkdir', side_effect=PermissionError('permission denied')):
                    try:
                        paths.ensure_data_directories()
                    except RuntimeError as exc:
                        assert str(paths.DATA_DIR) in str(exc)
                        assert isinstance(exc.__cause__, PermissionError)
                    else:
                        raise AssertionError('permission error was swallowed')
            """, {'KNITTING_DATA_DIR': directory})
            self.assert_success(result)

    def test_unavailable_log_directory_falls_back_to_stderr(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            blocked_logs = root / 'logs-is-a-file'
            blocked_logs.write_text('not a directory', encoding='utf-8')
            result = self.run_backend("""
                import logging
                from app.core import foundation
                assert len(foundation._auth_log.handlers) == 1
                assert type(foundation._auth_log.handlers[0]) is logging.StreamHandler
                foundation._auth_log.warning('fallback-auth-event')
            """, {
                'KNITTING_DATA_DIR': str(root / 'data'),
                'KNITTING_LOG_DIR': str(blocked_logs),
            })
            self.assert_success(result)
            self.assertIn('fallback-auth-event', result.stderr)

    def test_custom_paths_work_across_server_features(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            static_dir = root / 'frontend assets'
            static_dir.mkdir()
            (static_dir / 'index.html').write_text('<html>custom frontend</html>', encoding='utf-8')
            result = self.run_backend("""
                import io
                import logging
                import zipfile
                from PIL import Image
                from fastapi.testclient import TestClient
                from app.main import app
                from app.core import paths, foundation
                from app.cli import reset_password

                client = TestClient(app)
                assert client.get('/').text == '<html>custom frontend</html>'
                assert client.get('/api/health').status_code == 200
                response = client.post('/api/setup/admin', json={
                    'username': 'admin', 'password': 'initial-password-123',
                })
                assert response.status_code == 200, response.text
                token = response.json()['token']
                client.cookies.clear()
                client.headers['X-Session-Token'] = token

                image = io.BytesIO()
                Image.new('RGB', (80, 100), 'blue').save(image, format='PNG')
                image_bytes = image.getvalue()
                response = client.post('/api/recipes', data={'title': 'Test pattern'},
                    files=[('files', ('pattern.png', image_bytes, 'image/png'))])
                assert response.status_code == 200, response.text
                recipe_id = response.json()['id']
                recipe_dir = paths.DATA_DIR / recipe_id
                assert (recipe_dir / 'pattern.png').read_bytes() == image_bytes
                image_url = f'/api/recipes/{recipe_id}/images/pattern.png'
                assert client.get(image_url).content == image_bytes
                assert TestClient(app).get(image_url, params={'token': token}).content == image_bytes
                assert client.get(f'/api/recipes/{recipe_id}/thumbnail').status_code == 200
                for url in ('/api/recipes/%2E%2E/images/pattern.png', '/api/recipes/%2E%2E/thumbnail',
                            '/api/import/check-duplicate/%2E%2E'):
                    assert client.get(url).status_code == 404, url
                assert client.post('/api/import/confirm/%2E%2E', json={'title': 'x'}).status_code == 404

                log_output = io.StringIO()
                access_log = logging.getLogger('uvicorn.access')
                access_log.setLevel(logging.INFO)
                access_log.addHandler(logging.StreamHandler(log_output))
                access_log.info('%s %s %s HTTP/%s %d', 'local', 'GET', f'{image_url}?token={token}', '1.1', 200)
                assert f'{image_url}?[REDACTED]' in log_output.getvalue()
                assert token not in log_output.getvalue()

                image_jpeg = io.BytesIO()
                Image.new('RGB', (80, 100), 'blue').save(image_jpeg, format='JPEG')
                jpeg_bytes = image_jpeg.getvalue()
                review_dir = recipe_dir / 'review_assets' / 'session-1'
                review_dir.mkdir(parents=True)
                (review_dir / 'chart.jpg').write_bytes(jpeg_bytes)
                review_url = f'/api/recipes/{recipe_id}/review-assets/review_assets/session-1/chart.jpg'
                assert client.get(review_url).content == jpeg_bytes

                drops_dir = recipe_dir / 'drops_assets'
                drops_dir.mkdir()
                (drops_dir / 'image-001.png').write_bytes(image_bytes)
                assert client.get(f'/api/recipes/{recipe_id}/drops-assets/image-001.png').content == image_bytes

                response = client.post('/api/yarns', data={'name': 'Test wool'},
                    files={'image': ('wool.png', image_bytes, 'image/png')})
                assert response.status_code == 200, response.text
                yarn_id = response.json()['id']
                assert (paths.YARN_DIR / yarn_id / 'yarn.png').read_bytes() == image_bytes
                assert client.get(f'/api/yarns/{yarn_id}/image').content == image_bytes
                response = client.post(f'/api/yarns/{yarn_id}/colours', json={'name': 'Blue'})
                assert response.status_code == 200, response.text
                colour_image = f"/api/yarns/{yarn_id}/colours/{response.json()['id']}/image"
                response = client.post(colour_image, files={'file': ('blue.png', image_bytes, 'image/png')})
                assert response.status_code == 200, response.text
                assert client.get(colour_image).content == image_bytes

                response = client.post('/api/admin/branding/icon',
                    files={'icon': ('icon.png', image_bytes, 'image/png')})
                assert response.status_code == 200, response.text
                assert response.json()['has_custom_icon']
                assert client.get('/api/branding/icon/512.png').status_code == 200
                assert (paths.BRANDING_DIR / 'icon-512.png').is_file()

                response = client.get('/api/export')
                assert response.status_code == 200, response.text
                with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
                    assert 'recipes.db' in archive.namelist()
                    assert archive.read('branding/icon-512.png') == (paths.BRANDING_DIR / 'icon-512.png').read_bytes()
                    # ZIP entry separators remain platform-dependent in existing exports.
                    names = [name.replace(chr(92), '/') for name in archive.namelist()]
                    assert f'recipes/{recipe_id}/pattern.png' in names
                    assert f'yarns/{yarn_id}/yarn.png' in names

                member_credentials = {'username': 'member', 'password': 'member-password-123'}
                response = client.post('/api/admin/users', json=member_credentials)
                assert response.status_code == 200, response.text
                member = TestClient(app)
                assert member.get('/api/export').status_code == 401
                response = member.post('/api/auth/login', json=member_credentials)
                assert response.status_code == 200, response.text
                assert member.get('/api/export').status_code == 403
                assert member.get(review_url).content == jpeg_bytes

                foundation._auth_log.info('custom-path-test')
                (paths.LOG_DIR / 'uvicorn.log').write_text('custom-server-output\\n', encoding='utf-8')
                response = client.get('/api/admin/logs')
                assert response.status_code == 200, response.text
                assert any('custom-path-test' in line for line in response.json()['lines'])
                assert any('custom-server-output' in line for line in response.json()['lines'])
                reset_password(paths.DB_PATH, 'admin', 'recovered-password-123')
                assert client.get('/api/auth/me').status_code == 401
                response = client.post('/api/auth/login', json={
                    'username': 'admin', 'password': 'recovered-password-123',
                })
                assert response.status_code == 200, response.text
            """, {
                'KNITTING_DATA_DIR': str(root / 'custom data'),
                'KNITTING_LOG_DIR': str(root / 'custom logs'),
                'KNITTING_STATIC_DIR': str(static_dir),
            })
            self.assert_success(result)


if __name__ == '__main__':
    unittest.main()
