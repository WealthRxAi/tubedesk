#!/usr/bin/env python3
"""App Store signing for the GitHub build, through the App Store Connect API.

    signing.py setup    create a distribution certificate and an App Store profile, install them
    signing.py cleanup  delete the keychain made by setup

The team has no registered iPhones, so Xcode's automatic signing cannot archive (it wants a
development profile). Instead each run makes its own "Apple Distribution" certificate and an
App Store profile named "TubeDesk CI <run>", and removes the ones earlier runs left behind, so
at most one CI certificate exists at a time. Certificates from other tools (Expo/EAS) are never
touched: only certificates referenced by a "TubeDesk CI" profile are deleted.

Environment: ASC_KEY_ID, ASC_ISSUER_ID, TEAM_ID, RUNNER_TEMP (AuthKey.p8 inside), GITHUB_ENV,
GITHUB_RUN_NUMBER, BUNDLE_ID. No secret is ever printed.
"""
import base64
import json
import os
import plistlib
import pathlib
import subprocess
import sys
import time
import urllib.error
import urllib.request

import jwt  # PyJWT, installed by the workflow

API = "https://api.appstoreconnect.apple.com/v1"
TMP = pathlib.Path(os.environ.get("RUNNER_TEMP", "/tmp"))
KEYCHAIN = TMP / "tubedesk-signing.keychain-db"
KEYCHAIN_PW = base64.urlsafe_b64encode(os.urandom(18)).decode()
PREFIX = "TubeDesk CI"


def token():
    key = (TMP / "AuthKey.p8").read_text()
    now = int(time.time())
    return jwt.encode(
        {"iss": os.environ["ASC_ISSUER_ID"], "iat": now, "exp": now + 900, "aud": "appstoreconnect-v1"},
        key,
        algorithm="ES256",
        headers={"kid": os.environ["ASC_KEY_ID"], "typ": "JWT"},
    )


def api(method, path, body=None):
    url = path if path.startswith("http") else API + path
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method, headers={
        "Authorization": "Bearer " + token(),
        "Content-Type": "application/json",
    })
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            raw = r.read()
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        detail = e.read().decode(errors="replace")
        try:
            errs = json.loads(detail).get("errors", [])
            detail = "; ".join(f"{x.get('title')}: {x.get('detail')}" for x in errs) or detail
        except ValueError:
            pass
        raise SystemExit(f"App Store Connect API {method} {path.split('?')[0]} failed ({e.code}): {detail}")


def run(*cmd, **kw):
    return subprocess.run(cmd, check=True, **kw)


def env_out(**values):
    with open(os.environ["GITHUB_ENV"], "a") as f:
        for k, v in values.items():
            f.write(f"{k}={v}\n")


def remove_old_ci_assets():
    """Delete earlier 'TubeDesk CI' profiles and the certificates they were made with."""
    profiles = api("GET", "/profiles?limit=200&fields[profiles]=name,certificates&include=certificates")
    old_certs = set()
    for p in profiles.get("data", []):
        if p["attributes"].get("name", "").startswith(PREFIX):
            for c in p.get("relationships", {}).get("certificates", {}).get("data", []) or []:
                old_certs.add(c["id"])
            api("DELETE", f"/profiles/{p['id']}")
            print(f"Removed old CI profile {p['attributes']['name']}")
    for cid in old_certs:
        try:
            api("DELETE", f"/certificates/{cid}")
            print("Removed old CI certificate")
        except SystemExit as e:
            print(f"Could not remove an old CI certificate (already gone?): {e}")


