$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot

Get-ChildItem -LiteralPath (Join-Path $project 'js'), (Join-Path $project 'vendor') -Filter '*.js' -File -Recurse | ForEach-Object {
    & node --check $_.FullName
    if ($LASTEXITCODE -ne 0) { throw "JavaScript invalido: $($_.Name)" }
}

& python (Join-Path $PSScriptRoot 'package_ipk.py') $project
if ($LASTEXITCODE -ne 0) { throw 'No se pudo generar el IPK.' }
