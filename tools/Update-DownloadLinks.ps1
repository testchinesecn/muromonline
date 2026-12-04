param(
    [AllowEmptyString()][string]$Apk = $null,
    [AllowEmptyString()][string]$Pc = $null,
    [AllowEmptyString()][string]$Ios = $null,
    [switch]$Yes,
    [switch]$NoPush
)

$ErrorActionPreference = 'Stop'
[Console]::InputEncoding  = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$OutputEncoding           = [System.Text.UTF8Encoding]::new($false)

$webRoot       = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$distDir       = Join-Path $webRoot 'dist'
$downloadsFile = Join-Path $distDir 'downloads.json'
$indexFile     = Join-Path $distDir 'index.html'
$appJsFile     = Join-Path $distDir 'app.js'
$checkScript   = Join-Path $webRoot 'tools\check-site-assets.cjs'

function Read-CurrentLinks {
    if (Test-Path -LiteralPath $downloadsFile) {
        try {
            $raw = Get-Content -LiteralPath $downloadsFile -Raw -Encoding UTF8 | ConvertFrom-Json
            return [ordered]@{
                pc        = if ($raw.pc)        { [string]$raw.pc }        else { '' }
                apk       = if ($raw.apk)       { [string]$raw.apk }       else { '' }
                ios       = if ($raw.ios)       { [string]$raw.ios }       else { '' }
                updatedAt = if ($raw.updatedAt) { [string]$raw.updatedAt } else { '' }
            }
        } catch {
            Write-Warning "File downloads.json bị lỗi định dạng, sẽ khởi tạo lại sạch."
        }
    }
    return [ordered]@{ pc = ''; apk = ''; ios = ''; updatedAt = '' }
}

function Format-LinkPreview([string]$url) {
    if ([string]::IsNullOrWhiteSpace($url)) { return '(chưa có — đang ẩn / Đang cập nhật)' }
    return $url
}

function Normalize-InputLink([string]$raw) {
    if ($null -eq $raw) { return '' }
    $s = $raw.Trim()
    if ($s.Length -ge 2 -and (($s.StartsWith('"') -and $s.EndsWith('"')) -or ($s.StartsWith("'") -and $s.EndsWith("'")))) {
        $s = $s.Substring(1, $s.Length - 2).Trim()
    }
    return $s
}

function Test-ValidUrl([string]$url) {
    if ([string]::IsNullOrWhiteSpace($url)) { return $false }
    if ($url -match '\s') { return $false }
    return ($url -match '^https?://[^\s]+$')
}

function Prompt-PlatformLink([string]$label, [string]$currentUrl) {
    while ($true) {
        Write-Host ""
        Write-Host "[$label]" -ForegroundColor Cyan -NoNewline
        Write-Host " Hiện tại: " -NoNewline
        Write-Host (Format-LinkPreview $currentUrl) -ForegroundColor Yellow
        $inputRaw = Read-Host "  -> Dán link $label mới (Enter = giữ link cũ, gõ '-' = xóa)"
        $norm = Normalize-InputLink $inputRaw
        if ($norm -eq '') {
            Write-Host "     Giữ nguyên link cũ." -ForegroundColor DarkGray
            return $currentUrl
        }
        if ($norm -eq '-') {
            Write-Host "     Đã chọn xóa link $label (chuyển về Đang cập nhật)." -ForegroundColor DarkYellow
            return ''
        }
        if (Test-ValidUrl $norm) {
            Write-Host "     OK -> $norm" -ForegroundColor Green
            return $norm
        }
        Write-Host "  [!] Link không hợp lệ! Phải bắt đầu bằng https:// hoặc http:// và không có khoảng trắng. Thử lại nhé." -ForegroundColor Red
    }
}

