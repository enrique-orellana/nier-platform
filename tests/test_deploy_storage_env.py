import os
import re
import shutil
import subprocess
from pathlib import Path

import pytest


@pytest.mark.parametrize("script", ["deploy-local.sh", "deploy-remote.sh"])
def test_deploy_env_replacement_preserves_escaped_nextcloud_ca(script):
    source = (Path(__file__).parents[1] / "scripts" / script).read_text(encoding="utf-8")
    helper = re.search(
        r"(?ms)^def replace_line\(name: str, value: str, content: str\) -> str:\n.*?(?=^\n)",
        source,
    )
    assert helper is not None
    namespace = {"re": re}
    exec(helper.group(0), namespace)

    escaped_pem = r"-----BEGIN CERTIFICATE-----\nencoded\n-----END CERTIFICATE-----"
    result = namespace["replace_line"](
        "NEXTCLOUD_CA_CERT",
        escaped_pem,
        "NEXTCLOUD_CA_CERT=old\nSTORAGE_PROVIDER=nextcloud\n",
    )

    assert result == f"NEXTCLOUD_CA_CERT={escaped_pem}\nSTORAGE_PROVIDER=nextcloud\n"


def test_shell_env_loading_preserves_quoted_escaped_ca_value(tmp_path):
    bash = shutil.which("bash")
    if os.name == "nt":
        candidates = [
            Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "Git/bin/bash.exe",
            Path(r"C:\Program Files (x86)\Git\bin\bash.exe"),
        ]
        bash = next((str(path) for path in candidates if path.exists()), bash)
    if not bash:
        pytest.skip("Bash is required to exercise the shell deployment env loader")

    value = r"-----BEGIN CERTIFICATE-----\nencoded\n-----END CERTIFICATE-----"
    env_file = tmp_path / ".env"
    env_file.write_text(f"NEXTCLOUD_CA_CERT='{value}'\n", encoding="utf-8")
    env_path = env_file.as_posix()
    if os.name == "nt":
        converted = subprocess.run(
            [bash, "-c", 'cygpath -u "$1"', "bash", str(env_file)],
            check=True,
            capture_output=True,
            text=True,
        )
        env_path = converted.stdout.strip()

    result = subprocess.run(
        [bash, "-c", 'set -a; source "$1"; set +a; printf "%s" "$NEXTCLOUD_CA_CERT"', "bash", env_path],
        check=True,
        capture_output=True,
        text=True,
    )

    assert result.stdout == value
