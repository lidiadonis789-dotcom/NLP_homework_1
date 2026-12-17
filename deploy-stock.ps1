param(
    [Parameter(Mandatory=$true)][ValidatePattern('^[a-zA-Z0-9_-]+$')][string]$Account,
    [string]$ServerAddress = 'bupt.ibyteai.com'
)
$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
try {
    $env:COURSE_DEPLOY_HOST = $ServerAddress
    $env:COURSE_DEPLOY_USER = $Account
    @'
import io, os, subprocess, tarfile
from install_release import FILES
host = os.environ["COURSE_DEPLOY_HOST"]
target = os.environ["COURSE_DEPLOY_USER"] + "@" + host
bundle = io.BytesIO()
with tarfile.open(fileobj=bundle, mode="w:gz") as tar:
    for name in FILES + ["install_release.py"]:
        tar.add(name)
command = """set -eu
mkdir -p "$HOME/course-stock"
folder=$(mktemp -d "$HOME/course-stock/staging.XXXXXXXX")
cd "$folder"
tar -xzf -
python3 -B -c 'import stock_server,market'
python3 -B install_release.py
"""
ssh = ["ssh", "-p", "20002", "-o", "ConnectTimeout=10"]
if host != "bupt.ibyteai.com":
    ssh.extend(["-o", "HostKeyAlias=[bupt.ibyteai.com]:20002"])
subprocess.run(ssh + [target, command], input=bundle.getvalue(), check=True)
'@ | python -B -
    if ($LASTEXITCODE -ne 0) { throw 'Deployment failed. Check the connection and server log.' }
    Write-Output 'Stage 3 ready: http://bupt.ibyteai.com:22959/'
} finally {
    Pop-Location
}
