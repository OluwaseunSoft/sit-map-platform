$ErrorActionPreference = 'Stop'

$image = 'overv/openstreetmap-tile-server:2.3.0'
$dataDirectory = Join-Path $PSScriptRoot '..\data\osm'
$pbfPath = Join-Path $dataDirectory 'libya-latest.osm.pbf'
$importMarker = Join-Path $dataDirectory '.libya-import-complete'
$composeFile = Join-Path $PSScriptRoot '..\docker-compose.local-tiles.yml'
$latestPbfUrl = 'https://download.geofabrik.de/africa/libya/libya-latest.osm.pbf'

New-Item -ItemType Directory -Force -Path $dataDirectory | Out-Null

if (-not (Test-Path -LiteralPath $pbfPath)) {
  $headers = & curl.exe --silent --show-error --head --max-redirs 0 --max-time 20 $latestPbfUrl
  if ($LASTEXITCODE -ne 0) {
    throw 'Could not resolve the latest Libya extract URL.'
  }
  $locationHeader = $headers | Where-Object { $_ -match '^\s*location:\s*https?://download\.geofabrik\.de/africa/libya/libya-\d{6}\.osm\.pbf\s*$' } | Select-Object -First 1
  if (-not $locationHeader) {
    throw 'The latest Libya extract did not redirect to an expected Geofabrik PBF file.'
  }
  $datedPath = [regex]::Match($locationHeader, 'https?://download\.geofabrik\.de(?<path>/africa/libya/libya-\d{6}\.osm\.pbf)').Groups['path'].Value
  $pbfUrl = "https://download.geofabrik.de$datedPath"

  Write-Output 'Downloading the Libya OpenStreetMap extract (~73 MB)...'
  & curl.exe --fail --location --retry 3 --output $pbfPath $pbfUrl
  if ($LASTEXITCODE -ne 0) {
    if (Test-Path -LiteralPath $pbfPath) {
      Remove-Item -LiteralPath $pbfPath -Force
    }
    throw "OpenStreetMap extract download failed with exit code $LASTEXITCODE."
  }
}

$pbfInfo = Get-Item -LiteralPath $pbfPath
if ($pbfInfo.Length -lt 1000000) {
  throw "The extract at $pbfPath is unexpectedly small; refusing to import it."
}

$stream = [System.IO.File]::OpenRead($pbfPath)
try {
  $header = New-Object byte[] 32
  $bytesRead = $stream.Read($header, 0, $header.Length)
  $headerText = [System.Text.Encoding]::ASCII.GetString($header, 0, $bytesRead)
  if ($bytesRead -lt 13 -or $headerText.IndexOf('OSMHeader') -lt 0) {
    throw "The extract at $pbfPath is not a valid OSM PBF file."
  }
} finally {
  $stream.Dispose()
}

$dataVolume = 'sitmap-libya-osm-data'
$tilesVolume = 'sitmap-libya-osm-tiles'
$volumes = & docker volume ls --format '{{.Name}}'
if ($LASTEXITCODE -ne 0) {
  throw 'Could not list Docker volumes.'
}

if (-not (Test-Path -LiteralPath $importMarker)) {
  if ($volumes -contains $dataVolume) {
    throw "Docker volume $dataVolume exists without an import marker. It was left untouched; inspect it before deciding whether to reuse or remove it."
  }

  Write-Output 'Creating persistent Docker volumes and importing Libya map data...'
  & docker volume create $dataVolume | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Could not create Docker volume $dataVolume." }
  & docker volume create $tilesVolume | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Could not create Docker volume $tilesVolume." }

  $resolvedPbf = (Resolve-Path -LiteralPath $pbfPath).Path
  & docker run --rm --shm-size=192m `
    --mount "type=bind,source=$resolvedPbf,target=/data/region.osm.pbf,readonly" `
    --mount "type=volume,source=$dataVolume,target=/data/database" `
    --mount "type=volume,source=$tilesVolume,target=/data/tiles" `
    $image import
  if ($LASTEXITCODE -ne 0) {
    throw 'The map-data import failed. The Docker volumes were kept for inspection and were not deleted.'
  }

  Set-Content -LiteralPath $importMarker -Value ([DateTime]::UtcNow.ToString('o'))
} else {
  if ($volumes -notcontains $dataVolume) {
    throw "Import marker exists but Docker volume $dataVolume is missing; refusing to create an empty tile database."
  }
  Write-Output 'Using the existing Libya tile database.'
}

Write-Output 'Starting the local tile server...'
& docker compose -f $composeFile up -d
if ($LASTEXITCODE -ne 0) {
  throw 'Could not start the local tile server with Docker Compose.'
}

Write-Output 'Waiting for the local tile endpoint...'
$ready = $false
for ($attempt = 0; $attempt -lt 36; $attempt++) {
  & curl.exe --fail --silent --output NUL 'http://127.0.0.1:18090/tile/0/0/0.png'
  if ($LASTEXITCODE -eq 0) {
    $ready = $true
    break
  }
  Start-Sleep -Seconds 5
}
if (-not $ready) {
  throw 'The tile server did not become ready. Inspect it with: docker logs sitmap-libya-tiles'
}

Write-Output 'Local Libya tiles are ready at http://127.0.0.1:18090/tile/{z}/{x}/{y}.png'
Write-Output 'Start SitMap with: npm run dev:local-tiles'
