# 家族ホールデム 合格判定（仕様 docs/01_spec.md §5）
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$results = @()
function Invoke-Step($name, [scriptblock]$block) {
  Write-Host "== $name" -ForegroundColor Cyan
  & $block
  $ok = ($LASTEXITCODE -eq 0)
  $script:results += [pscustomobject]@{ 項目 = $name; 判定 = $(if ($ok) { 'pass' } else { 'FAIL' }) }
}
Invoke-Step 'ビルド' { node build.cjs }
Invoke-Step 'HTML 検査（外部参照なし・構文）' { node tests/check_html.cjs }
Invoke-Step '役判定（全 2,598,960 通り）' { node --test tests/cards.test.cjs }
Invoke-Step '進行の再生（ルール・決定性）' { node --test tests/engine.test.cjs }
Invoke-Step '統合テスト（模擬RTDB・実ルール）' { node --experimental-eventsource --test tests/integration.test.cjs }
Invoke-Step '画面の通し試験（DOM代役・3人）' { node --experimental-eventsource --test tests/ui_smoke.test.cjs }
$results | Format-Table -AutoSize
if ($results.判定 -contains 'FAIL') { Write-Host 'verify: FAIL' -ForegroundColor Red; exit 1 }
Write-Host 'verify: PASS' -ForegroundColor Green
exit 0