def setup():
    bundle_id = os.environ["BUNDLE_ID"]
    run_no = os.environ.get("GITHUB_RUN_NUMBER", "0")

    remove_old_ci_assets()

    # 1. Private key and certificate request, made here; the key never leaves this runner.
    key = TMP / "dist.key"
    csr = TMP / "dist.csr"
    run("openssl", "genrsa", "-out", str(key), "2048", stderr=subprocess.DEVNULL)
    run("openssl", "req", "-new", "-key", str(key), "-out", str(csr), "-subj", f"/CN={PREFIX} {run_no}/O=LLCreativity LLC/C=US")
    cert = api("POST", "/certificates", {"data": {"type": "certificates", "attributes": {
        "certificateType": "DISTRIBUTION", "csrContent": csr.read_text()}}})["data"]
    cert_id = cert["id"]
    der = TMP / "dist.cer"
    der.write_bytes(base64.b64decode(cert["attributes"]["certificateContent"]))
    print(f"Created distribution certificate (expires {cert['attributes'].get('expirationDate', '?')[:10]})")

    # 2. Keychain with the certificate and key, usable by codesign without prompts.
    pem = TMP / "dist.pem"
    run("openssl", "x509", "-inform", "DER", "-in", str(der), "-out", str(pem))
    p12 = TMP / "dist.p12"
    p12_pw = base64.urlsafe_b64encode(os.urandom(12)).decode()
    base = ["openssl", "pkcs12", "-export", "-inkey", str(key), "-in", str(pem), "-out", str(p12), "-passout", f"pass:{p12_pw}"]
    try:
        run(*base, "-legacy", stderr=subprocess.DEVNULL)
    except subprocess.CalledProcessError:
        run(*base)
    run("security", "create-keychain", "-p", KEYCHAIN_PW, str(KEYCHAIN))
    run("security", "set-keychain-settings", "-lut", "21600", str(KEYCHAIN))
    run("security", "unlock-keychain", "-p", KEYCHAIN_PW, str(KEYCHAIN))
    run("security", "import", str(p12), "-k", str(KEYCHAIN), "-P", p12_pw, "-T", "/usr/bin/codesign", "-T", "/usr/bin/security")
    run("security", "set-key-partition-list", "-S", "apple-tool:,apple:", "-s", "-k", KEYCHAIN_PW, str(KEYCHAIN), stdout=subprocess.DEVNULL)
    existing = subprocess.run(["security", "list-keychains", "-d", "user"], capture_output=True, text=True).stdout.split()
    run("security", "list-keychains", "-d", "user", "-s", str(KEYCHAIN), *[k.strip('"') for k in existing])
    for f in (key, p12):
        f.unlink()

    # 3. App Store profile for the app, with that certificate.
    found = api("GET", f"/bundleIds?filter[identifier]={bundle_id}&limit=50")["data"]
    match = [b for b in found if b["attributes"]["identifier"] == bundle_id]
    if not match:
        raise SystemExit(f"Bundle id {bundle_id} is not registered in the developer account.")
    name = f"{PREFIX} {run_no}"
    prof = api("POST", "/profiles", {"data": {"type": "profiles",
        "attributes": {"name": name, "profileType": "IOS_APP_STORE"},
        "relationships": {
            "bundleId": {"data": {"type": "bundleIds", "id": match[0]["id"]}},
            "certificates": {"data": [{"type": "certificates", "id": cert_id}]},
        }}})["data"]
    content = base64.b64decode(prof["attributes"]["profileContent"])
    uuid = prof["attributes"]["uuid"]
    for d in (pathlib.Path.home() / "Library/MobileDevice/Provisioning Profiles",
              pathlib.Path.home() / "Library/Developer/Xcode/UserData/Provisioning Profiles"):
        d.mkdir(parents=True, exist_ok=True)
        (d / f"{uuid}.mobileprovision").write_bytes(content)
    print(f"Created App Store profile '{name}'")

    # 4. Export options for the signed upload.
    with open(TMP / "ExportOptions.plist", "wb") as f:
        plistlib.dump({
            "method": "app-store-connect",
            "destination": "upload",
            "signingStyle": "manual",
            "teamID": os.environ["TEAM_ID"],
            "signingCertificate": "Apple Distribution",
            "provisioningProfiles": {bundle_id: name},
            "uploadSymbols": True,
            "manageAppVersionAndBuildNumber": False,
        }, f)

    env_out(PROFILE_NAME=name, PROFILE_UUID=uuid)


def cleanup():
    if KEYCHAIN.exists():
        subprocess.run(["security", "delete-keychain", str(KEYCHAIN)], check=False)


if __name__ == "__main__":
    {"setup": setup, "cleanup": cleanup}[sys.argv[1]]()