function Update-IndexHtml([string]$htmlPath, [hashtable]$links) {
    $html = [IO.File]::ReadAllText($htmlPath, [Text.UTF8Encoding]::new($false))
    foreach ($key in @('pc', 'apk', 'ios')) {
        $url = [string]$links[$key]
        $pattern = "(<a\b[^>]*\bid=`"download-$key`"[^>]*>)"
        $html = [regex]::Replace($html, $pattern, {
            param($m)
            $tag = $m.Groups[1].Value
            $tag = [regex]::Replace($tag, '\s+href="[^"]*"', '')
            $tag = [regex]::Replace($tag, '\s+target="[^"]*"', '')
            $tag = [regex]::Replace($tag, '\s+rel="[^"]*"', '')
            $tag = [regex]::Replace($tag, '\s+data-ready="[^"]*"', '')
            if (-not [string]::IsNullOrWhiteSpace($url)) {
                $escaped = [System.Security.SecurityElement]::Escape($url)
                $inject = " href=`"$escaped`" target=`"_blank`" rel=`"noopener noreferrer`" data-ready=`"1`""
            } else {
                $inject = ' href="#tai-game"'
            }
            return $tag.Substring(0, $tag.Length - 1) + $inject + '>'
        }, 1)
    }
    [IO.File]::WriteAllText($htmlPath, $html, [Text.UTF8Encoding]::new($false))
}

$current = Read-CurrentLinks
$nonInteractive = $PSBoundParameters.ContainsKey('Apk') -or $PSBoundParameters.ContainsKey('Pc') -or $PSBoundParameters.ContainsKey('Ios')

Write-Host "============================================================" -ForegroundColor Cyan
Write-Host "   CẬP NHẬT LINK TẢI GAME LÊN WEB (muromonline.com)" -ForegroundColor Cyan
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host "  Hướng dẫn:" -ForegroundColor Gray
Write-Host "   • Dán link mới rồi bấm Enter để đổi link." -ForegroundColor Gray
Write-Host "   • Bấm Enter luôn (để trống) để GIỮ NGUYÊN link cũ." -ForegroundColor Gray
Write-Host "   • Gõ dấu '-' rồi Enter để XÓA link (về trạng thái Đang cập nhật)." -ForegroundColor Gray

if ($nonInteractive) {
    $newApk = if ($PSBoundParameters.ContainsKey('Apk')) {
        $n = Normalize-InputLink $Apk
        if ($n -eq '') { $current.apk } elseif ($n -eq '-') { '' } elseif (Test-ValidUrl $n) { $n } else { throw "Link APK không hợp lệ: $n" }
    } else { $current.apk }
    $newPc = if ($PSBoundParameters.ContainsKey('Pc')) {
        $n = Normalize-InputLink $Pc
        if ($n -eq '') { $current.pc } elseif ($n -eq '-') { '' } elseif (Test-ValidUrl $n) { $n } else { throw "Link PC không hợp lệ: $n" }
    } else { $current.pc }
    $newIos = if ($PSBoundParameters.ContainsKey('Ios')) {
        $n = Normalize-InputLink $Ios
        if ($n -eq '') { $current.ios } elseif ($n -eq '-') { '' } elseif (Test-ValidUrl $n) { $n } else { throw "Link iOS không hợp lệ: $n" }
    } else { $current.ios }
} else {
    $newApk = Prompt-PlatformLink 'APK' $current.apk
    $newPc  = Prompt-PlatformLink 'PC'  $current.pc
    $newIos = Prompt-PlatformLink 'iOS' $current.ios
}

$changed = ($newApk -ne $current.apk) -or ($newPc -ne $current.pc) -or ($newIos -ne $current.ios)

Write-Host ""
Write-Host "-------------------- TÓM TẮT LINK TẢI ----------------------" -ForegroundColor Cyan
Write-Host ("  APK : " + (Format-LinkPreview $newApk)) -ForegroundColor $(if ($newApk -ne $current.apk) { 'Green' } else { 'White' })
Write-Host ("  PC  : " + (Format-LinkPreview $newPc))  -ForegroundColor $(if ($newPc  -ne $current.pc)  { 'Green' } else { 'White' })
Write-Host ("  iOS : " + (Format-LinkPreview $newIos)) -ForegroundColor $(if ($newIos -ne $current.ios) { 'Green' } else { 'White' })
Write-Host "------------------------------------------------------------" -ForegroundColor Cyan

if (-not $changed) {
    Write-Host ""
    Write-Host "Không có link nào thay đổi. Không cần cập nhật lên web." -ForegroundColor Yellow
    exit 0
}

