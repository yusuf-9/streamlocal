mock_provider "cloudflare" {}

run "production" {
  command = plan
  variables {
    account_id = "00000000000000000000000000000000"
    hostname   = "streamlocal.example.com"
  }
  assert {
    condition = (
      cloudflare_r2_bucket_cors.media.rules[0].allowed.origins == tolist(["https://${var.hostname}"]) &&
      toset(cloudflare_r2_bucket_cors.media.rules[0].allowed.methods) == toset(["GET", "PUT"]) &&
      toset(cloudflare_r2_bucket_cors.media.rules[0].allowed.headers) == toset(["Authorization", "Range", "Cache-Control", "Content-Type"])
    )
    error_message = "Only the application origin and the upload and playback requests should be allowed."
  }
  assert {
    condition = (
      cloudflare_r2_bucket_lifecycle.media.rules[1].enabled &&
      cloudflare_r2_bucket_lifecycle.media.rules[1].conditions.prefix == "rooms/" &&
      cloudflare_r2_bucket_lifecycle.media.rules[1].delete_objects_transition.condition.max_age == 172800
    )
    error_message = "Expire only room objects after two days."
  }
  assert {
    condition     = cloudflare_r2_bucket.media.name == "streamlocal-prod" && cloudflare_d1_database.errors.name == "streamlocal-errors-production"
    error_message = "Resource names must match Wrangler production bindings."
  }
  assert {
    condition     = cloudflare_turnstile_widget.app.domains == tolist([var.hostname])
    error_message = "Restrict Turnstile to the application hostname."
  }
}

run "reject_wildcard" {
  command = plan
  variables {
    account_id = "00000000000000000000000000000000"
    hostname   = "*.example.com"
  }
  expect_failures = [var.hostname]
}

run "production_voice" {
  command = plan
  variables {
    account_id = "00000000000000000000000000000000"
    hostname   = "streamlocal.example.com"
  }
  assert {
    condition     = cloudflare_calls_sfu_app.voice.name == "streamlocal-prod" && cloudflare_calls_turn_app.voice.name == "streamlocal-prod"
    error_message = "Voice resources must be dedicated to production."
  }
}
