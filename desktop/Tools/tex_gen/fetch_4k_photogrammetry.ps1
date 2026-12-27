$ErrorActionPreference = "Stop"
$OutRoot = "C:\Users\leon\dev\bay-area-foothills-ue5\Generated\Textures4K"
New-Item -ItemType Directory -Force -Path $OutRoot | Out-Null

Write-Host "Querying Poly Haven CC0 4K Photogrammetry catalog..."
$catalog = Invoke-RestMethod -Uri "https://api.polyhaven.com/assets?t=textures" -Headers @{"User-Agent"="BayAreaFoothillsSim/1.0"}
$allNames = $catalog.PSObject.Properties.Name

function Pick-Asset {
    param([string[]]$Preferred, [string]$FallbackRegex)
    foreach ($p in $Preferred) {
        if ($allNames -contains $p) { return $p }
    }
    $m = $allNames | Where-Object { $_ -match $FallbackRegex } | Sort-Object | Select-Object -First 1
    return $m
}

$targets = [ordered]@{
    "DishAsphalt"    = Pick-Asset @("asphalt_04", "asphalt_02", "asphalt_01", "damaged_asphalt") "asphalt"
    "FoothillDirt"   = Pick-Asset @("brown_mud_dry", "gravelly_sand", "coast_sand_rocks_02", "dirt_floor") "dirt|gravel|mud_dry"
    "GoldenMeadow"   = Pick-Asset @("sparse_grass", "aerial_grass_rock", "forrest_ground_01", "dry_grass") "grass"
    "FranciscanRock" = Pick-Asset @("rock_face", "cliff_side", "rock_boulder_dry", "sandstone_cracks") "rock_face|cliff|sandstone"
    "DrainageSilt"   = Pick-Asset @("river_small_rocks", "brown_mud_02", "mud_cracked_dry_03", "pebble_ground_01") "river|pebble|mud"
}

$manifest = @{}

foreach ($layer in $targets.Keys) {
    $assetId = $targets[$layer]
    if (-not $assetId) {
        Write-Warning "No Poly Haven asset matched for $layer"
        continue
    }
    Write-Host "`n[$layer] Selected Poly Haven CC0 scan: $assetId"
    $layerDir = Join-Path $OutRoot $layer
    New-Item -ItemType Directory -Force -Path $layerDir | Out-Null

    $files = Invoke-RestMethod -Uri "https://api.polyhaven.com/files/$assetId" -Headers @{"User-Agent"="BayAreaFoothillsSim/1.0"}
    $saved = @{}

    # Map Poly Haven channels to UE5 PBR maps (preferring 4k png/jpg, DirectX normal nor_dx for UE5!)
    $channelSpecs = [ordered]@{
        "Albedo" = @("Diffuse", "col")
        "Normal" = @("nor_dx", "nor_gl")
        "Rough"  = @("Rough", "rough")
        "AO"     = @("AO", "ao")
        "Disp"   = @("Displacement", "disp")
    }

    foreach ($ch in $channelSpecs.Keys) {
        $foundObj = $null
        foreach ($cand in $channelSpecs[$ch]) {
            if ($files.PSObject.Properties.Name -contains $cand) {
                $foundObj = $files.$cand
                break
            }
        }
        if (-not $foundObj) { continue }

        # Pick 4k if available, else 2k
        $resObj = $null
        if ($foundObj.PSObject.Properties.Name -contains "4k") { $resObj = $foundObj."4k" }
        elseif ($foundObj.PSObject.Properties.Name -contains "2k") { $resObj = $foundObj."2k" }
        if (-not $resObj) { continue }

        # Prefer PNG for Normal/Disp/Rough/AO, JPG or PNG for Albedo (PNG is lossless, JPG is faster & huge quality at 4K)
        $fmtObj = $null
        $ext = "png"
        if ($ch -eq "Albedo" -and ($resObj.PSObject.Properties.Name -contains "jpg")) {
            $fmtObj = $resObj.jpg; $ext = "jpg"
        } elseif ($resObj.PSObject.Properties.Name -contains "png") {
            $fmtObj = $resObj.png; $ext = "png"
        } elseif ($resObj.PSObject.Properties.Name -contains "jpg") {
            $fmtObj = $resObj.jpg; $ext = "jpg"
        } elseif ($resObj.PSObject.Properties.Name -contains "exr") {
            $fmtObj = $resObj.exr; $ext = "exr"
        }

        if ($fmtObj -and $fmtObj.url) {
            $dest = Join-Path $layerDir "T_${layer}_${ch}.${ext}"
            if (-not (Test-Path $dest)) {
                Write-Host "  Downloading $ch -> T_${layer}_${ch}.${ext} ..."
                Invoke-WebRequest -Uri $fmtObj.url -OutFile $dest -Headers @{"User-Agent"="BayAreaFoothillsSim/1.0"}
            } else {
                Write-Host "  Cached $ch -> T_${layer}_${ch}.${ext}"
            }
            $saved[$ch] = $dest
        }
    }
    $manifest[$layer] = @{
        assetId = $assetId
        files = $saved
    }
}

$manifestPath = Join-Path $OutRoot "manifest.json"
$manifest | ConvertTo-Json -Depth 5 | Set-Content -Encoding UTF8 $manifestPath
Write-Host "`nSaved 4K Photogrammetry Manifest -> $manifestPath"
