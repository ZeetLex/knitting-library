"""Run the Chromium OIDC scenario against an isolated HTTPS app and Keycloak."""

import ipaddress
import json
import os
from datetime import UTC, datetime, timedelta
from pathlib import Path
import socket
import ssl
import subprocess
import sys
import tempfile
import time
from urllib.error import URLError
from urllib.request import urlopen
from uuid import uuid4

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa

APP_DIR = Path(__file__).resolve().parents[2]
KEYCLOAK = "quay.io/keycloak/keycloak:26.6.4@sha256:0aae0de7fca85525f727d3354df17896092de8bb26ae4c12d89c77e5df8cbce4"
CLIENT_SECRET = "temporary-browser-fixture-secret"
IDP_PASSWORD = "provider-fixture-password"


def free_port():
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        return listener.getsockname()[1]


def write_tls(directory):
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    name = x509.Name([x509.NameAttribute(x509.NameOID.COMMON_NAME, "OIDC localhost test")])
    now = datetime.now(UTC)
    cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name)
            .public_key(key.public_key()).serial_number(x509.random_serial_number())
            .not_valid_before(now - timedelta(minutes=5)).not_valid_after(now + timedelta(days=1))
            .add_extension(x509.SubjectAlternativeName([
                x509.DNSName("localhost"), x509.IPAddress(ipaddress.ip_address("127.0.0.1")),
            ]), critical=False)
            .sign(key, hashes.SHA256()))
    (directory / "tls.crt").write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    private_key = directory / "tls.key"
    private_key.write_bytes(key.private_bytes(serialization.Encoding.PEM,
                                             serialization.PrivateFormat.PKCS8,
                                             serialization.NoEncryption()))
    # The unprivileged test container reads this disposable key.
    private_key.chmod(0o644)


def write_realm(directory, app_url):
    (directory / "knitting-ci-realm.json").write_text(json.dumps({
        "realm": "knitting-ci",
        "enabled": True,
        "clients": [{
            "clientId": "knitting-browser",
            "protocol": "openid-connect",
            "enabled": True,
            "publicClient": False,
            "clientAuthenticatorType": "client-secret",
            "secret": CLIENT_SECRET,
            "standardFlowEnabled": True,
            "directAccessGrantsEnabled": False,
            "redirectUris": [app_url + "/api/auth/oidc/callback"],
            "attributes": {"pkce.code.challenge.method": "S256"},
        }],
        "users": [{
            "username": username,
            "enabled": True,
            "firstName": "Library",
            "lastName": "User",
            "email": f"{username}@example.test",
            "emailVerified": True,
            "credentials": [{"type": "password", "value": IDP_PASSWORD, "temporary": False}],
        } for username in ("library-admin", "new-knitter")],
    }), encoding="utf-8")


def wait_for(url, tls, timeout, docker_name=None):
    deadline = time.monotonic() + timeout
    while True:
        try:
            with urlopen(url, context=tls, timeout=2) as response:
                return json.load(response)
        except (URLError, TimeoutError):
            if docker_name:
                state = subprocess.check_output(
                    ["docker", "inspect", "-f", "{{.State.Running}}", docker_name],
                    text=True, timeout=5,
                ).strip()
                if state != "true":
                    raise RuntimeError(f"Test provider stopped before serving {url}") from None
            if time.monotonic() >= deadline:
                raise RuntimeError(f"Service did not become ready: {url}") from None
            time.sleep(1)


def run(directory):
    app_port, idp_port = free_port(), free_port()
    while idp_port == app_port:
        idp_port = free_port()
    app_url = f"https://127.0.0.1:{app_port}"
    idp_url = f"https://localhost:{idp_port}"
    issuer = idp_url + "/realms/knitting-ci"
    provider_files = directory / "provider"
    provider_files.mkdir(mode=0o755)
    write_tls(provider_files)
    write_realm(provider_files, app_url)
    certificate = provider_files / "tls.crt"
    tls = ssl.create_default_context(cafile=str(certificate))
    name = f"knitting-oidc-ci-{uuid4().hex[:10]}"
    container_dir = "/opt/keycloak/data/import"
    try:
        subprocess.run([
            "docker", "run", "-d", "--name", name,
            "-p", f"127.0.0.1:{idp_port}:8443",
            "--mount", f"type=bind,source={provider_files},target={container_dir},readonly",
            KEYCLOAK, "start-dev", "--import-realm", "--http-enabled=false",
            f"--hostname={idp_url}", f"--https-certificate-file={container_dir}/tls.crt",
            f"--https-certificate-key-file={container_dir}/tls.key",
        ], check=True, timeout=240, stdout=subprocess.DEVNULL)
        discovery = wait_for(issuer + "/.well-known/openid-configuration", tls, 120, name)
        if discovery["issuer"] != issuer:
            raise RuntimeError("Test provider advertised a different issuer")
        env = {
            **os.environ,
            "KNITTING_DATA_DIR": str(directory / "data"),
            "KNITTING_LOG_DIR": str(directory / "logs"),
            "KNITTING_STATIC_DIR": str(APP_DIR / "frontend" / "dist"),
            **{f"KNITTING_OIDC_{field}": "" for field in (
                "ISSUER", "APP_URL", "CLIENT_ID", "CLIENT_SECRET", "TOKEN_AUTH_METHOD", "LABEL", "AUTO_CREATE",
            )},
            "SSL_CERT_FILE": str(certificate),
        }
        with subprocess.Popen([
            sys.executable, "-m", "uvicorn", "main:app", "--host", "127.0.0.1",
            "--port", str(app_port), "--ssl-keyfile", str(provider_files / "tls.key"),
            "--ssl-certfile", str(certificate),
        ], cwd=APP_DIR / "backend", env=env) as server:
            try:
                wait_for(app_url + "/api/setup/status", tls, 30)
                subprocess.run(
                    ["node", "scripts/test-oidc-browser.cjs"],
                    cwd=APP_DIR / "frontend", check=True, timeout=90,
                    env={**env, "OIDC_TEST_APP_URL": app_url, "OIDC_TEST_ISSUER": issuer,
                         "OIDC_TEST_CLIENT_SECRET": CLIENT_SECRET,
                         "OIDC_TEST_IDP_PASSWORD": IDP_PASSWORD, "OIDC_TEST_PYTHON": sys.executable},
                )
            finally:
                server.terminate()
                try:
                    server.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    server.kill()
    except Exception:
        subprocess.run(["docker", "logs", "--tail", "40", name], check=False, timeout=10)
        raise
    finally:
        subprocess.run(["docker", "rm", "-f", name], check=False, timeout=15, stdout=subprocess.DEVNULL)


if __name__ == "__main__":
    if not (APP_DIR / "frontend/dist/index.html").is_file():
        sys.exit("Build the frontend with npm run build before running the OIDC browser test.")
    with tempfile.TemporaryDirectory(prefix="knitting-oidc-ci-") as temporary:
        run(Path(temporary))