if (-not $Yes) {
    $confirm = (Read-Host "Xác nhận lưu và đẩy lên web muromonline.com? [Y/n] (Enter = Có)").Trim()
    if ($confirm -ne '' -and $confirm -notmatch '^(y|yes|c|co)$') {
        Write-Host "Đã hủy. Chưa có thay đổi nào được lưu." -ForegroundColor Yellow
        exit 0
    }
}

$vnNow = [TimeZoneInfo]::ConvertTimeBySystemTimeZoneId([DateTime]::UtcNow, 'SE Asia Standard Time')
$updatedAt = $vnNow.ToString('dd/MM/yyyy HH:mm')

$next = [ordered]@{
    pc        = $newPc
    apk       = $newApk
    ios       = $newIos
    updatedAt = $updatedAt
}

$jsonText = ($next | ConvertTo-Json -Depth 4) + "`n"
[IO.File]::WriteAllText($downloadsFile, $jsonText, [Text.UTF8Encoding]::new($false))
Update-IndexHtml -htmlPath $indexFile -links $next
Write-Host "[1/3] Đã cập nhật dist/downloads.json và dist/index.html." -ForegroundColor Green

Write-Host "[2/3] Kiểm tra cú pháp JS và tài nguyên web..." -ForegroundColor Cyan
$node = Get-Command node -ErrorAction SilentlyContinue
if ($node) {
    & node --check $appJsFile
    if ($LASTEXITCODE -ne 0) { throw "Lỗi cú pháp dist/app.js" }
    if (Test-Path -LiteralPath $checkScript) {
        & node $checkScript
        if ($LASTEXITCODE -ne 0) { throw "Kiểm tra tài nguyên web thất bại." }
    }
} else {
    Write-Warning "Không tìm thấy node.exe, bỏ qua bước kiểm tra cục bộ (GitHub Actions vẫn sẽ kiểm tra)."
}

if ($NoPush) {
    Write-Host "[3/3] Bỏ qua git commit/push vì có cờ -NoPush." -ForegroundColor Yellow
    exit 0
}

Write-Host "[3/3] Đẩy bản cập nhật lên GitHub Pages (muromonline.com)..." -ForegroundColor Cyan
$authorName  = (git -C $webRoot log -1 --format='%an' 2>$null)
$authorEmail = (git -C $webRoot log -1 --format='%ae' 2>$null)
if ([string]::IsNullOrWhiteSpace($authorName))  { $authorName = 'MuRom Admin' }
if ([string]::IsNullOrWhiteSpace($authorEmail)) { $authorEmail = 'admin@muromonline.com' }

& git -C $webRoot add dist/downloads.json dist/index.html dist/app.js
if ($LASTEXITCODE -ne 0) { throw "git add thất bại." }

$staged = (& git -C $webRoot diff --cached --name-only)
if (-not $staged) {
    Write-Host "Không có thay đổi mới nào để push." -ForegroundColor Yellow
    exit 0
}

$changedParts = @()
if ($newApk -ne $current.apk) { $changedParts += 'APK' }
if ($newPc  -ne $current.pc)  { $changedParts += 'PC' }
if ($newIos -ne $current.ios) { $changedParts += 'iOS' }
$commitMsg = "Update download links ($($changedParts -join ', ')) - $updatedAt"

& git -C $webRoot -c "user.name=$authorName" -c "user.email=$authorEmail" commit -m $commitMsg
if ($LASTEXITCODE -ne 0) { throw "git commit thất bại." }

& git -C $webRoot push github main
if ($LASTEXITCODE -ne 0) { throw "git push thất bại. Kiểm tra mạng hoặc quyền GitHub." }

Write-Host ""
Write-Host "============================================================" -ForegroundColor Green
Write-Host "  CẬP NHẬT THÀNH CÔNG! Web sẽ tự hiển thị sau ~30-60 giây." -ForegroundColor Green
Write-Host "  Kiểm tra tại: https://muromonline.com/#tai-game" -ForegroundColor Green
Write-Host "============================================================" -ForegroundColor Green
