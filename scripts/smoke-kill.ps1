# Manual smoke verification script for real process kill and reconciler recovery.
param(
  [string]$ApiUrl = "http://127.0.0.1:3001"
)

Write-Host "1. Start Hardhat node, Postgres, and deploy contract."
Write-Host "2. Verify API health endpoint:"
Invoke-RestMethod -Uri "$ApiUrl/api/health" | ConvertTo-Json -Depth 4
Write-Host "3. Issue a certificate, kill the API process mid-flight or during ANCHORING, restart API, and confirm status reconciles to ACTIVE."
