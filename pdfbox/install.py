"""Build locally with JDK 17. Only this explicit installation step downloads dependencies."""
import hashlib
import json
import os
import subprocess
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent
BUILD = ROOT / "build"
MAVEN = "https://repo.maven.apache.org/maven2/"
NOTO = "https://raw.githubusercontent.com/notofonts/noto-fonts/main/"
PINS = {
    MAVEN + "org/apache/pdfbox/pdfbox/3.0.8/pdfbox-3.0.8.jar": "97647cfbde61ebcfc06b4cf8c9b0ffcaaee073396eceb4a7f6836a9b9128903c",
    MAVEN + "org/apache/pdfbox/fontbox/3.0.8/fontbox-3.0.8.jar": "a1915c24e3edbe0ecec93896dfbf6d41427810b663ade97bd4e8bae86ec3fdab",
    MAVEN + "org/apache/pdfbox/pdfbox-io/3.0.8/pdfbox-io-3.0.8.jar": "36a0e04001010b4c764857817412b96339930b19755e728959805cc0352061b2",
    MAVEN + "commons-logging/commons-logging/1.4.0/commons-logging-1.4.0.jar": "d175dbd751dd782a63bde28c7a039520e971f25e84b79c19b8435edc3603e0dc",
    NOTO + "hinted/ttf/NotoSans/NotoSans-Regular.ttf": "b85c38ecea8a7cfb39c24e395a4007474fa5a4fc864f6ee33309eb4948d232d5",
    NOTO + "LICENSE": "0dab92d0544f7b233403f14b84a663bdbfa746982eda629e7f4f9ffe1b036feb",
}


def install():
    BUILD.mkdir(exist_ok=True)
    manifest = BUILD / "installed.json"
    manifest.unlink(missing_ok=True)
    files = {}
    for url, digest in PINS.items():
        path = BUILD / url.rsplit("/", 1)[1]
        if not path.exists() or hashlib.sha256(path.read_bytes()).hexdigest() != digest:
            with urllib.request.urlopen(url, timeout=30) as response:
                data = response.read(4 << 20)
            if hashlib.sha256(data).hexdigest() != digest:
                raise ValueError(f"Checksum mismatch for {path.name}")
            path.write_bytes(data)
        files[path.name] = digest
    jars = os.pathsep.join(name for name in files if name.endswith(".jar"))
    subprocess.run(["javac", "--release", "17", "-proc:none", "-cp", jars, "-d", ".", "../Engine.java"],
                   cwd=BUILD, check=True)
    for path in [ROOT / "Engine.java", *BUILD.glob("Engine*.class")]:
        files[path.name] = hashlib.sha256(path.read_bytes()).hexdigest()
    manifest.write_text(json.dumps(files, sort_keys=True), encoding="ascii")


if __name__ == "__main__":
    install()
