param([Parameter(Mandatory=$true)][string]$Account)
$destination = "$Account@bupt.ibyteai.com"
Push-Location $PSScriptRoot
try {
    ssh -p 20002 $destination 'mkdir -p course-stock'
    if ($LASTEXITCODE) { throw 'SSH connection failed' }
    scp -P 20002 stock_server.py stock.html test_server.py announcements.py ("${destination}:course-stock/")
    if ($LASTEXITCODE) { throw 'Upload failed' }
    ssh -p 20002 $destination 'cd course-stock && (nohup python3 -u stock_server.py >server.log 2>&1 </dev/null &)'
    if ($LASTEXITCODE) { throw 'Remote launch failed' }
    Start-Sleep -Seconds 2
    $quote = Invoke-RestMethod 'http://bupt.ibyteai.com:22959/api/quote?code=000001' -TimeoutSec 8
    if ($quote.code -ne '000001') { throw 'Unexpected API response' }
    Write-Output 'http://bupt.ibyteai.com:22959/'
} finally { Pop-Location }
