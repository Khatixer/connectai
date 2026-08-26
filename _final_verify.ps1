$env:GEMINI_API_KEY = 'test-key'
$env:PORT = '3999'
$env:ADMIN_USERNAME = 'admin'
$env:ADMIN_PASSWORD = 'connectai'
$env:SESSION_SECRET = 'test-secret'
$proc = Start-Process node -ArgumentList 'server.js' -PassThru -NoNewWindow
Start-Sleep 4
$land   = (Invoke-WebRequest 'http://localhost:3999/'      -UseBasicParsing -MaximumRedirection 0 -EA SilentlyContinue).StatusCode
$login  = Invoke-WebRequest 'http://localhost:3999/api/auth/login' -Method POST -Body '{"username":"admin","password":"connectai"}' -ContentType 'application/json' -UseBasicParsing -SessionVariable sess
$app    = (Invoke-WebRequest 'http://localhost:3999/app'   -UseBasicParsing -WebSession $sess -EA SilentlyContinue).StatusCode
$conn   = (Invoke-WebRequest 'http://localhost:3999/api/connectors' -UseBasicParsing -WebSession $sess -EA SilentlyContinue).StatusCode
$tpl    = (Invoke-WebRequest 'http://localhost:3999/api/templates'  -UseBasicParsing -WebSession $sess -EA SilentlyContinue).StatusCode
$tplR   = (Invoke-WebRequest 'http://localhost:3999/api/templates'  -UseBasicParsing -WebSession $sess).Content
$share  = (Invoke-WebRequest 'http://localhost:3999/share/badtoken' -UseBasicParsing -MaximumRedirection 0 -EA SilentlyContinue).StatusCode
Write-Host "Landing=$land Login=$($login.StatusCode) App=$app Connectors=$conn Templates=$tpl SharePage=$share"
Write-Host "Templates count: $((ConvertFrom-Json $tplR).Count)"
Stop-Process -Id $proc.Id -Force
Remove-Item connectai.db -EA SilentlyContinue
