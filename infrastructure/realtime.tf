resource "cloudflare_calls_sfu_app" "voice" {
  account_id = var.account_id
  name       = "streamlocal-prod"

  # The provider needs the generated ID for refresh. Removing it forces replacement.
  lifecycle {
    ignore_changes = [app_id]
  }
}

resource "cloudflare_calls_turn_app" "voice" {
  account_id = var.account_id
  name       = "streamlocal-prod"
}

output "realtime_credentials" {
  sensitive = true
  value = {
    REALTIME_SFU_APP_ID      = cloudflare_calls_sfu_app.voice.uid
    REALTIME_SFU_APP_SECRET  = cloudflare_calls_sfu_app.voice.secret
    REALTIME_TURN_KEY_ID     = cloudflare_calls_turn_app.voice.uid
    REALTIME_TURN_KEY_SECRET = cloudflare_calls_turn_app.voice.key
  }
}
