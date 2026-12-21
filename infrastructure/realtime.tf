locals {
  manage_voice = !local.development || var.manage_development_realtime
}

# Preserve the already-managed production identities when introducing count.
moved {
  from = cloudflare_calls_sfu_app.voice
  to   = cloudflare_calls_sfu_app.voice[0]
}

moved {
  from = cloudflare_calls_turn_app.voice
  to   = cloudflare_calls_turn_app.voice[0]
}

resource "cloudflare_calls_sfu_app" "voice" {
  count      = local.manage_voice ? 1 : 0
  account_id = var.account_id
  name       = local.service_name

  # The provider needs the generated ID for refresh. Removing it forces replacement.
  lifecycle {
    ignore_changes  = [app_id]
    prevent_destroy = true
  }
}

resource "cloudflare_calls_turn_app" "voice" {
  count      = local.manage_voice ? 1 : 0
  account_id = var.account_id
  name       = local.service_name

  lifecycle {
    prevent_destroy = true
  }
}

output "realtime_credentials" {
  sensitive = true
  value     = local.manage_voice ? {
    REALTIME_SFU_APP_ID      = cloudflare_calls_sfu_app.voice[0].uid
    REALTIME_SFU_APP_SECRET  = cloudflare_calls_sfu_app.voice[0].secret
    REALTIME_TURN_KEY_ID     = cloudflare_calls_turn_app.voice[0].uid
    REALTIME_TURN_KEY_SECRET = cloudflare_calls_turn_app.voice[0].key
  } : null
}
